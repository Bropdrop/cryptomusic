"""Independent historical parser for the local CM-PC-PQ-2 signed messages."""
from contextlib import ExitStack
import hashlib
import json
import os
import re
import subprocess
import sys


LENGTHS = {"payerKey": 1974, "merchantKey": 1974, "from": 20, "to": 20,
           "packet": 4781, "authorization": 3470}
DSA = bytes.fromhex("308207b2300b0609608648016503040312038207a100")
KEM = bytes.fromhex("308204b2300b0609608648016503040402038204a100")
TOKEN = bytes.fromhex("1000000000000000000000000000000000000001")
LIMIT = 26000


class Invalid(Exception):
    """Use only fixed reasons. Message bytes and exceptions stay private."""


def require(ok, reason):
    if not ok:
        raise Invalid(reason)


def unique_fields(pairs):
    require(len(pairs) == len(dict(pairs)), "duplicate_field")
    return dict(pairs)


def parse(stream):
    raw = stream.read(LIMIT + 1)
    require(len(raw) <= LIMIT, "size")
    doc = json.loads(raw.decode("ascii"), object_pairs_hook=unique_fields)
    require(isinstance(doc, dict) and doc.keys() == LENGTHS.keys(), "fields")
    result = {}
    for name, size in LENGTHS.items():
        data = doc[name]
        require(isinstance(data, str) and len(data) == size * 2 and
                re.fullmatch("[0-9a-f]+", data), "encoding")
        result[name] = bytes.fromhex(data)
    return result


def h(blob):
    return hashlib.sha3_256(blob).digest()


def openssl(files, args):
    # ML-DSA verification needs seekable one-shot data. Each anonymous Linux
    # memory file has a fresh open file description in the child.
    with ExitStack() as cleanup:
        fds = []
        names = {}
        for name, data in files.items():
            fd = os.memfd_create("cm-pq-check", flags=os.MFD_CLOEXEC)
            cleanup.callback(os.close, fd)
            require(os.write(fd, data) == len(data), "memory")
            os.lseek(fd, 0, os.SEEK_SET)
            fds.append(fd)
            names[name] = "/proc/self/fd/" + str(fd)
        cmd = ["openssl"] + [names.get(arg, arg) for arg in args]
        child = subprocess.run(cmd, timeout=5, pass_fds=fds, stdin=subprocess.DEVNULL,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return child.returncode == 0


def key(data, prefix):
    require(data.startswith(prefix), "key_type")
    require(openssl({"KEY": data}, ["pkey", "-inform", "DER", "-pubin", "-in", "KEY",
                                    "-pubcheck", "-noout"]), "public_key")


def signature(data, end, public_key, reason):
    files = {"KEY": public_key, "MSG": data[:end], "SIG": data[end:]}
    require(openssl(files, ["pkeyutl", "-verify", "-pubin", "-keyform", "DER",
                            "-inkey", "KEY", "-in", "MSG", "-rawin", "-sigfile", "SIG"]), reason)


def verify(fields):
    payer, merchant = fields["payerKey"], fields["merchantKey"]
    src, dst = fields["from"], fields["to"]
    packet, authorization = fields["packet"], fields["authorization"]
    require(payer != merchant and src != dst and
            not {src, dst}.intersection({bytes(20), TOKEN}), "enrollment")
    require(packet[:8] == b"PCPQ2REQ" and authorization[:8] == b"PCPQ2PAY", "profile")
    require(packet[8:12] == bytes.fromhex("50430101") and
            authorization[40:44] == bytes.fromhex("50430102"), "inner_profile")
    require(packet[170:202] == h(payer) and packet[202:234] == h(merchant), "key_binding")
    require(packet[150:170] == authorization[76:96] == src and packet[40:60] == dst,
            "account_binding")
    require(authorization[8:40] == h(packet), "packet_binding")
    chain = int.from_bytes(packet[12:16], "big")
    units = int.from_bytes(packet[36:40], "big")
    issued = int.from_bytes(packet[76:80], "big")
    expires = int.from_bytes(packet[80:84], "big")
    require(chain == 31337 and packet[16:36] == TOKEN and units == 1_000_000 and
            packet[84] == 1 and any(packet[60:76]), "invoice")
    require(issued > 60 and expires == issued + 900, "window")
    key(payer, DSA)
    key(merchant, DSA)
    key(packet[266:1472], KEM)
    signature(packet, 1472, merchant, "merchant_signature")
    signature(authorization, 161, payer, "payer_signature")
    return {"verified": True, "profile": "CM-PC-PQ-2", "chainId": chain, "units": units,
            "packetSha3": h(packet).hex(), "authorizationSha3": h(authorization).hex(),
            "scope": "ML-DSA-65 signatures, local profile and pinned identities"}


if __name__ == "__main__":
    try:
        print(json.dumps(verify(parse(sys.stdin.buffer))))
    except Invalid as error:
        print(json.dumps({"verified": False, "error": str(error)}))
        sys.exit(1)
    except (OSError, subprocess.SubprocessError, AttributeError):
        print('{"verified":false,"error":"provider_unavailable"}')
        sys.exit(1)
    except Exception:
        print('{"verified":false,"error":"input"}')
        sys.exit(1)
