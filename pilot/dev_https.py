"""Create short-lived local HTTPS files for a trusted test LAN. The CA private key stays in memory."""
from datetime import datetime, timedelta, timezone
import ipaddress
import os
from pathlib import Path
import sys

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID


def name(value):
    return x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, value)])


def generate(address, directory):
    ip = ipaddress.ip_address(address)
    if ip.version != 4 or not ip.is_private or ip.is_unspecified or ip.is_multicast:
        raise SystemExit("Use the local computer's private IPv4 address")
    now = datetime.now(timezone.utc)
    os.umask(0o077)
    directory.mkdir(mode=0o700, parents=True, exist_ok=False)
    authority = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    server = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    issuer = name("Cryptomusic LAN test " + now.strftime("%Y%m%d-%H%M%S"))
    common = (x509.CertificateBuilder().issuer_name(issuer)
              .not_valid_before(now - timedelta(minutes=5)).not_valid_after(now + timedelta(days=3)))
    ca = (common.subject_name(issuer).serial_number(x509.random_serial_number())
          .public_key(authority.public_key())
          .add_extension(x509.BasicConstraints(ca=True, path_length=0), True)
          .add_extension(x509.KeyUsage(False, False, False, False, False, True, True, False, False), True)
          .add_extension(x509.SubjectKeyIdentifier.from_public_key(authority.public_key()), False)
          .sign(authority, hashes.SHA256()))
    leaf = (common.subject_name(name(str(ip))).serial_number(x509.random_serial_number())
            .public_key(server.public_key())
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), True)
            .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ip)]), False)
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), False)
            .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(authority.public_key()), False)
            .sign(authority, hashes.SHA256()))
    pem = serialization.Encoding.PEM
    (directory / "test-ca.crt").write_bytes(ca.public_bytes(pem))
    (directory / "server.crt").write_bytes(leaf.public_bytes(pem))
    (directory / "server.key").write_bytes(server.private_bytes(
        pem, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    print("Test CA SHA-256", ca.fingerprint(hashes.SHA256()).hex(":"))
    print("Transfer only test-ca.crt to the authorized receiving device.")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: python -m pilot.dev_https PRIVATE_IP NEW_DIRECTORY")
    generate(sys.argv[1], Path(sys.argv[2]))
