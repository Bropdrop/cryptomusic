"""Black-box acceptance tests plus a direct check of durable ledger constraints."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import UTC, datetime, timedelta
import http.client
from io import StringIO
import json
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest

from pilot.examples.till import Till
from pilot.tests.support import Client, PID, ROOT, Service, iso, key, metadata, save

COMMAND = ".venv/bin/python -m pilot.tests.test_service"
observations = {}


class Pilot(unittest.TestCase):
    def setUp(self):
        self.server = Service()
        self.addCleanup(self.server.close)
        self.server.start()
        self.manager = Client(self.server, "manager")
        self.till = Client(self.server, "merchant")
        self.customer = self.server.visitor()

    def config(self, **fields):
        result = self.manager.request("config", {"key": key(), **fields})
        self.assertEqual(result["outcome"], "success")
        return result["campaign"]

    def dashboard(self, at=None):
        result = self.manager.request("dashboard", at=at)
        c = result["campaign"]
        self.assertLessEqual(c["reserved"] + c["redeemed"], c["quantity"])
        self.assertLessEqual(c["reserved_cents"] + c["settled_cents"], c["budget_cents"])
        self.assertEqual(c["reserved_cents"], 350 * c["reserved"])
        self.assertEqual(c["settled_cents"], 350 * c["redeemed"])
        self.assertEqual(c["remaining_cents"], c["budget_cents"] - c["reserved_cents"] - c["settled_cents"])
        return result

    def ledger(self, reserved, redeemed, remaining, at=None):
        c = self.dashboard(at)["campaign"]
        self.assertEqual((reserved, redeemed, remaining),
                         (c["reserved"], c["redeemed"], c["remaining"]))

    def test_retry_repeated_capture_and_frozen_terms(self):
        a, b = self.customer, self.server.visitor()
        request_key = key()
        result = a.claim(request_key)
        self.assertEqual(result["outcome"], "success")
        coupon = result["coupon"]
        self.assertEqual(coupon["status"], "reserved")
        self.assertRegex(coupon["code"], r"^[A-Z2-7]{26}$")
        self.assertEqual(a.claim(request_key), result)
        self.assertEqual(a.request("resolve", {"id": PID})["coupon"], coupon)
        self.assertEqual(a.claim()["coupon"], coupon)
        self.assertNotEqual(b.claim(request_key)["coupon"]["code"], coupon["code"])
        self.ledger(2, 0, 98)
        self.config(lifetime_minutes=5)
        self.assertEqual(a.request("wallet")["coupon"], coupon)
        payment_key = key()
        payment = self.till.redeem(coupon["code"], payment_key)
        self.assertEqual(payment["outcome"], "success")
        self.assertEqual(self.till.redeem(coupon["code"], payment_key), payment)
        self.assertEqual(self.till.redeem(coupon["code"])["outcome"], "already_used")
        self.assertEqual(a.claim(request_key), result)
        self.assertEqual(a.claim()["outcome"], "already_used")
        self.ledger(1, 1, 98)

    def test_timing_and_release_at_exact_boundary(self):
        t = datetime.now(UTC).replace(microsecond=0)
        self.config(lifetime_minutes=1, quantity=2)
        req = key()
        a = self.customer
        coupon = a.claim(req, at=t)["coupon"]
        b = self.server.visitor().claim(at=t)["coupon"]
        boundary = t + timedelta(seconds=60)
        self.assertEqual(datetime.fromisoformat(coupon["expires_at"]), boundary)
        pre = boundary - timedelta(seconds=1)
        self.ledger(2, 0, 0, at=pre)
        self.assertEqual(self.till.redeem(b["code"], at=pre)["outcome"], "success")
        self.assertEqual(self.till.redeem(coupon["code"], at=boundary)["outcome"], "expired")
        self.ledger(0, 1, 1, at=boundary)
        self.assertEqual(a.request("wallet", at=boundary)["coupon"]["status"], "expired")
        self.assertEqual(a.claim(req, at=boundary)["coupon"], coupon)
        self.ledger(0, 1, 1, at=boundary)
        self.assertNotEqual(a.claim(at=boundary)["coupon"]["code"], coupon["code"])
        self.ledger(1, 1, 0, at=boundary)
        self.assertEqual(self.dashboard(boundary)["counts"]["allocation_released"], 1)

    def test_scheduling_and_earlier_campaign_end(self):
        start = (datetime.now(UTC) + timedelta(hours=1)).replace(microsecond=0)
        end = start + timedelta(minutes=10)
        self.config(starts_at=iso(start), ends_at=iso(end))
        self.assertEqual(self.customer.claim()["outcome"], "unavailable")
        coupon = self.customer.claim(at=start)["coupon"]
        self.assertEqual(datetime.fromisoformat(coupon["expires_at"]), end)
        self.assertEqual(self.till.redeem(coupon["code"], at=end)["outcome"], "expired")
        self.assertEqual(self.customer.claim(at=end)["outcome"], "unavailable")
        self.ledger(0, 0, 100, at=end)

    def test_cancellation_ownership_budget_and_failed_retry(self):
        self.config(budget_cents=360)
        a, b = self.customer, self.server.visitor()
        c = a.claim()["coupon"]
        self.ledger(1, 0, 0)
        op = {"key": key(), "code": c["code"]}
        self.assertNotEqual(b.request("cancel", op, status=None)["outcome"], "success")
        self.ledger(1, 0, 0)
        retry = key()
        denied = b.claim(retry)
        self.assertEqual(denied["outcome"], "unavailable")
        result = a.request("cancel", op)
        self.assertEqual(result["outcome"], "success")
        self.assertEqual(a.request("cancel", op), result)
        self.ledger(0, 0, 1)
        self.assertEqual(b.claim(retry), denied)
        self.assertNotEqual(self.till.redeem(c["code"])["outcome"], "success")
        code = b.claim()["coupon"]["code"]
        self.assertEqual(self.till.redeem(code)["outcome"], "success")
        self.assertEqual(a.claim()["outcome"], "unavailable")
        self.ledger(0, 1, 0)

    def test_pause_resume_revoke_and_audit(self):
        a, b = self.customer, self.server.visitor()
        c = a.claim()["coupon"]
        self.config(action="pause")
        self.assertEqual(b.claim()["outcome"], "unavailable")
        self.assertEqual(self.till.redeem(c["code"])["outcome"], "success")
        self.config(action="resume")
        next_code = b.claim()["coupon"]["code"]
        self.ledger(1, 1, 98)
        self.config(action="revoke")
        self.assertEqual(b.request("wallet")["coupon"]["status"], "revoked")
        self.assertNotEqual(self.till.redeem(next_code)["outcome"], "success")
        self.assertEqual(self.server.visitor().claim()["outcome"], "unavailable")
        self.ledger(0, 1, 99)
        audit = json.dumps(self.dashboard()["audit"])
        for action in ("pause", "resume", "revoke", "merchant"):
            self.assertIn(action, audit)

    def test_input_and_role_boundaries(self):
        for public_id in ("", "x" * 12, "https://example.org", "ABCDEF012345"):
            self.assertNotEqual(self.customer.request("resolve", {"id": public_id},
                                                      status=None)["outcome"], "success")
            self.assertNotEqual(self.customer.request("claim", {"id": public_id, "key": key()},
                                                      status=None)["outcome"], "success")
        self.ledger(0, 0, 100)
        c = self.customer.claim()["coupon"]["code"]
        for client in (self.customer, self.manager, Client(self.server, "other")):
            self.assertEqual(client.redeem(c, status=None)["outcome"], "not_eligible")
            self.assertIn(client.metrics[-1]["http"], (401, 403))
        for location, coffee in (("Elsewhere", True), ("Market", False), ("Market", "false")):
            op = {"code": c, "key": key(), "location": location, "coffee": coffee}
            self.assertEqual(self.till.request("redeem", op, status=None)["outcome"], "not_eligible")
        self.assertNotEqual(self.till.request("config", {"action": "pause", "key": key()},
                                              status=None)["outcome"], "success")
        self.ledger(1, 0, 99)
        payment_key = key()
        self.assertEqual(self.till.redeem(c, payment_key)["outcome"], "success")
        conflict = self.till.request("redeem", {"code": c, "key": payment_key,
                                               "location": "Market", "coffee": True}, status=409)
        self.assertEqual(conflict["reason"], "key_conflict")
        self.ledger(0, 1, 99)

    def test_db_constraints_and_config_lower_bounds(self):
        c = self.customer.claim()["coupon"]
        self.server.visitor().claim()
        for changes in ({"budget_cents": 699}, {"quantity": 1}, {"quantity": 1.5}, {"budget_cents": -1}):
            response = self.manager.request("config", {"key": key(), **changes}, status=None)
            self.assertNotEqual(response["outcome"], "success")
        conn = sqlite3.connect(self.server.home / "pilot.sqlite")
        try:
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("UPDATE campaign SET budget_cents=699")
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("UPDATE campaign SET quantity=1")
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("UPDATE coupons SET face_cents=1,status='cancelled'")
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("UPDATE coupons SET status='redeemed',redeemed_at=issued_at")
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("INSERT INTO redemptions VALUES (?,?,?,?,?)",
                             (c["code"], "merchant", "Harbour", 1, c["expires_at"]))
        finally:
            conn.close()
        self.ledger(2, 0, 98)

    def race(self, label, clients, call):
        barrier = threading.Barrier(len(clients), timeout=10)

        def invoke(client):
            barrier.wait()
            return call(client)

        with ThreadPoolExecutor(max_workers=len(clients)) as pool:
            responses = list(pool.map(invoke, clients))
        pids = Counter(c.metrics[-1]["worker"] for c in clients)
        outcomes = Counter(r["outcome"] for r in responses)
        observations[label] = {"requests_per_worker": dict(pids), "outcomes": dict(outcomes)}
        self.assertGreaterEqual(len(pids), 2)
        self.assertNotIn(None, pids)
        return responses

    def test_concurrent_consumption(self):
        code = self.customer.claim()["coupon"]["code"]
        clients = [Client(self.server, "merchant") for _ in range(24)]
        results = self.race("one_coupon", clients, lambda client: client.redeem(code))
        self.assertEqual(Counter(r["outcome"] for r in results), {"success": 1, "already_used": 23})
        self.ledger(0, 1, 99)
        conn = sqlite3.connect(self.server.home / "pilot.sqlite")
        try:
            committed = conn.execute("SELECT count(*) FROM redemptions").fetchone()[0]
        finally:
            conn.close()
        observations["one_coupon"]["committed_redemptions"] = committed
        self.assertEqual(committed, 1)

    def test_concurrent_claims_same_session(self):
        clients = [Client(self.server) for _ in range(8)]
        for client in clients:
            client.headers.update(self.customer.headers)
        results = self.race("one_session", clients, lambda client: client.claim())
        self.assertEqual(len({r["coupon"]["code"] for r in results}), 1)
        self.ledger(1, 0, 99)

    def test_concurrent_allocation_and_budget(self):
        for label, quantity, cents in (("stock_cap", 4, 35000), ("budget_cap", 100, 2451)):
            self.config(quantity=quantity, budget_cents=cents)
            clients = [self.server.visitor() for _ in range(24)]
            results = self.race(label, clients, lambda client: client.claim())
            expected = 4 if label == "stock_cap" else 3
            self.assertEqual(Counter(r["outcome"] for r in results),
                             {"success": expected, "unavailable": 24 - expected})
            self.ledger(4 if label == "stock_cap" else 7, 0, 0)

    def test_lost_response_same_key_after_restart(self):
        class DropReply(http.client.HTTPConnection):
            def getresponse(self):
                # Gunicorn sends its first byte only after the transaction commits.
                # Drop the reply at that point without reading HTTP status or body.
                if not self.sock.recv(1, socket.MSG_PEEK):
                    raise AssertionError("Expected a response to discard")
                raise TimeoutError("Injected response loss")

        code = self.customer.claim()["coupon"]["code"]
        order = key()
        till = Till(self.server.origin, self.server.tokens["merchant"])
        till.transport = DropReply
        pending = till.redeem(code, "Harbour", True, order)
        self.assertEqual(pending, {"outcome": "temporary_error", "pending": True})
        self.assertEqual(self.customer.request("wallet")["coupon"]["status"], "redeemed")
        self.ledger(0, 1, 99)
        self.server.stop()
        self.server.start()
        till = Till(self.server.origin, self.server.tokens["merchant"])
        recovered = till.redeem(code, "Harbour", True, order)
        self.assertEqual(recovered["outcome"], "success")
        self.assertEqual(till.redeem(code, "Harbour", True, order), recovered)
        self.assertEqual(self.till.redeem(code)["outcome"], "already_used")
        self.ledger(0, 1, 99)
        observations["lost_response"] = {"client": "injected timeout on first reply byte",
                                         "adapter_pending": pending["pending"],
                                         "confirmed_before_restart": "redeemed",
                                         "same_key_after_restart": recovered["outcome"],
                                         "final_redeemed": 1}

    def test_shared_network_limit_and_recorded_result(self):
        self.server.stop()
        self.server.env.update(CM_NETWORK_LIMIT="2")
        self.server.start()
        t = datetime.now(UTC)
        first_key = key()
        first = self.customer.claim(first_key, at=t)
        self.assertEqual(first["outcome"], "success")
        self.assertEqual(self.server.visitor().claim(at=t)["outcome"], "success")
        third = self.server.visitor()
        self.assertEqual(third.claim(at=t, status=429)["reason"], "rate_limited")
        self.assertEqual(first, self.customer.claim(first_key, at=t))
        self.ledger(2, 0, 98)
        self.assertEqual(third.claim(at=t + timedelta(seconds=61))["outcome"], "success")
        self.ledger(3, 0, 97)

    def test_session_rate_limit(self):
        t = datetime.now(UTC)
        for _ in range(10):
            self.assertEqual(self.customer.claim(at=t)["outcome"], "success")
        self.customer.claim(status=429, at=t)
        self.assertEqual(self.customer.claim(at=t + timedelta(seconds=61))["outcome"], "success")
        self.ledger(1, 0, 99)

    def test_observation_deduplication_and_exports(self):
        a = self.customer
        for event in ("listener_opened", "listening_started", "candidate_decoded", "offer_displayed"):
            observation = {"event": event, "key": key(), "source": "audio", "ms": 12750}
            a.request("event", observation)
            a.request("event", observation)
        a.request("resolve", {"id": PID, "source": "audio"})
        a.request("event", {"event": "coupon_redeemed", "key": key()}, status=400)
        req = key()
        code = a.claim(req)["coupon"]["code"]
        a.claim(req)
        self.assertEqual(self.dashboard()["counts"]["coupon_redeemed"], 0)
        a.request("field/" + PID)
        self.assertEqual(self.dashboard()["totals"]["campaign_resolved"], 1)
        self.till.redeem(code)
        d = self.dashboard()
        for event in ("listener_opened", "listening_started", "candidate_decoded", "campaign_resolved",
                      "offer_displayed", "claim_requested", "coupon_issued", "coupon_redeemed"):
            self.assertEqual(d["counts"][event], 1, event)
        self.assertEqual(d["latencies"]["offer_displayed"]["n"], 1)
        txt = self.manager.request("export.csv")
        rows = list(csv.DictReader(StringIO(txt)))
        issued = next(row for row in rows if row["event"] == "coupon_issued")
        self.assertEqual((issued["events"], issued["sessions"]), ("1", "1"))
        opened = next(row for row in rows if row["event"] == "listener_opened")
        self.assertEqual(opened["events"], "1")
        self.assertNotEqual(opened["origin"], issued["origin"])
        j = self.manager.request("export.json")
        for private in (code, self.server.tokens["merchant"], a.headers["Cookie"].split("=")[-1]):
            self.assertNotIn(private, txt + json.dumps(j) + json.dumps(d))
        self.assertIn("coupon_issued", json.dumps(j))
        for client in (a, self.till):
            client.request("export.json", status=None)
            self.assertIn(client.metrics[-1]["http"], (401, 403))

    def test_till_adapter(self):
        self.config(lifetime_minutes=1)
        till = Till(self.server.origin, self.server.tokens["merchant"], timeout=2)
        sample = {}
        code = self.customer.claim()["coupon"]["code"]
        sample["preview"] = till.validate(code, "Harbour")["outcome"]
        self.ledger(1, 0, 99)
        sample["without_coffee"] = till.redeem(code, "Harbour", False, key())["outcome"]
        order = key()
        result = till.redeem(code, "Harbour", True, order)
        self.assertEqual(result, till.redeem(code, "Harbour", True, order))
        sample["payment"] = result["outcome"]
        sample["different_order"] = till.redeem(code, "Harbour", True, key())["outcome"]
        timed = self.server.visitor().claim()["coupon"]
        self.dashboard(at=datetime.fromisoformat(timed["expires_at"]))
        sample["past_expiry"] = till.redeem(timed["code"], "Market", True, key())["outcome"]
        revoked = self.server.visitor().claim()["coupon"]
        self.config(action="revoke")
        sample["revoked"] = till.redeem(revoked["code"], "Market", True, key())["outcome"]
        self.server.stop()
        pending = till.redeem(code, "Market", True, key())
        sample["connection_down"] = pending["outcome"]
        self.assertTrue(pending["pending"])
        observations["till"] = sample
        self.assertEqual(sample, {
            "preview": "success", "without_coffee": "not_eligible", "payment": "success",
            "different_order": "already_used", "past_expiry": "expired", "revoked": "unavailable",
            "connection_down": "temporary_error",
        })

    def manage(self, *args):
        subprocess.run([sys.executable, "-m", "pilot.manage", *args], cwd=ROOT, env=self.server.env,
                       stdout=subprocess.DEVNULL, check=True)

    def test_backup_restore_and_idempotency(self):
        code = self.customer.claim()["coupon"]["code"]
        order = key()
        result = self.till.redeem(code, order)
        snapshot = self.server.home / "snapshot.sqlite"
        self.manage("backup", str(snapshot))
        self.server.visitor().claim()
        self.ledger(1, 1, 98)
        self.server.stop()
        self.manage("restore", str(snapshot), "--confirm")
        self.server.start()
        self.ledger(0, 1, 99)
        self.assertEqual(self.till.redeem(code, order), result)

    def test_retention_preserves_obligations_then_closes_campaign(self):
        self.till.redeem(self.customer.claim()["coupon"]["code"])
        self.ledger(0, 1, 99)
        self.server.stop()
        # Advance the maintenance clock in a separate process. Never edit the ledger.
        for days in (2, 32):
            script = """
from contextlib import closing
from datetime import timedelta
import pilot.manage as m
future = m.utc() + timedelta(days=%d)
m.utc = lambda: future
with closing(m.connect()) as db:
    m.prune(db)
""" % days
            env = dict(self.server.env, CM_RETENTION_DAYS="1")
            subprocess.run([sys.executable, "-c", script], cwd=ROOT, env=env, check=True,
                           stdout=subprocess.DEVNULL)
            conn = sqlite3.connect(self.server.home / "pilot.sqlite")
            try:
                self.assertEqual(conn.execute("SELECT count(*) FROM events").fetchone()[0], 0)
                count = conn.execute("SELECT count(*) FROM redemptions").fetchone()[0]
                self.assertEqual(count, 1 if days == 2 else 0)
                if days == 32:
                    self.assertEqual(conn.execute("SELECT state FROM campaign").fetchone()[0], "revoked")
                    self.assertEqual(conn.execute("SELECT count(*) FROM operations").fetchone()[0], 0)
            finally:
                conn.close()

    def test_pending_claim_cannot_move_to_replacement_session(self):
        a, b = self.customer, self.server.visitor()
        claim = {"id": PID, "key": key(), "marker": a.request("session")["marker"]}
        result = a.request("claim", claim)
        self.assertEqual(result["outcome"], "success")
        self.assertEqual(b.request("claim", claim, status=409)["reason"], "session_changed")
        self.assertIsNone(b.request("wallet")["coupon"])
        self.assertEqual(a.request("claim", claim), result)
        self.ledger(1, 0, 99)

    def test_deploy_mode_isolation(self):
        env = dict(self.server.env, CM_MODE="deploy", CM_ORIGIN="https://example.org")
        wrong = subprocess.run([sys.executable, "-c", "from pilot.app import app"], cwd=ROOT, env=env,
                               capture_output=True, text=True)
        self.assertNotEqual(wrong.returncode, 0)
        self.assertIn("mismatch", wrong.stderr)
        with tempfile.TemporaryDirectory() as new_home:
            env.update(CM_HOME=new_home)
            subprocess.run([sys.executable, "-m", "pilot.manage", "init"], cwd=ROOT,
                           env=env, check=True, stdout=subprocess.DEVNULL)
            check = "from pilot.tests.test_service import check_deploy; check_deploy()"
            subprocess.run([sys.executable, "-c", check], cwd=ROOT, env=env, check=True)


def check_deploy():
    """The parent passes a fresh deployment-mode home in a separate process."""
    from pilot.app import app

    client = app.test_client()
    opts = {"base_url": "https://example.org", "headers": {"Origin": "https://example.org"}}
    s = client.get("/api/session", **opts)
    assert s.status_code == 200 and not s.json["demo"]
    assert "Secure" in s.headers.get("Set-Cookie", "")
    assert "X-Worker" not in s.headers
    assert client.post("/api/login", json={"role": "merchant"}, **opts).status_code == 401
    assert client.get("/api/dashboard", **opts).status_code == 401
    cmd = [sys.executable, "-m", "pilot.manage", "login", "manager"]
    login = {"role": "manager", "token": subprocess.check_output(cmd, text=True).strip()}
    assert client.post("/api/login", json=login, **opts).status_code == 200
    assert client.get("/api/dashboard", **opts).json["campaign"]["status"] == "paused"
    assert client.post("/api/logout", json={}, **opts).status_code == 200
    assert client.get("/api/dashboard", **opts).status_code == 401
    assert client.post("/api/login", json=login, **opts).status_code == 401


if __name__ == "__main__":
    inputs = metadata(COMMAND)
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(Pilot)
    names = [t.id().split(".")[-1] for t in suite]
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    errors = {case.id().split(".")[-1] for case, _ in res.errors + res.failures}
    save("service.json", {
        **inputs, "total": res.testsRun, "failures": len(res.failures), "errors": len(res.errors),
        "tests": {name: "failed" if name in errors else "passed" for name in names},
        "observations": observations,
        "limits": "Test mode, HTTP loopback with generated authority. Only the deployment check uses "
                  "Flask HTTPS test client. Injected dates exercise validity boundaries. No physical devices.",
    })
    sys.exit(int(not res.wasSuccessful()))
