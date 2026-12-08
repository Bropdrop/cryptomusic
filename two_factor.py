"""Versioned local two-factor envelope for the WOLFSONIC-002 musical carrier."""
import getpass
import os
from pathlib import Path
import warnings

from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

import wolfsonic


MAGIC = b'WF\x01'
SALT_BYTES = 16
PREFIX_BYTES = len(MAGIC) + SALT_BYTES
TOKEN_BYTES = 32
KDF_DOMAIN = b'WOLFSONIC-002/local-two-factor/key/v1\x00'
AAD_DOMAIN = b'WOLFSONIC-002/local-two-factor/envelope/v1\x00'


def token_gen(path):
    """Create a new binary token; never overwrite an existing token."""
    with open(path, 'xb', opener=lambda name, flags: os.open(name, flags, 0o600)) as out:
        out.write(os.urandom(TOKEN_BYTES))


def read_token(path):
    with Path(path).open('rb') as source:
        token = source.read(TOKEN_BYTES + 1)
    if len(token) != TOKEN_BYTES:
        raise ValueError('expected a 32-byte binary possession token')
    return token


def prompt_passphrase(confirm=False):
    # getpass normally warns and falls back to echoed input without a working
    # terminal. Turn that warning into a refusal before any input is read.
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', getpass.GetPassWarning)
            phrase = getpass.getpass('Passphrase: ')
            if not phrase:
                raise ValueError('a nonempty passphrase is required')
            if confirm and getpass.getpass('Confirm passphrase: ') != phrase:
                raise ValueError('passphrase confirmation did not match')
            return phrase
    except getpass.GetPassWarning as exc:
        raise ValueError('a terminal supporting hidden passphrase entry is required') from exc


def _key(token, passphrase, salt):
    if not isinstance(token, bytes) or len(token) != TOKEN_BYTES:
        raise ValueError('a 32-byte binary possession token is required')
    if not isinstance(passphrase, str) or not passphrase:
        raise ValueError('a nonempty passphrase is required')
    # Fixed-size token followed by UTF-8 passphrase is unambiguous. The
    # version and KDF parameters are fixed in the format and never set by a file.
    return Scrypt(salt=KDF_DOMAIN + salt, length=32, n=2**17, r=8, p=1).derive(
        token + passphrase.encode('utf-8')
    )


def frame_size(frame):
    if frame[:len(MAGIC)] != MAGIC or len(frame) < PREFIX_BYTES + 5:
        raise ValueError('expected a v1 two-factor envelope')
    return PREFIX_BYTES + wolfsonic.frame_size(frame[PREFIX_BYTES:PREFIX_BYTES + 5])


def seal(message, token, passphrase):
    salt = os.urandom(SALT_BYTES)
    prefix = MAGIC + salt
    return prefix + wolfsonic.seal(message, _key(token, passphrase, salt), extra_aad=AAD_DOMAIN + prefix)


def unseal(frame, token, passphrase):
    if len(frame) != frame_size(frame):
        raise ValueError('two-factor envelope length mismatch')
    prefix = frame[:PREFIX_BYTES]
    key = _key(token, passphrase, prefix[len(MAGIC):])
    return wolfsonic.unseal(frame[PREFIX_BYTES:], key, extra_aad=AAD_DOMAIN + prefix)
