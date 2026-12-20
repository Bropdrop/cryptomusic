"""Disposable peer. Run only as the child of pq-observer-interop.mjs."""
import hashlib
import os
import sys

from cryptography.hazmat.primitives.asymmetric import mldsa, mlkem
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF


def recv(n):
    data = sys.stdin.buffer.read(n)
    if len(data) != n:
        raise ValueError("short input")
    return data


def send(data):
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()


def der(private):
    return private.public_key().public_bytes(serialization.Encoding.DER,
                                             serialization.PublicFormat.SubjectPublicKeyInfo)


def digest(data):
    return hashlib.sha3_256(data).digest()


def cipher(secret, header):
    label = b"Cryptomusic/CM-PC-PQ-2/ML-KEM-768/HKDF-SHA384/AES-256-GCM\0"
    derive = HKDF(algorithm=hashes.SHA384(), length=32, salt=digest(header), info=label)
    return AESGCM(derive.derive(secret))


def receive_payment():
    merchant = mldsa.MLDSA65PrivateKey.generate()
    kem = mlkem.MLKEM768PrivateKey.generate()
    payer, address, request = recv(1974), recv(20), recv(142)
    unsigned = (b"PCPQ2REQ" + request + address + digest(payer) + digest(der(merchant))
                + os.urandom(32) + der(kem))
    packet = unsigned + merchant.sign(unsigned)
    send(der(merchant) + packet)
    envelope = recv(4626)
    header = envelope[:1140]
    if header[:40] != b"PCPQ2ENC" + digest(packet):
        raise ValueError("wrong header")
    aead = cipher(kem.decapsulate(header[40:1128]), header)
    auth = aead.decrypt(header[1128:], envelope[1140:], header)
    serialization.load_der_public_key(payer).verify(auth[161:], auth[:161])
    if auth[:40] != b"PCPQ2PAY" + digest(packet):
        raise ValueError("wrong context")
    send(digest(auth[40:161]))


def send_payment():
    payer = mldsa.MLDSA65PrivateKey.generate()
    send(der(payer))
    merchant, packet, authorized = recv(1974), recv(4781), recv(121)
    serialization.load_der_public_key(merchant).verify(packet[1472:], packet[:1472])
    if (packet[:8] != b"PCPQ2REQ" or packet[170:234] != digest(der(payer)) + digest(merchant)
            or authorized[36:56] != packet[150:170]):
        raise ValueError("wrong enrollment")
    unsigned = b"PCPQ2PAY" + digest(packet) + authorized
    secret, encapsulation = serialization.load_der_public_key(packet[266:1472]).encapsulate()
    header = b"PCPQ2ENC" + digest(packet) + encapsulation + os.urandom(12)
    send(header + cipher(secret, header).encrypt(header[-12:], unsigned + payer.sign(unsigned), header))


if __name__ == "__main__":
    try:
        receive_payment()
        send_payment()
    except Exception:
        sys.exit(1)
