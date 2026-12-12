"""Build from a committed tree. Verify a Studio archive offline with the standard library."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[2]
INDEX = "pilot/studio-results/manifest.json"
BASE = "69359172f5fc4e47b62661a0e9f0e79bff8d0418"
EVIDENCE = {
    "digital exports": "pilot/studio_assets/evidence.json",
    "service, concurrency and upgrade": "pilot/studio-results/service.json",
    "five-campaign load": "pilot/studio-results/load.json",
    "guided virtual microphone": "pilot/studio-results/phone.json",
    "template and local return": "pilot/studio-results/browser-studio.json",
    "Side B browser regression": "pilot/studio-results/browser-legacy.json",
    "scripted upload through settlement": "pilot/studio-film/acceptance.json",
}
ARCHIVED = ["pilot/results", "pilot/film", "pilot/audio", "pilot/brand", "historic", "demo"]


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def read(name):
    return json.loads((ROOT / name).read_text())


def digest(data):
    return hashlib.sha256(data).hexdigest()


def check(condition, note):
    if not condition:
        raise ValueError(note)


def runs(*, history=False):
    for label, file in EVIDENCE.items():
        doc = read(file)
        revision = doc.get("commit") or doc.get("checkout") or doc["git_head"]
        hashes = doc["sha256"]
        for name, expected in hashes.items():
            path = "pilot/" + name if "/studio_assets/" in file else name
            check(digest((ROOT / path).read_bytes()) == expected, f"Changed measured input {file} {path}")
            if history:
                check(digest(git("show", f"{revision}:{path}")) == expected,
                      f"Measured input differs from its tested revision {revision} {path}")
        yield {"case": label, "file": file, "tested_commit": revision, "input_hashes": len(hashes),
               "command": doc.get("command", "See pilot/studio-film/README.md")}


def build():
    check(not git("status", "--porcelain"), "Commit the input tree before building the index.")
    check(not git("diff", "--name-only", BASE, "HEAD", "--", *ARCHIVED), "Archived evidence changed.")
    head = git("rev-parse", "HEAD").decode().strip()
    files = {path: digest((ROOT / path).read_bytes())
             for path in git("ls-files", "-z").decode().split("\0") if path and path != INDEX}
    result = {
        "product": "Cryptomusic Studio • PILOT-002",
        "baseline": BASE, "indexed_commit": head, "files": files,
        "unchanged_archive_paths": ARCHIVED,
        "runs": list(runs(history=True)),
        "film_checks": ["pilot/studio-film/Studio.json", "pilot/studio-film/Brief.json"],
        "pending": {"physical_attempts": 0, "real_channel_returns": 0, "human_trials": 0, "live_sales": 0},
        "limits": [
            "Private single-workspace evaluation. Scripted software tests and fictional purchases.",
            "The browser tests include virtual microphones and a local file return only.",
            "No independent hardware, platform or business performance evidence.",
            "This catalog detects change against this index. It is not a signed release.",
        ],
        "usability_template": "pilot/studio-results/template-usability.csv",
        "guide": "pilot/STUDIO.md",
    }
    (ROOT / INDEX).write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")


def verify():
    manifest = read(INDEX)
    for name, expected in manifest["files"].items():
        check(digest((ROOT / name).read_bytes()) == expected, f"File mismatch {name}")
    check(manifest["baseline"] == BASE, "Wrong baseline")
    check(list(runs()) == manifest["runs"], "Run declarations changed")
    acceptance = read("pilot/studio-film/acceptance.json")
    for name in manifest["film_checks"]:
        info = read(name)
        movie = str(Path(name).with_suffix(".mp4"))
        check(digest((ROOT / movie).read_bytes()) == info["movie_sha256"], f"Wrong film {movie}")
        check(info["extracted_ad_check"]["recovered_id"] == acceptance["campaign_id"],
              f"Unmatched film ad {movie}")
    print(json.dumps({"tree": manifest["indexed_commit"], "files": len(manifest["files"]),
                      "runs": len(manifest["runs"]), "input_hashes": sum(
                          r["input_hashes"] for r in manifest["runs"]), "films": len(manifest["film_checks"])}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--build", action="store_true", help="requires complete Git history")
    if parser.parse_args().build:
        build()
    verify()
