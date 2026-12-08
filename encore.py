"""Unlock Track 13 from the guitarist's last riff."""
import argparse
from pathlib import Path
import re
from tempfile import TemporaryDirectory

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305

import cryptomusic

ROOT = Path(__file__).resolve().parent
DEMO_KEY = ROOT / "demo" / "demo_key.hex"


def recover(assets):
    notes = cryptomusic.decode(assets / "riff.mp3", cryptomusic.key_bytes(DEMO_KEY))
    if re.fullmatch(r"[0-9a-fA-F]{64}", notes["message"]) is None:
        raise ValueError("the riff must carry a 64-character hexadecimal key")
    cipher = ChaCha20Poly1305(bytes.fromhex(notes["message"]))
    # The first 12 bytes hold the nonce. The final 16 bytes are the Poly1305 tag.
    record = (assets / "encore.enc").read_bytes()
    if len(record) < 12 + 16:
        raise ValueError("incomplete encore")
    return cipher.decrypt(record[:12], record[12:], None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["unlock"])
    parser.parse_args()
    try:
        mp3 = recover(ROOT / "track13")
        output = Path("track13.mp3")
        with TemporaryDirectory(dir=output.parent) as tmp:
            staged = Path(tmp) / output.name
            staged.write_bytes(mp3)
            staged.replace(output)
    except InvalidTag:
        parser.exit(1, "The riff and encore could not be authenticated.\n")
    except (OSError, ValueError) as exc:
        parser.exit(1, f"Unlock failed: {exc}\n")
    print("ANTIGONISH, YOU FOUND TRACK 13.")


if __name__ == "__main__":
    main()
