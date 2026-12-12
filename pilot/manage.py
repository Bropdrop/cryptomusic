"""Initialize and maintain a single-site pilot. Run with python -m pilot.manage."""
import argparse
from contextlib import closing
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import secrets
import sqlite3
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
HOME = Path(os.getenv("CM_HOME", HERE.parent / ".private" / "side-b")).resolve()
MODE = os.getenv("CM_MODE", "demo")
ORIGIN = os.getenv("CM_ORIGIN", "")
CONFIG = HOME / "config.json"
DATABASE = HOME / "pilot.sqlite"
ROLES = ("merchant", "manager", "other")
CAMPAIGN_ID = "53B10C0FFEE1"


def utc():
    return datetime.now(timezone.utc)


def iso(dt):
    return dt.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def parse(value):
    dt = datetime.fromisoformat(value)
    if dt.tzinfo is None or not 2000 <= dt.year <= 2100:
        raise ValueError("Expected a date with timezone, year 2000-2100")
    return dt.astimezone(timezone.utc)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def check_environment():
    if MODE not in ("demo", "deploy", "test"):
        raise SystemExit("CM_MODE must be demo, test or deploy")
    origin = urlsplit(ORIGIN)
    if MODE == "deploy" and (not origin.hostname or origin.username is not None
                             or ORIGIN != "https://" + origin.netloc):
        raise SystemExit("Set CM_ORIGIN=https://your.domain (no trailing slash) for deployment.")
    if HOME.is_relative_to(HERE):
        raise SystemExit("CM_HOME must be outside pilot/")


def connect():
    db = sqlite3.connect(DATABASE.as_uri() + "?mode=rw", uri=True, timeout=5, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("PRAGMA synchronous=FULL")
    return db


def check_db(db, allow_v1=False):
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if version == 1 and not allow_v1:
        raise SystemExit("Stop workers and run python -m pilot.manage migrate before starting.")
    if version == 2 and not db.execute(
            "SELECT 1 FROM sqlite_schema WHERE type='view' AND name='published'").fetchone():
        raise SystemExit("Incomplete Studio schema. Use a complete v2 database or migrate a v1 snapshot.")
    if (version not in (1, 2) or not db.execute("SELECT 1 FROM campaign WHERE id=?", (CAMPAIGN_ID,)).fetchone()
            or db.execute("SELECT 1 FROM campaign WHERE mode!=?", (MODE,)).fetchone()):
        raise SystemExit("Wrong database version or mode")
    return version


def settings(allow_v1=False):
    check_environment()
    data = json.loads(CONFIG.read_text())
    if (data["mode"] != MODE or data["origin"] != ORIGIN or len(data["secret"]) < 40
            or any(len(data["tokens"][r]) < 40 for r in ROLES)):
        raise SystemExit("Configuration mismatch. Initialize a separate CM_HOME for this mode.")
    with closing(connect()) as db:
        check_db(db, allow_v1)
    return data


def migrate(db, *, fresh=False):
    version = check_db(db, allow_v1=True)
    if version == 2:
        print("Schema already at version 2")
        return
    if db.execute("SELECT count(*) FROM campaign").fetchone()[0] != 1:
        raise SystemExit("Expected one Side B campaign in schema 1")
    sql = "\n".join((HERE / "migrations" / f).read_text() for f in ("002.sql", "003-studio.sql"))
    if not fresh:
        target = HOME / ("before-v2-" + utc().strftime("%Y%m%dT%H%M%S%fZ") + ".sqlite")
        backup(target, allow_v1=True)
        print(f"Verified backup at {target}")
    with db:
        db.executescript("BEGIN IMMEDIATE;\n" + sql)
        verify(db)
        db.commit()
    if not fresh:
        print("Migrated to schema 2")


def initialize():
    check_environment()
    HOME.mkdir(mode=0o700, parents=True, exist_ok=True)
    if DATABASE.exists():
        raise SystemExit("An initialized database already exists")
    config = {"mode": MODE, "origin": ORIGIN, "secret": secrets.token_urlsafe(32),
              "tokens": {role: secrets.token_urlsafe(32) for role in ROLES}}
    with CONFIG.open("x") as f:
        json.dump(config, f, indent=2)
    now = utc()
    with closing(sqlite3.connect(DATABASE)) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA foreign_keys=ON")
        db.executescript((HERE / "migrations/001.sql").read_text())
        db.execute("INSERT INTO campaign VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (
            CAMPAIGN_ID, MODE, "Side B Coffee", "Free oatcake",
            "One free oatcake with a regular or large brewed coffee. One redemption per browser session.",
            json.dumps(["Harbour", "Market"]), "counter", iso(now - timedelta(days=1)),
            iso(now + timedelta(days=30)), 100, 35000, 350, 30,
            "paused" if MODE == "deploy" else "active"))
        db.execute("INSERT INTO audit VALUES (?,?,?,?)",
                   (iso(now), "system", "created", f"{MODE} · 100 oatcakes, CAD 350.00"))
        db.commit()
        migrate(db, fresh=True)
    print(f"Initialized {MODE} at {HOME}")


def cleanup(db, now):
    db.execute("DELETE FROM limits WHERE expires_at<=?", (iso(now),))
    db.execute("DELETE FROM access WHERE expires_at<=?", (iso(now),))


def retention_days():
    return max(1, int(os.getenv("CM_RETENTION_DAYS", "30")))


def prune(db):
    now = utc()
    cutoff = iso(now - timedelta(days=retention_days()))
    db.execute("BEGIN IMMEDIATE")
    cleanup(db, now)
    db.execute("DELETE FROM events WHERE at<?", (cutoff,))
    db.execute("DELETE FROM audit WHERE id IS NULL AND at<?", (cutoff,))
    db.execute("DELETE FROM studio WHERE updated_at<? AND id NOT IN (SELECT id FROM campaign)", (cutoff,))
    for (cid,) in db.execute("SELECT id FROM campaign WHERE ends_at<=?", (cutoff,)).fetchall():
        db.execute("DELETE FROM studio WHERE id=?", (cid,))
        db.execute("DELETE FROM redemptions WHERE code IN (SELECT code FROM coupons WHERE id=?)", (cid,))
        for table in ("events", "operations", "coupons", "audit", "limits"):
            db.execute(f"DELETE FROM {table} WHERE id=?", (cid,))
        # Purging one campaign must neither reopen it nor release a different campaign's holds.
        db.execute("UPDATE campaign SET state='revoked' WHERE id=? AND state!='revoked'", (cid,))
        print(f"Closed campaign {cid} history deleted")
    db.commit()
    db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    db.execute("VACUUM")


def backup(target, *, allow_v1=False):
    with target.open("xb"):
        pass
    with closing(connect()) as src, closing(sqlite3.connect(target)) as dst:
        src.backup(dst)
        verify(dst, allow_v1=allow_v1)


def verify(db, *, allow_v1=False):
    check_db(db, allow_v1)
    if db.execute("PRAGMA integrity_check").fetchall()[0][0] != "ok" or db.execute(
            "PRAGMA foreign_key_check").fetchone():
        raise SystemExit("Backup verification failed")


def restore(source):
    if source == DATABASE:
        raise SystemExit("Restore needs a separate snapshot")
    with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as src, closing(connect()) as dst:
        verify(src)
        src.backup(dst)
        verify(dst)
        dst.execute("DELETE FROM access")


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("init")
    sub.add_parser("migrate")
    sub.add_parser("reset").add_argument("--confirm", action="store_true", required=True)
    sub.add_parser("login").add_argument("role", choices=("merchant", "manager"))
    sub.add_parser("prune")
    sub.add_parser("backup").add_argument("path", type=Path)
    recovery = sub.add_parser("restore")
    recovery.add_argument("path", type=Path)
    recovery.add_argument("--confirm", action="store_true", required=True)
    args = parser.parse_args()
    if args.command == "init":
        return initialize()
    settings(allow_v1=args.command == "migrate")
    if args.command == "migrate":
        with closing(connect()) as db:
            return migrate(db)
    if args.command == "reset":
        if MODE == "deploy":
            raise SystemExit("Reset only available for demo/test")
        for path in (CONFIG, DATABASE, Path(str(DATABASE)+"-wal"), Path(str(DATABASE)+"-shm")):
            path.unlink(missing_ok=True)
        return initialize()
    if args.command == "backup":
        return backup(args.path.resolve())
    if args.command == "restore":
        return restore(args.path.resolve())
    with closing(connect()) as db:
        if args.command == "prune":
            return prune(db)
        token = secrets.token_urlsafe(20)
        db.execute("INSERT INTO access VALUES (?,?,?,?)",
                   (digest(token), args.role, "login", iso(utc()+timedelta(minutes=2))))
        print(token)


if __name__ == "__main__":
    main()
