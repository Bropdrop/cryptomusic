"""Replay Side B in isolation and rehearse migrating a populated v1 database."""
from contextlib import closing
import inspect
import json
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile

from pilot.tests.support import ROOT, Service

BASE = "69359172f5fc4e47b62661a0e9f0e79bff8d0418"


def replay_regression():
    """Keep the original runner's output out of the PILOT-001 evidence directory."""
    with tempfile.TemporaryDirectory(prefix="studio-regression-") as folder:
        root = Path(folder)
        shutil.copytree(ROOT / "pilot", root / "pilot", ignore=shutil.ignore_patterns(
            "__pycache__", "node_modules", "results", "studio-results", "film", "studio-film"))
        for path in ROOT.glob("*.py"):
            shutil.copy2(path, root / path.name)
        (root / "pilot/results").mkdir()
        cmd = [sys.executable, "-m", "pilot.tests.test_service"]
        run = subprocess.run(cmd, cwd=root, text=True, capture_output=True)
        if run.returncode:
            sys.stderr.write(run.stderr)
        report = json.loads((root / "pilot/results/service.json").read_text())
        return {k: report[k] for k in ("total", "tests", "failures", "errors", "observations")}


def seed_old_service(instance):
    """Generate the same opaque fixture shape as PILOT-001, with fresh local authority."""
    with tempfile.TemporaryDirectory(prefix="studio-old-app-") as folder:
        root = Path(folder)
        for name in ("pilot/manage.py", "pilot/ledger.py", "pilot/app.py",
                     "pilot/reporting.py", "pilot/migrations/001.sql"):
            path = root / name
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_bytes(subprocess.check_output(["git", "show", BASE + ":" + name], cwd=ROOT))
        subprocess.run([sys.executable, "-m", "pilot.manage", "init"], cwd=root, env=instance.env,
                       check=True, stdout=subprocess.DEVNULL)
        command = inspect.getsource(old_activity) + "\nold_activity()"
        raw = subprocess.check_output([sys.executable, "-c", command], cwd=root, env=instance.env)
        return json.loads(raw)


def old_activity():
    """Run inside an isolated, unmodified PILOT-001 app directory."""
    import json
    from pilot.app import app

    till = app.test_client()
    assert till.post("/api/login", json={"role": "merchant"}).status_code == 200
    paid, held = app.test_client(), app.test_client()
    issued = []
    for customer in (paid, held):
        customer.get("/api/session")
        reply = customer.post("/api/claim", json={"id": "53B10C0FFEE1", "key": "before-upgrade"})
        assert reply.json["outcome"] == "success"
        issued.append(reply.json["coupon"]["code"])
    order = {"code": issued[0], "location": "Market", "coffee": True, "key": "sale-before-upgrade"}
    receipt = till.post("/api/redeem", json=order)
    assert receipt.json["outcome"] == "success"
    print(json.dumps({"order": order, "reply": receipt.json, "held": issued[1]}))


def migrate_legacy():
    """Check repeated migrations preserve settings, orders, retries and active holds."""
    instance = Service()
    try:
        initial = seed_old_service(instance)
        conf = instance.home / "config.json"
        original = conf.read_bytes()
        for _ in range(2):
            subprocess.run([sys.executable, "-m", "pilot.manage", "migrate"], cwd=ROOT, env=instance.env,
                           check=True, stdout=subprocess.DEVNULL)
        assert conf.read_bytes() == original
        backups = list(instance.home.glob("before-v2-*.sqlite"))
        assert len(backups) == 1
        for version, path in ((1, backups[0]), (2, instance.home / "pilot.sqlite")):
            with closing(sqlite3.connect(path)) as db:
                assert db.execute("PRAGMA user_version").fetchone()[0] == version
                assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
                assert not db.execute("PRAGMA foreign_key_check").fetchall()
                rows = db.execute("SELECT reserved, redeemed, reserved_cents, settled_cents FROM ledger")
                assert rows.fetchall() == [(1, 1, 350, 350)]
        command = "from pilot.tests.studio_legacy import replay_migration; replay_migration()"
        subprocess.run([sys.executable, "-c", command], cwd=ROOT, env=instance.env, input=json.dumps(initial),
                       text=True, check=True)
        return {"original_commit": BASE, "migrate_invocations": 2, "v1_snapshots": 1,
                "active_holds_preserved": 1, "committed_receipts_preserved": 1,
                "config_unchanged": True, "receipt_replayed": True, "post_migration_redeemed": 2}
    finally:
        instance.close()


def replay_migration():
    from pilot.app import app
    data = json.load(sys.stdin)
    client = app.test_client()
    client.post("/api/login", json={"role": "manager"})
    dashboard = client.get("/api/dashboard").json
    assert dashboard["totals"]["coupon_redeemed"] == 1
    assert dashboard["totals"]["coupon_issued"] == 2
    client.post("/api/login", json={"role": "merchant"})
    assert client.post("/api/redeem", json=data["order"]).json == data["reply"]
    order = {**data["order"], "key": "new-order-after-upgrade"}
    assert client.post("/api/redeem", json=order).json["outcome"] == "already_used"
    order.update(code=data["held"], key="second-order-after-upgrade")
    assert client.post("/api/redeem", json=order).json["outcome"] == "success"
    client.post("/api/login", json={"role": "manager"})
    dashboard = client.get("/api/dashboard").json
    assert dashboard["campaign"]["redeemed"] == 2
    assert dashboard["campaign"]["settled_cents"] == 700
