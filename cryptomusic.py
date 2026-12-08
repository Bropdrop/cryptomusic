#!/usr/bin/env python3
"""Build, decode and verify WOLFSONIC music from a local file."""
import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
from tempfile import TemporaryDirectory
import wave

from cryptography.exceptions import InvalidSignature, InvalidTag
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305

import adaptive
import codec_v2
import two_factor
import wolfsonic


def key_bytes(path):
    value = bytes.fromhex(Path(path).read_text().strip())
    if len(value) != 32:
        raise ValueError("expected a 32-byte key in hexadecimal")
    return value


def fingerprint(value):
    return hashlib.sha256(value).hexdigest()


def check_digest(value):
    if len(value) != 64 or any(c not in "0123456789abcdef" for c in value):
        raise ValueError("expected a lowercase SHA-256 digest")


def keygen(path):
    with open(path, "x", opener=private_opener) as dest:
        dest.write(ChaCha20Poly1305.generate_key().hex() + "\n")


def private_opener(path, flags):
    return os.open(path, flags, 0o600)


def archive_manifest(directory, names, frame):
    signer = Ed25519PrivateKey.generate()
    pub = signer.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    doc = {
        "protocol": "WOLFSONIC-002",
        "files": {name: wolfsonic.sha(directory / name) for name in names},
        "frame_sha256": fingerprint(frame),
    }
    manifest = (json.dumps(doc, indent=2, sort_keys=True) + "\n").encode()
    (directory / "manifest.json").write_bytes(manifest)
    (directory / "manifest.sig").write_text(signer.sign(manifest).hex() + "\n")
    (directory / "signing_public_key.hex").write_text(pub.hex() + "\n")
    return fingerprint(pub)


def verify(directory, pub):
    raw = (directory / "manifest.json").read_bytes()
    signature = bytes.fromhex((directory / "manifest.sig").read_text())
    Ed25519PublicKey.from_public_bytes(pub).verify(signature, raw)
    doc = json.loads(raw)
    allowed = {"cipher_no_2.wav", "cipher_no_2.mid"}
    if doc["protocol"] != "WOLFSONIC-002" or set(doc["files"]) not in (allowed, allowed | {"cipher_no_2.mp3"}):
        raise ValueError("unexpected manifest contents")
    check_digest(doc["frame_sha256"])
    for name, digest in doc["files"].items():
        if wolfsonic.sha(directory / name) != digest:
            raise ValueError("file hash mismatch for " + name)
    return doc


def ffmpeg(args):
    binary = shutil.which("ffmpeg")
    if not binary:
        raise ValueError("install FFmpeg to work with compressed audio, or supply a PCM WAV")
    proc = subprocess.run([binary, "-nostdin", "-hide_banner", "-loglevel", "error", *args],
                          stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    if proc.returncode:
        raise ValueError("FFmpeg could not process the local audio file")


def _check_factors(key, token, passphrase):
    if token is None:
        if key is None or passphrase is not None:
            raise ValueError("supply a key, or a possession token with its passphrase")
    elif key is not None or not isinstance(passphrase, str) or not passphrase:
        raise ValueError("two-factor mode requires a possession token and a nonempty passphrase")


def compose(message, key, directory, mp3=False, *, token=None, passphrase=None):
    _check_factors(key, token, passphrase)
    limit = codec_v2.MAX_MESSAGE_BYTES - (two_factor.PREFIX_BYTES if token is not None else 0)
    if len(message) > limit:
        raise ValueError(f"this encryption mode supports at most {limit} UTF-8 bytes per song")
    directory = Path(directory)
    directory.mkdir(mode=0o755, exist_ok=False, parents=False)
    names = ["cipher_no_2.mid", "cipher_no_2.wav"]
    try:
        frame = (two_factor.seal(message, token, passphrase) if token is not None
                 else wolfsonic.seal(message, key))
        with TemporaryDirectory(dir=directory) as scratch:
            dest = Path(scratch)
            codec_v2.write_media(frame, dest / names[0], dest / names[1])
            if mp3:
                names.append("cipher_no_2.mp3")
                ffmpeg(["-i", str(dest / names[1]), "-vn", "-map_metadata", "-1",
                        "-codec:a", "libmp3lame", "-b:a", "128k", str(dest / names[-1])])
            signer = archive_manifest(dest, names, frame)
            staged = sorted(dest.iterdir())
            for source in staged:
                source.replace(directory / source.name)
        return {"frame_sha256": fingerprint(frame), "signer_sha256": signer}
    except BaseException:
        # This invocation exclusively created these filenames. Leave any unrelated files alone.
        for name in names + ["manifest.json", "manifest.sig", "signing_public_key.hex"]:
            (directory / name).unlink(missing_ok=True)
        try:
            directory.rmdir()
        except OSError:
            pass
        raise


@contextmanager
def as_wave(path):
    if path.suffix.lower() in (".wav", ".wave"):
        yield path
        return
    with TemporaryDirectory() as staging:
        wav = Path(staging) / "capture.wav"
        ffmpeg(["-protocol_whitelist", "file,pipe", "-i", str(path.resolve()), "-map", "0:a:0",
                "-vn", "-ac", "1", "-ar", "16000", "-codec:a", "pcm_s16le", str(wav)])
        yield wav


def decode(input_path, key=None, protocol="002", expected=None, *, token=None, passphrase=None):
    _check_factors(key, token, passphrase)
    if token is not None and protocol != "002":
        raise ValueError("two-factor envelopes require the 002 carrier")
    if expected is not None:
        check_digest(expected)
    path = Path(input_path)
    if not path.is_file():
        raise ValueError("input file does not exist")
    metrics = {}
    if path.suffix.lower() in (".mid", ".midi"):
        if protocol == "001":
            frame = wolfsonic.read_midi(path)
        else:
            frame, metrics = codec_v2.decode_frame(codec_v2.read_midi_symbols(path))
    else:
        with as_wave(path) as wav:
            if protocol == "001":
                def legacy_count(header):
                    return 2 * wolfsonic.frame_size(wolfsonic.bytes_from_symbols(header))
                notes, metrics = adaptive.decode_audio(wav, 10, legacy_count)
                frame = wolfsonic.bytes_from_symbols(notes)
            else:
                notes, metrics = adaptive.decode_audio(wav, codec_v2.HEADER_SYMBOLS, codec_v2.encoded_symbol_count)
                frame, repairs = codec_v2.decode_frame(notes)
                metrics = {**metrics, **repairs}
    if frame.startswith(two_factor.MAGIC):
        if token is None:
            raise ValueError("this track requires the possession token and its passphrase")
        message = two_factor.unseal(frame, token, passphrase)
    else:
        if token is not None:
            raise ValueError("this track uses the ordinary key-file format")
        message = wolfsonic.unseal(frame, key)
    digest = fingerprint(frame)
    if expected is not None and digest != expected:
        raise ValueError("authenticated frame differs from the expected song")
    return {"protocol": protocol, "key_mode": "token-and-passphrase" if token is not None else "key-file",
            "authenticated": True, "frame_sha256": digest,
            "message": message.decode("utf-8"), "metrics": metrics}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    cmds = parser.add_subparsers(dest="action", required=True)
    new = cmds.add_parser("keygen", help="generate a new local encryption key")
    new.add_argument("path", type=Path)
    token = cmds.add_parser("token-gen", help="generate a new 32-byte possession-token file")
    token.add_argument("path", type=Path)
    write = cmds.add_parser("encode", help="compose a new 002 track")
    source = write.add_mutually_exclusive_group(required=True)
    source.add_argument("--message", help="text to encrypt")
    source.add_argument("--message-file", type=Path, help="read UTF-8 text exactly as stored, including newlines")
    factor = write.add_mutually_exclusive_group(required=True)
    factor.add_argument("--key", type=Path, help="ordinary encryption key")
    factor.add_argument("--token", type=Path, help="possession token; prompt for passphrase in terminal")
    write.add_argument("--out", type=Path, required=True, help="new directory for the composition")
    write.add_argument("--mp3", action="store_true", help="also render the MP3 listening copy using FFmpeg")
    read = cmds.add_parser("decode", help="recover an authenticated message from music")
    read.add_argument("input", type=Path)
    factor = read.add_mutually_exclusive_group(required=True)
    factor.add_argument("--key", type=Path, help="ordinary decryption key")
    factor.add_argument("--token", type=Path, help="possession token; prompt for passphrase in terminal")
    read.add_argument("--protocol", choices=("001", "002"), default="002")
    read.add_argument("--expect-frame", help="require this exact frame SHA-256 after authenticating")
    read.add_argument("--json", action="store_true", help="include decoder measurements")
    chk = cmds.add_parser("verify", help="verify the detached signature and exact original media files")
    chk.add_argument("directory", type=Path)
    chk.add_argument("--public-key", type=Path, required=True)
    chk.add_argument("--expect-signer", help="independently pinned SHA-256 of the raw public key")
    args = parser.parse_args()
    try:
        if args.action == "keygen":
            keygen(args.path)
        elif args.action == "token-gen":
            two_factor.token_gen(args.path)
        elif args.action == "encode":
            if args.message_file is None:
                message = args.message.encode("utf-8")
            else:
                with args.message_file.open("rb") as f:
                    message = f.read(codec_v2.MAX_MESSAGE_BYTES + 1)
                message.decode("utf-8")
            if args.token is not None:
                result = compose(message, None, args.out, args.mp3, token=two_factor.read_token(args.token),
                                 passphrase=two_factor.prompt_passphrase(confirm=True))
            else:
                result = compose(message, key_bytes(args.key), args.out, args.mp3)
            print(json.dumps(result, indent=2))
        elif args.action == "decode":
            if args.token is not None:
                result = decode(args.input, None, args.protocol, args.expect_frame,
                                token=two_factor.read_token(args.token), passphrase=two_factor.prompt_passphrase())
            else:
                result = decode(args.input, key_bytes(args.key), args.protocol, args.expect_frame)
            print(json.dumps(result, indent=2, ensure_ascii=False) if args.json else result["message"])
        else:
            pub = key_bytes(args.public_key)
            if args.expect_signer is not None and fingerprint(pub) != args.expect_signer:
                raise ValueError("signer fingerprint mismatch")
            doc = verify(args.directory, pub)
            print(f"Verified signature and {len(doc['files'])} file hashes. Frame SHA-256 {doc['frame_sha256']}")
    except InvalidTag:
        parser.exit(1, "Rejected: message authentication failed.\n")
    except InvalidSignature:
        parser.exit(1, "Rejected: manifest signature failed.\n")
    except (ValueError, OSError, EOFError, KeyError, struct.error, wave.Error) as exc:
        parser.exit(1, f"Rejected: {exc}\n")


if __name__ == "__main__":
    main()
