"""Index component evidence and verify a checkout or unpacked release with the standard library."""
from pathlib import Path
from hashlib import sha256
from collections import Counter
import argparse
import json
import subprocess

ROOT = Path(__file__).resolve().parents[2]
PILOT = ROOT / "pilot"
RESULTS = PILOT / "results"
INDEX = RESULTS / "manifest.json"
BASE = "331455e9cadf857878bb133e9b4102e5bbb58b7c"


def read(path):
    return json.loads(path.read_text())


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def check(ok, explanation):
    if not ok:
        raise ValueError(explanation)


def relative(path):
    return str(path.relative_to(ROOT))


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def current_inputs():
    # Reference only files actually declared by these measurement tools.
    for path in sorted(RESULTS.glob("*.json")):
        data = read(path)
        pairs = data.get("sha256", data.get("inputs", {}))
        if not isinstance(pairs, dict):
            continue
        for item, expected in pairs.items():
            base = ROOT if item.startswith("pilot/") else PILOT
            yield path.name, base / item, expected
    for item, expected in read(PILOT/"audio/manifest.json")["sha256"].items():
        yield "audio assets", PILOT/"audio"/item, expected
    for entry in read(RESULTS/"audio-copy.json")["files"]:
        yield "speech check", PILOT/"audio"/entry["file"], entry["sha256"]
    film = read(PILOT/"film/Cryptomusic.json")
    for item, expected in film["capture"]["app_sha256"].items():
        yield "film application", ROOT/item, expected
    for item, expected in film["sha256"].items():
        yield "film media", PILOT/("film" if item.endswith(".mp4") else "audio")/item, expected


def build():
    # Commit results and code before building the index. Only the index commit is self-excluded.
    files = git("ls-files","-z").decode().split("\0")
    files = [f for f in files if f and f != relative(INDEX)]
    head = git("rev-parse","HEAD").decode().strip()
    for f in files:
        check(git("show",head+":"+f)==(ROOT/f).read_bytes(), "Uncommitted file "+f)
    records = []
    for path in sorted(RESULTS.glob("*.json")):
        if path == INDEX or path.name.startswith("template"):
            continue
        doc = read(path)
        kind = "software"
        if path.stem in {"audio","audio-copy","audio-short","audio-bearer","audio-release","receiver-decoder"}:
            kind = "synthetic or digital media"
        elif "-development" in path.stem:
            kind = "development attempts, includes failures"
        elif path.stem == "commercial":
            kind = "commercial artifact checks"
        revision = doc.get("commit") or doc.get("revision") or doc.get("git_head")
        if path.stem == "receiver-decoder":
            # Re-execute the deterministic vector test at the catalog revision.
            replay = subprocess.check_output(["node","pilot/receiver-tests/decoder.mjs"],cwd=ROOT)
            check(json.loads(replay) == doc, "Receiver vector mismatch")
            revision = head
        if revision:
            check(git("rev-parse",revision).decode().strip()==revision, path.name)
            for item, expected in doc.get("sha256",doc.get("inputs",{})).items():
                source = item if item.startswith("pilot/") else "pilot/"+item
                check(sha256(git("show",revision+":"+source)).hexdigest()==expected,
                      f"{path.name} input mismatch at {revision} for {source}")
        records.append(dict(output=relative(path),category=kind,tested_revision=revision,
                            command=doc.get("command") or doc.get("commands") or "See attempt rows",
                            revision_note=None if revision else "Multiple or uncommitted development attempts. See record."))
    records.append(dict(output="pilot/results/legacy/validation_results.json",category="archived digital suite",
                        tested_revision=BASE,command="OPENBLAS_NUM_THREADS=1 python validate_002.py",
                        transcript="pilot/results/legacy/replay.txt"))
    film = read(PILOT/"film/Cryptomusic.json")
    records.append(dict(output="pilot/film/Cryptomusic.json",category="fictional digital walkthrough",
                        tested_revision=film["capture"]["checkout"],command="See pilot/film/README.md and node pilot/film/check-wallets.mjs"))
    result = dict(project="CRYPTOMUSIC-PILOT-001",baseline=BASE,branch="pilot/cryptomusic-001",
                  indexed_commit=head,checksum="SHA-256, paths from repository root, excludes this index",
                  configuration="Python, tool versions, host, browser, scopes and timings in linked run files. UTC. See pilot/docs/evidence.md.",
                  runs=records,default_offer=dict(currency="CAD",face_cents=350,quantity=100,budget_cents=35000,
                                                  lifetime_minutes=30,eligibility="browser session"),
                  field=dict(status="pending",physical_captures=0,negative_physical_seconds=0,
                             measured_devices=[],wrong_offers=None,human_participants=0,real_pilot_transactions=0,
                             templates=["pilot/results/template-field.json","pilot/results/template-usability.csv"]),
                  gaps=["JINGLE-001 report, lab and original bridge unavailable","No physical handsets or independent testers",
                        "No production POS, real customer payment, platform or incremental purchase evidence"],
                  files={f:digest(ROOT/f) for f in files})
    INDEX.write_text(json.dumps(result,indent=2,ensure_ascii=False)+"\n")


def verify():
    catalog = read(INDEX)
    for item, expected in catalog["files"].items():
        check(digest(ROOT/item)==expected, "Changed release file "+item)
    counts = Counter()
    for name, path, expected in current_inputs():
        check(digest(path)==expected, f"{name} file mismatch for {path}")
        counts[name] += 1
    for record in catalog["runs"]:
        check(record["output"] in catalog["files"], "Missing evidence "+record["output"])
    print(json.dumps(dict(indexed_commit=catalog["indexed_commit"],files=len(catalog["files"]),
                          runs=len(catalog["runs"]),input_checks=counts),indent=2))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build",action="store_true",help="Re-index committed files with Git")
    if parser.parse_args().build:
        build()
    verify()
