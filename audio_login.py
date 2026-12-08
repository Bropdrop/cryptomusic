#!/usr/bin/env python3
"""Local WOLFSONIC login experiment. A passphrase and a fresh device signature
are both required. Run --help for enrollment, challenge, response, and verification.
The 002 transport key is public. The device key signs the account-bound challenge.
The verifier checks the passphrase and signature and consumes the challenge once.
A relayed valid response can win first use if the submitter also knows the passphrase.
A copied device file can sign fresh challenges. Keep it on a separate trusted device.
This local experiment has no user-presence sensor, remote service, or login session.
"""
import argparse
from contextlib import closing
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import sqlite3
import tempfile
import time

from cryptography.exceptions import InvalidSignature, InvalidTag
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

import adaptive
import codec_v2
import cryptomusic
import two_factor
import wolfsonic


PROTOCOL = "WOLFSONIC-local-login-v1"
DOMAIN = b"WOLFSONIC local login signature v1\x00"
TRANSPORT_KEY = hashlib.sha256(b"WOLFSONIC public audio login transport v1").digest()
TTL_SECONDS = 600


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode("ascii")


def exclusive_json(path, value):
    path = Path(path)
    stream = open(path, "x", encoding="ascii", opener=cryptomusic.private_opener)
    try:
        with stream:
            stream.write(json.dumps(value, ensure_ascii=True, indent=2) + "\n")
            stream.flush()
            os.fsync(stream.fileno())
    except BaseException:
        path.unlink(missing_ok=True)
        raise


def read_json(path):
    with Path(path).open("rb") as stream:
        raw = stream.read(8193)
    if len(raw) > 8192:
        raise ValueError("Record exceeds maximum size")
    return json.loads(raw)


def derive(passphrase, salt):
    if not isinstance(passphrase, str) or not passphrase:
        raise ValueError("A passphrase is required")
    return hashlib.scrypt(passphrase.encode("utf-8"), salt=salt, n=2**17, r=8, p=1,
                          dklen=32, maxmem=256*1024**2)


def connect(path):
    # Every operation except enrollment requires an already provisioned verifier.
    return sqlite3.connect(Path(path).resolve().as_uri() + "?mode=rw", uri=True, timeout=15,
                           isolation_level=None)


def enroll(db_path, account, device_path, passphrase):
    if not isinstance(account, str) or not account.strip() or len(account.encode()) > 200:
        raise ValueError("Choose a nonempty account label under 201 UTF-8 bytes")
    salt = secrets.token_bytes(16)
    digest = derive(passphrase, salt)
    private_key = Ed25519PrivateKey.generate()
    public_key = private_key.public_key().public_bytes(serialization.Encoding.Raw,
                                                       serialization.PublicFormat.Raw)
    private_raw = private_key.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw,
                                             serialization.NoEncryption())
    try:
        fd = os.open(db_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        pass
    else:
        os.close(fd)
    with closing(connect(db_path)) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS verifier (id INTEGER PRIMARY KEY CHECK(id=1), label TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS accounts "
                   "(account TEXT PRIMARY KEY, enrollment TEXT UNIQUE NOT NULL, pub BLOB NOT NULL, "
                   "salt BLOB NOT NULL, password_hash BLOB NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS challenges "
                   "(nonce TEXT PRIMARY KEY, account TEXT NOT NULL, doc BLOB NOT NULL, issued INTEGER NOT NULL, "
                   "expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0)")
        db.execute("INSERT OR IGNORE INTO verifier VALUES (1,?)", (secrets.token_hex(16),))
        verifier = db.execute("SELECT label FROM verifier WHERE id=1").fetchone()[0]
        enrollment = secrets.token_hex(16)
        db.execute("INSERT INTO accounts VALUES (?,?,?,?,?)", (account, enrollment, public_key, salt, digest))
        device = {"protocol": PROTOCOL, "account": account, "verifier": verifier, "enrollment": enrollment,
                  "private_key_hex": private_raw.hex()}
        exclusive_json(device_path, device)
        try:
            db.commit()
        except BaseException:
            Path(device_path).unlink(missing_ok=True)
            raise


def issue_challenge(db_path, account, ttl=TTL_SECONDS, *, output=None):
    if type(ttl) is not int or not 1 <= ttl <= 3600:
        raise ValueError("Challenge TTL must be between 1 and 3600 seconds")
    with closing(connect(db_path)) as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT label,enrollment FROM verifier, accounts WHERE id=1 AND account=?",
                         (account,)).fetchone()
        if row is None:
            raise ValueError("Unknown local enrollment")
        now = int(time.time())
        challenge = {"protocol": PROTOCOL, "verifier": row[0], "enrollment": row[1], "account": account,
                     "nonce": secrets.token_hex(32), "issued": now, "expires": now+ttl}
        db.execute("DELETE FROM challenges WHERE expires<=?", (now,))
        db.execute("INSERT INTO challenges (nonce,account,doc,issued,expires) VALUES (?,?,?,?,?)",
                   (challenge["nonce"], account, canonical(challenge), now, now+ttl))
        if output is not None:
            exclusive_json(output, challenge)
        try:
            db.commit()
        except BaseException:
            if output is not None:
                Path(output).unlink(missing_ok=True)
            raise
    return challenge


def valid_challenge(challenge):
    fields = {"protocol", "verifier", "enrollment", "account", "nonce", "issued", "expires"}
    if not isinstance(challenge, dict) or set(challenge) != fields or challenge["protocol"] != PROTOCOL:
        return False
    if not isinstance(challenge["account"], str) or not 1 <= len(challenge["account"].encode()) <= 200:
        return False
    for name, size in (("verifier", 32), ("enrollment", 32), ("nonce", 64)):
        value = challenge[name]
        if not isinstance(value, str) or len(value) != size or any(c not in "0123456789abcdef" for c in value):
            return False
    issued, expires = challenge["issued"], challenge["expires"]
    return type(issued) is int and type(expires) is int and 1 <= expires-issued <= 3600


def sign(device, challenge):
    if not valid_challenge(challenge):
        raise ValueError("Malformed challenge")
    if any(device[field] != challenge[field] for field in ("protocol", "account", "verifier", "enrollment")):
        raise ValueError("Challenge targets a different enrollment")
    if not challenge["issued"] <= time.time() < challenge["expires"]:
        raise ValueError("Challenge is outside its validity window")
    key = Ed25519PrivateKey.from_private_bytes(bytes.fromhex(device["private_key_hex"]))
    return key.sign(DOMAIN + canonical(challenge))


def write_response(signature, target):
    if len(signature) != 64:
        raise ValueError("Expected a 64-byte Ed25519 signature")
    path = Path(target)
    suffix = path.suffix.lower()
    if suffix not in (".mid", ".midi", ".wav"):
        raise ValueError("Choose .wav or .mid for the device response")
    frame = wolfsonic.seal(signature, TRANSPORT_KEY)
    # Publish the complete file exclusively, even if two attempts race.
    with tempfile.TemporaryDirectory(dir=path.parent) as staging:
        staged = Path(staging) / ("response" + suffix)
        if suffix == ".wav":
            codec_v2.write_media(frame, wav_path=staged)
        else:
            codec_v2.write_media(frame, midi_path=staged)
        os.link(staged, path)


def read_response(path):
    path = Path(path)
    if path.suffix.lower() in (".mid", ".midi"):
        notes = codec_v2.read_midi_symbols(path)
    else:
        with cryptomusic.as_wave(path) as wav:
            notes, _ = adaptive.decode_audio(wav, codec_v2.HEADER_SYMBOLS, codec_v2.encoded_symbol_count)
    frame, _ = codec_v2.decode_frame(notes)
    signature = wolfsonic.unseal(frame, TRANSPORT_KEY)
    if len(signature) != 64:
        raise ValueError("Invalid response size")
    return signature


def verify(db_path, challenge, response, passphrase):
    if not valid_challenge(challenge):
        return False
    doc = canonical(challenge)
    nonce = challenge["nonce"]
    with closing(connect(db_path)) as db:
        now = int(time.time())
        row = db.execute("SELECT accounts.pub,accounts.salt,accounts.password_hash FROM challenges "
                         "JOIN accounts USING (account) WHERE nonce=? AND doc=? AND used=0 AND "
                         "issued<=? AND expires>?", (nonce, doc, now, now)).fetchone()
        if row is None or not passphrase or not hmac.compare_digest(derive(passphrase, row[1]), row[2]):
            return False
        try:
            signature = read_response(response)
            Ed25519PublicKey.from_public_bytes(row[0]).verify(signature, DOMAIN + doc)
        except (InvalidSignature, InvalidTag, ValueError, OSError, EOFError):
            return False
        # Refresh the clock after expensive decoding and after acquiring the
        # SQLite write lock. Concurrent verifiers can release at most one grant.
        db.execute("BEGIN IMMEDIATE")
        now = int(time.time())
        result = db.execute("UPDATE challenges SET used=1 WHERE nonce=? AND doc=? AND used=0 "
                            "AND issued<=? AND expires>?", (nonce, doc, now, now))
        db.commit()
        return result.rowcount == 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="cmd", required=True)
    enroll_cmd = sub.add_parser("enroll", help="provision a verifier and a separate private device file")
    challenge_cmd = sub.add_parser("challenge", help="issue a fresh login challenge")
    respond_cmd = sub.add_parser("respond", help="sign a challenge and compose its response in music")
    verify_cmd = sub.add_parser("verify", help="check both factors and consume the challenge once")
    for cmd in (enroll_cmd, challenge_cmd, verify_cmd):
        cmd.add_argument("--db", type=Path, required=True)
    for cmd in (enroll_cmd, challenge_cmd):
        cmd.add_argument("--account", required=True)
    for cmd in (enroll_cmd, respond_cmd):
        cmd.add_argument("--device", type=Path, required=True)
    for cmd in (respond_cmd, verify_cmd):
        cmd.add_argument("--challenge", type=Path, required=True)
    for cmd in (challenge_cmd, respond_cmd):
        cmd.add_argument("--out", type=Path, required=True)
    challenge_cmd.add_argument("--ttl", type=int, default=TTL_SECONDS, help="validity in seconds (default 600)")
    verify_cmd.add_argument("--response", type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.cmd == "enroll":
            phrase = two_factor.prompt_passphrase(confirm=True)
            enroll(args.db, args.account, args.device, phrase)
            print("Enrolled. Keep the authenticator file on the possession device.")
        elif args.cmd == "challenge":
            issue_challenge(args.db, args.account, args.ttl, output=args.out)
            print(f"Challenge issued for {args.account}. Valid for {args.ttl} seconds.")
        elif args.cmd == "respond":
            challenge = read_json(args.challenge)
            signature = sign(read_json(args.device), challenge)
            write_response(signature, args.out)
            print(f"Signed login response for {challenge['account']}.")
        else:
            accepted = verify(args.db, read_json(args.challenge), args.response, two_factor.prompt_passphrase())
            if not accepted:
                parser.exit(1, "Login denied.\n")
            print("Local login accepted. Challenge consumed.")
    except (ValueError, KeyError, OSError, sqlite3.Error, EOFError) as exc:
        parser.exit(1, f"Operation failed: {exc}\n")


if __name__ == "__main__":
    main()
