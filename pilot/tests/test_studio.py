"""Studio acceptance with four local workers and fresh fictional campaigns."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import datetime, UTC, timedelta
from hashlib import sha256
import http.client
from io import BytesIO, StringIO
import json
from pathlib import Path
import sqlite3
import struct
import subprocess
import sys
import tempfile
import threading
import unittest
from urllib.parse import urlsplit, parse_qs
from zipfile import ZipFile

from pilot.tests.support import Client, Service, ROOT, PID, metadata, iso, key
from pilot.tests.studio_legacy import BASE, migrate_legacy, replay_regression

COMMAND = ".venv/bin/python -m pilot.tests.test_studio"
SAMPLE = ROOT / "pilot/studio-film/sample"
RESULTS = ROOT / "pilot/studio-results"
OBSERVED = {}


def digest(raw):
    return sha256(raw).hexdigest()


def exchange(client, path, fields=None, files=None):
    """Use actual HTTP for streamed ZIP, media and multipart generation requests."""
    conn = http.client.HTTPConnection("127.0.0.1", client.service.port, timeout=45)
    headers = client.headers.copy()
    try:
        if fields is None:
            conn.request("GET", path, headers=headers)
        else:
            boundary = key()
            body = BytesIO()
            for name, value in fields.items():
                body.write(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n'
                           f'{value}\r\n'.encode())
            for name, (filename, mime, binary) in (files or {}).items():
                body.write(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"; '
                           f'filename="{filename}"\r\nContent-Type: {mime}\r\n\r\n'.encode())
                body.write(binary + b"\r\n")
            body.write(f'--{boundary}--\r\n'.encode())
            headers["Content-Type"] = "multipart/form-data; boundary=" + boundary
            conn.request("POST", path, body.getvalue(), headers)
        response = conn.getresponse()
        return response.status, response.read()
    finally:
        conn.close()


def decode_file(path):
    """Decode packaged audio bytes through the browser DSP without passing a reference ID."""
    pcm = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(path), "-ar", "44100",
                                   "-ac", "1", "-f", "f32le", "-"])
    raw = subprocess.check_output(["node", "pilot/audio/measure.mjs"], cwd=ROOT,
                                  input=struct.pack("<II", 44100, len(pcm)) + pcm)
    return [row["id"] for row in json.loads(raw) if row.get("id")]


class Studio(unittest.TestCase):
    def setUp(self):
        self.server = Service()
        self.server.env["OPENBLAS_NUM_THREADS"] = "1"
        self.addCleanup(self.server.close)
        self.server.start()
        self.manager = Client(self.server, "manager")
        self.till = Client(self.server, "merchant")
        self.customer = self.server.visitor()
        now = datetime.now(UTC)
        self.form = {
            "key": key(), "name": "Luna Cinema", "offer": "Free small popcorn",
            "eligible": "One adult cinema ticket", "restrictions": "One per session. No cash value.",
            "locations": ["Riverside", "Uptown"], "quantity": 40, "budget_cents": 20000,
            "face_cents": 500, "lifetime_minutes": 30, "starts_at": iso(now - timedelta(minutes=2)),
            "ends_at": iso(now + timedelta(days=29)),
        }

    def create(self, **changes):
        form = {**self.form, "key": key(), **changes}
        reply = self.manager.request("studio", form)
        self.assertEqual(reply["outcome"], "success")
        draft = reply["campaign"]
        self.assertRegex(draft["id"], "^[A-F0-9]{12}$")
        self.assertNotEqual(draft["id"], PID)
        self.assertFalse(draft["released_at"])
        return draft

    def generate(self, draft, upload=None, *, logo=False, rights="yes", role=None, status=200):
        fields = {"revision": draft["revision"], "rights": rights,
                  "mode": "upload" if upload is not None else "template"}
        files = {}
        if upload is not None:
            files["audio"] = ("customer.wav", "audio/wav", upload)
        if logo:
            files["logo"] = ("luna.png", "image/png", (SAMPLE / "luna.png").read_bytes())
            files["art"] = ("popcorn.png", "image/png", (SAMPLE / "popcorn.png").read_bytes())
        path = f'/api/studio/{draft["id"]}/generate'
        http_status, raw = exchange(role or self.manager, path, fields, files)
        self.assertEqual(http_status, status, path + " → " + str(http_status))
        reply = json.loads(raw)
        if status != 200:
            self.assertNotEqual(reply["outcome"], "success")
            return reply["message"]
        c = reply["campaign"]
        self.assertEqual(c["id"], draft["id"])
        self.assertFalse(c["released_at"])
        self.assertTrue(c["report"]["passed"])
        return c

    def release(self, draft, *, status=200, **changes):
        payload = {"key": key(), "revision": draft["revision"], "origin": self.server.origin,
                   "approved": True, **changes}
        result = self.manager.request(f'studio/{draft["id"]}/release', payload, status=status)
        if status != 200:
            self.assertNotEqual(result["outcome"], "success")
            return result["message"]
        self.assertTrue(result["campaign"]["released_at"])
        return result["campaign"]

    def hidden(self, draft):
        cid = draft["id"]
        shopper = self.customer
        self.assertNotIn(cid, [c["id"] for c in shopper.request("session")["campaigns"]])
        for route, body in (("resolve", {"id": cid}), ("claim", {"id": cid, "key": key()}),
                            ("field/" + cid, None)):
            self.assertEqual(shopper.request(route, body, status=404)["outcome"], "unavailable")

    def dashboard(self, cid, **options):
        report = self.manager.request("dashboard?id=" + cid, **options)
        c = report["campaign"]
        self.assertEqual(c["id"], cid)
        self.assertLessEqual(c["reserved"] + c["redeemed"], c["quantity"])
        self.assertEqual(c["reserved"] * c["face_cents"], c["reserved_cents"])
        self.assertEqual(c["redeemed"] * c["face_cents"], c["settled_cents"])
        self.assertEqual(c["remaining_cents"], c["budget_cents"] - c["reserved_cents"] - c["settled_cents"])
        self.assertGreaterEqual(c["remaining_cents"], 0)
        return report

    def test_draft_access_and_failed_uploads(self):
        req = self.form
        self.customer.request("studio", req, status=401)
        self.till.request("studio", req, status=403)
        for bad in ({"face_cents": 0}, {"ends_at": req["starts_at"]}, {"locations": []},
                    {"quantity": 1.5}):
            self.manager.request("studio", {**req, "key": key(), **bad}, status=400)
        created = self.manager.request("studio", req)
        draft = created["campaign"]
        self.assertEqual(self.manager.request("studio", req)["campaign"]["id"], draft["id"])
        self.manager.request("studio", {**req, "quantity": 39}, status=409)
        self.assertEqual(len(self.manager.request("studio")["campaigns"]), 1)
        self.hidden(draft)
        self.release(draft, status=409)
        self.generate(draft, role=self.till, status=403)
        rejected = {
            "rights_missing": self.generate(draft, (SAMPLE / "luna.wav").read_bytes(),
                                            rights="no", status=400),
            "invalid_audio": self.generate(draft, b"invalid input", status=400),
            "conflicting_id": self.generate(draft, (ROOT / "pilot/audio/side-b-15.wav").read_bytes(),
                                             status=400),
        }
        self.hidden(draft)
        latest = self.manager.request("studio/" + draft["id"])["campaign"]
        self.assertFalse(latest["report"])
        self.assertFalse(latest["released_at"])
        self.release(latest, status=409)
        OBSERVED["rejected_uploads"] = rejected

    def test_uploaded_ad_release_package_and_recovery(self):
        draft = self.create()
        cid = draft["id"]
        original = (SAMPLE / "luna.wav").read_bytes()
        generated = self.generate(draft, original, logo=True)
        self.hidden(generated)
        package = f"/api/studio/{cid}/package"
        media = f"/studio/media/{cid}/"
        self.assertEqual(exchange(self.manager, package)[0], 409)
        self.assertNotEqual(exchange(self.customer, media + "ad.wav")[0], 200)
        self.assertEqual(exchange(self.manager, media + "original"), (200, original))
        self.release(generated, status=400, origin="https://example.org")
        self.release(generated, status=400, approved=False)
        self.release(generated, status=409, revision=generated["revision"] + 1)
        self.hidden(generated)
        release_key = key()
        self.release(generated, key=release_key)
        self.server.stop()
        self.server.start()
        self.release(generated, key=release_key)
        self.assertEqual(self.customer.request("resolve", {"id": cid})["campaign"]["name"], "Luna Cinema")
        self.assertNotEqual(exchange(self.customer, media + "original")[0], 200)
        self.assertEqual(exchange(self.customer, package)[0], 401)
        self.assertEqual(exchange(self.till, package)[0], 403)
        self.generate(self.manager.request("studio/" + cid)["campaign"], status=409)
        status, data = exchange(self.manager, package)
        self.assertEqual(status, 200)
        with ZipFile(BytesIO(data)) as archive:
            self.assertIsNone(archive.testzip())
            members = {n: archive.read(n) for n in archive.namelist()}
        expected = {"ad.wav", "ad.mp3", "logo.png", "art.png", "listener-qr.png", "offer-qr.png", "offer.json",
                    "instructions.txt", "manifest.json"}
        self.assertTrue(expected.issubset(members))
        self.assertNotIn(original, members.values())
        offer, manifest = (json.loads(members[n]) for n in ("offer.json", "manifest.json"))
        self.assertEqual(offer["id"], cid)
        self.assertEqual(offer["locations"], self.form["locations"])
        self.assertEqual(offer["face_cents"], 500)
        self.assertNotIn("phone_token", offer)
        self.assertFalse(any(generated["phone_token"].encode() in raw for raw in members.values()))
        self.assertEqual(parse_qs(urlsplit(manifest["links"]["claim"]).query)["source"], ["link"])
        self.assertNotIn("source", parse_qs(urlsplit(manifest["links"]["qr"]).query))
        self.assertEqual(set(manifest["sha256"]), set(members) - {"manifest.json"})
        for filename, expected_digest in manifest["sha256"].items():
            self.assertEqual(digest(members[filename]), expected_digest)
        for route in ("listen", "claim", "qr"):
            url = urlsplit(manifest["links"][route])
            self.assertEqual(f"{url.scheme}://{url.netloc}", self.server.origin)
            self.assertEqual(parse_qs(url.query)["id"], [cid])
        for image in ("logo.png", "art.png", "listener-qr.png", "offer-qr.png"):
            self.assertTrue(members[image].startswith(b"\x89PNG\r\n\x1a\n"))
        recovered = {}
        with tempfile.TemporaryDirectory() as folder:
            for name in ("ad.wav", "ad.mp3"):
                self.assertEqual(exchange(self.customer, media + name), (200, members[name]))
                path = Path(folder) / name
                path.write_bytes(members[name])
                ids = decode_file(path)
                self.assertEqual(set(ids), {cid})
                recovered[name] = ids
        OBSERVED["package"] = {"campaign": cid, "input_sha256": digest(original),
                               "verified_entries": sorted(manifest["sha256"]),
                               "media_sha256": {n: digest(members[n]) for n in recovered},
                               "decoded_ids": recovered}

    def test_same_session_cross_campaign_retries_and_attestation(self):
        cid = self.release(self.generate(self.create()))["id"]
        shared = key()
        luna_body = {"id": cid, "key": shared, "source": "link"}
        side_b = self.customer.claim(shared)["coupon"]
        luna = self.customer.request("claim", luna_body)["coupon"]
        self.assertEqual(luna["face_cents"], 500)
        self.assertNotEqual(side_b["code"], luna["code"])
        self.assertIn(self.form["eligible"], luna["terms"])
        self.assertEqual(self.customer.request("wallet?id=" + cid)["coupon"], luna)
        self.assertEqual(self.customer.request("wallet")["coupon"], side_b)
        self.assertEqual({q["id"] for q in self.customer.request("session")["coupons"]}, {PID, cid})
        self.assertEqual(self.customer.request("claim", {**luna_body, "key": key()})["coupon"], luna)
        self.customer.request("claim", {**luna_body, "source": "manual"}, status=409)
        self.customer.request("cancel", {"id": PID, "key": key(), "code": luna["code"]}, status=409)
        request = {"location": "Uptown", "code": luna["code"], "eligible": True, "key": shared}
        other = Client(self.server, "other")
        for route in ("validate", "redeem"):
            self.assertEqual(other.request(route, request, status=403)["reason"], "wrong_merchant")
            self.till.request(route, {**request, "id": PID}, status=409)
            wrong = self.till.request(route, {**request, "location": "Harbour", "key": key()})
            self.assertEqual(wrong["reason"], "wrong_location")
        self.assertEqual(self.till.request("validate", request)["coupon"], luna)
        no_ticket = {**request, "key": key(), "eligible": False, "coffee": True}
        self.assertEqual(self.till.request("redeem", no_ticket)["reason"], "eligibility_required")
        self.assertEqual(self.dashboard(cid)["campaign"]["reserved_cents"], 500)
        self.assertEqual(self.dashboard(PID)["campaign"]["reserved_cents"], 350)
        receipt = self.till.request("redeem", request)
        self.assertEqual(receipt["outcome"], "success")
        side_receipt = self.till.redeem(side_b["code"], shared)
        self.assertEqual(side_receipt["outcome"], "success")
        self.assertEqual(self.till.request("redeem", request), receipt)
        self.assertEqual(self.till.redeem(side_b["code"], shared), side_receipt)
        self.assertEqual(self.customer.request("claim", luna_body)["coupon"], luna)
        self.assertEqual(self.customer.request("claim", {**luna_body, "key": key()})["outcome"],
                         "already_used")
        self.assertEqual(self.customer.claim()["outcome"], "already_used")
        self.assertEqual(self.dashboard(cid)["campaign"]["settled_cents"], 500)
        self.assertEqual(self.dashboard(PID)["campaign"]["settled_cents"], 350)

    def test_frozen_terms_pause_release_and_revocation(self):
        cid = self.release(self.generate(self.create(lifetime_minutes=1)))["id"]
        config = {"id": cid, "key": key(), "action": "edit", "budget_cents": 80000}
        self.assertEqual(self.manager.request("config", config, status=409)["reason"], "frozen_terms")
        shopper = self.server.visitor()
        self.customer.claim()
        held = self.customer.request("claim", {"id": cid, "key": key()})["coupon"]
        self.manager.request("config", {"id": cid, "key": key(), "action": "pause"})
        new = {"id": cid, "key": key()}
        paused = shopper.request("claim", new)
        self.assertEqual(paused["reason"], "paused")
        self.assertEqual(self.dashboard(PID)["campaign"]["status"], "active")
        payment = {"code": held["code"], "eligible": True, "location": "Riverside", "key": key()}
        self.assertEqual(self.till.request("redeem", payment)["outcome"], "success")
        self.manager.request("config", {"id": cid, "key": key(), "action": "resume"})
        self.assertEqual(shopper.request("claim", new), paused)
        fresh = shopper.request("claim", {"id": cid, "key": key()})["coupon"]
        deadline = datetime.fromisoformat(fresh["expires_at"])
        self.assertEqual(shopper.request("wallet?id=" + cid, at=deadline)["coupon"]["status"], "expired")
        self.assertEqual(self.dashboard(cid, at=deadline)["totals"]["allocation_released"], 1)
        self.assertEqual(self.dashboard(PID, at=deadline)["totals"]["allocation_released"], 0)
        replacement = shopper.request("claim", {"id": cid, "key": key()}, at=deadline)["coupon"]
        self.assertNotEqual(replacement["code"], fresh["code"])
        self.manager.request("config", {"id": cid, "key": key(), "action": "revoke"}, at=deadline)
        self.assertEqual(shopper.request("wallet?id=" + cid, at=deadline)["coupon"]["status"], "revoked")
        self.assertEqual(self.dashboard(cid, at=deadline)["totals"]["allocation_released"], 2)
        self.assertEqual(self.dashboard(cid, at=deadline)["campaign"]["settled_cents"], 500)
        self.assertEqual(self.dashboard(PID, at=deadline)["campaign"]["reserved_cents"], 350)

    def test_scoped_events_reports_and_exports(self):
        cid = self.release(self.generate(self.create()))["id"]
        source_totals = {}
        for source in ("audio", "qr", "manual", "link"):
            client = self.server.visitor()
            same_event = key()
            for target in (PID, cid):
                lookup = {"id": target, "key": same_event, "source": source}
                for _ in range(2):
                    client.request("resolve", lookup)
                    client.request("event", {**lookup, "event": "offer_displayed", "ms": 101})
            body = {"id": cid, "source": source, "key": key()}
            coupon = client.request("claim", body)["coupon"]
            client.request("claim", body)
            order = {"code": coupon["code"], "location": "Uptown", "eligible": True, "key": key()}
            for _ in range(2):
                self.assertEqual(self.till.request("redeem", order)["outcome"], "success")
            source_totals[source] = {"offer_displayed": 1, "campaign_resolved": 1, "claim_requested": 1,
                                     "coupon_issued": 1, "coupon_redeemed": 1}
        report = self.dashboard(cid)
        self.assertEqual(report["sources"], source_totals)
        self.assertEqual(report["totals"]["coupon_redeemed"], 4)
        self.assertEqual(report["latencies"]["offer_displayed"]["n"], 4)
        self.assertEqual(self.dashboard(PID)["totals"]["coupon_redeemed"], 0)
        self.assertEqual(self.dashboard(PID)["totals"]["offer_displayed"], 4)
        exported = self.manager.request("export.json?id=" + cid)
        self.assertEqual(exported["campaign"]["id"], cid)
        self.assertEqual(exported["sources"], source_totals)
        self.assertNotIn(coupon["code"], json.dumps(exported))
        self.assertNotIn("Side B Coffee", json.dumps(exported))
        for target, redemptions in ((cid, "4"), (PID, "0")):
            status, data = exchange(self.manager, "/api/export.csv?id=" + target)
            self.assertEqual(status, 200)
            rows = {r["event"]: r for r in csv.DictReader(StringIO(data.decode()))}
            self.assertEqual(rows["coupon_redeemed"]["events"], redemptions)
            self.assertNotIn(coupon["code"].encode(), data)
        OBSERVED["sources"] = report["sources"]

    def test_retention_is_scoped_to_ended_campaign(self):
        end = iso(datetime.now(UTC) + timedelta(hours=1))
        cid = self.release(self.generate(self.create(ends_at=end)))["id"]
        first = self.customer.claim()["coupon"]
        order_id = key()
        receipt = self.till.redeem(first["code"], order_id)
        self.manager.request("config", {"id": PID, "key": key(), "lifetime_minutes": 4320})
        held = self.server.visitor().claim()["coupon"]
        moon = self.customer.request("claim", {"id": cid, "key": key()})["coupon"]
        self.till.request("redeem", {"code": moon["code"], "location": "Uptown",
                                      "eligible": True, "key": key()})
        self.server.stop()
        # Advance the maintenance clock by two days. Side B has another 28 days left.
        script = """
from contextlib import closing
from datetime import timedelta
import pilot.manage as m
future = m.utc() + timedelta(days=2)
m.utc = lambda: future
with closing(m.connect()) as db:
    m.prune(db)
"""
        env = dict(self.server.env, CM_RETENTION_DAYS="1")
        subprocess.run([sys.executable, "-c", script], cwd=ROOT, env=env, check=True,
                       stdout=subprocess.DEVNULL)
        self.server.start()
        self.manager.request("studio/" + cid, status=404)
        self.customer.request("resolve", {"id": cid}, status=404)
        self.customer.request("claim", {"id": cid, "key": key()}, status=404)
        self.assertEqual(self.till.redeem(first["code"], order_id), receipt)
        active = self.till.request("validate", {"code": held["code"], "location": "Harbour"})
        self.assertEqual(active["coupon"], held)
        campaign = self.dashboard(PID)["campaign"]
        self.assertEqual((campaign["reserved_cents"], campaign["settled_cents"]), (350, 350))

    def parallel(self, label, jobs):
        barrier = threading.Barrier(len(jobs), timeout=20)

        def perform(job):
            actor, route, body = job
            barrier.wait()
            reply = actor.request(route, body)
            return body["id"], reply, actor.metrics[-1]["worker"]

        with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
            rows = list(pool.map(perform, jobs))
        counts = {}
        for cid in {row[0] for row in rows}:
            responses = [row for row in rows if row[0] == cid]
            workers = Counter(r[2] for r in responses)
            self.assertNotIn(None, workers)
            self.assertGreaterEqual(len(workers), 2)
            outcomes = Counter(r[1]["outcome"] for r in responses)
            counts[cid] = {"workers": dict(workers), "outcomes": dict(outcomes)}
        OBSERVED[label] = counts
        return rows

    def test_parallel_campaign_caps_and_redemption(self):
        a = self.release(self.generate(self.create(quantity=4, budget_cents=2000)))["id"]
        b = self.release(self.generate(self.create(name="Luna Annex", quantity=12, budget_cents=1050)))["id"]
        self.assertNotEqual(a, b)
        jobs = [(self.server.visitor(), "claim", {"id": cid, "key": key()})
                for _ in range(16) for cid in (a, b)]
        rows = self.parallel("claim_races", jobs)
        codes = {}
        for cid, expected in ((a, 4), (b, 2)):
            self.assertEqual(OBSERVED["claim_races"][cid]["outcomes"],
                             {"success": expected, "unavailable": 16 - expected})
            winners = [r["coupon"] for actual, r, _ in rows if actual == cid and r["outcome"] == "success"]
            self.assertEqual(len(winners), expected)
            self.assertEqual(len({c["code"] for c in winners}), expected)
            self.assertTrue(all(c["id"] == cid for c in winners))
            self.assertEqual(self.dashboard(cid)["campaign"]["remaining"], 0)
            self.assertEqual(self.dashboard(cid)["campaign"]["reserved"], expected)
            codes[cid] = winners[0]["code"]
        jobs = [(Client(self.server, "merchant"), "redeem",
                 {"id": cid, "key": key(), "code": codes[cid], "eligible": True, "location": "Riverside"})
                for _ in range(16) for cid in (a, b)]
        self.parallel("redemption_races", jobs)
        for cid, expected in ((a, 4), (b, 2)):
            self.assertEqual(OBSERVED["redemption_races"][cid]["outcomes"], {"success": 1, "already_used": 15})
            c = self.dashboard(cid)["campaign"]
            self.assertEqual((c["redeemed"], c["reserved"], c["settled_cents"]), (1, expected - 1, 500))
        self.assertEqual(self.dashboard(PID)["campaign"]["remaining"], 100)
        conn = sqlite3.connect(self.server.home / "pilot.sqlite")
        try:
            receipts = dict(conn.execute("SELECT id,count(*) FROM redemptions JOIN coupons USING(code) GROUP BY id"))
        finally:
            conn.close()
        self.assertEqual(receipts, {a: 1, b: 1})
        OBSERVED["committed_receipts"] = receipts

    def test_revision_gates_trials_and_replacement_upload(self):
        generated = self.generate(self.create())
        cid = generated["id"]
        endpoint = "studio/" + cid
        test_route = "studio/phone/" + generated["phone_token"]
        test = self.customer.request(test_route)
        self.assertEqual(test["revision"], generated["revision"])
        # An explicit virtual control cannot satisfy a physical test gate.
        conditions = dict.fromkeys(("receiver", "os", "browser", "speaker", "volume", "environment",
                                   "distance", "orientation"), "N/A • simulated API control")
        observation = {"key": key(), "revision": test["revision"], "mp3_sha256": test["mp3_sha256"],
                       "mode": "virtual", "conditions": conditions, "decoded_id": cid,
                       "outcome": "decoded", "candidates": 1, "elapsed_ms": 15000, "sample_rate": 44100}
        for _ in range(2):
            self.assertFalse(self.customer.request(test_route, observation)["passed"])
        self.customer.request(test_route, {**observation, "elapsed_ms": 16000}, status=409)
        self.assertEqual(len(self.manager.request(endpoint)["campaign"]["trials"]), 1)
        self.generate(generated, b"not playable", status=400)
        unchanged = self.manager.request(endpoint)["campaign"]
        self.assertEqual(unchanged["report"], generated["report"])
        self.assertEqual(unchanged["revision"], generated["revision"])
        changes = {**self.form, "revision": generated["revision"], "quantity": 38}
        edited = self.manager.request(endpoint, changes)["campaign"]
        self.assertGreater(edited["revision"], generated["revision"])
        self.assertEqual(edited["trials"], [])
        self.customer.request(test_route, status=404)
        self.manager.request(endpoint, changes, status=409)
        self.generate(generated, status=409)
        self.release(generated, status=409)
        replaced = self.generate(edited, (SAMPLE / "luna.wav").read_bytes())
        self.assertNotEqual(replaced["report"]["mp3"]["sha256"], generated["report"]["mp3"]["sha256"])
        self.assertEqual(replaced["report"]["input"]["sha256"], digest((SAMPLE / "luna.wav").read_bytes()))
        self.customer.request("studio/phone/" + edited["phone_token"], status=404)
        self.hidden(replaced)
        self.release(replaced)
        self.manager.request(endpoint, {**changes, "revision": replaced["revision"]}, status=409)
        self.assertEqual(self.dashboard(cid)["campaign"]["quantity"], 38)
        self.assertEqual(self.dashboard(cid)["totals"]["claim_requested"], 0)

    def test_local_distribution_pass_and_wrong_campaign_rejection(self):
        c = self.generate(self.create())
        cid = c["id"]
        status, original = exchange(self.manager, f"/studio/media/{cid}/ad.mp3")
        self.assertEqual(status, 200)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "local.mp3"
            subprocess.run(["ffmpeg", "-v", "error", "-i", "pipe:0", "-b:a", "128k", str(path)],
                           input=original, check=True)
            transcode = path.read_bytes()
        route = f"/api/studio/{cid}/distribution"
        for media, expected in ((transcode, True), ((ROOT / "pilot/audio/side-b-15.mp3").read_bytes(), False)):
            fields = {"key": key(), "revision": c["revision"], "attest": "yes",
                      "channel": "Local MP3 transcode" if expected else "Local wrong campaign control"}
            files = {"audio": ("local.mp3", "audio/mpeg", media)}
            for _ in range(2):
                status, result = exchange(self.manager, route, fields, files)
                self.assertEqual(status, 200)
                rows = json.loads(result)["campaign"]["trials"]
                self.assertEqual(rows[0]["passed"], expected)
                self.assertEqual(rows[0]["sha256"], digest(media))
        self.assertEqual(len(rows), 2)
        self.hidden(c)
        OBSERVED["local_distribution_controls"] = [
            {k: r[k] for k in ("channel", "passed", "decoded_id", "sha256")} for r in rows]


class Legacy(unittest.TestCase):
    def test_deployment_disables_studio(self):
        temporary = Service()
        self.addCleanup(temporary.close)
        env = dict(temporary.env, CM_MODE="deploy", CM_ORIGIN="https://example.org")
        subprocess.run([sys.executable, "-m", "pilot.manage", "init"], cwd=ROOT, env=env,
                       check=True, stdout=subprocess.DEVNULL)
        script = """
from pilot.app import app, config
c = app.test_client()
opts = {"base_url": "https://example.org", "headers": {"Authorization": "Bearer " + config["tokens"]["manager"]}}
assert c.get("/api/dashboard", **opts).status_code == 200
assert c.get("/studio", **opts).status_code == 404
assert c.get("/api/studio", **opts).status_code == 404
assert c.post("/api/studio", json={}, **opts).status_code == 404
"""
        subprocess.run([sys.executable, "-c", script], cwd=ROOT, env=env, check=True)

    def test_isolated_pilot_001_regression(self):
        baseline = replay_regression()
        OBSERVED["pilot_001_regression"] = baseline
        self.assertEqual((baseline["total"], baseline["failures"], baseline["errors"]), (19, 0, 0))

    def test_pilot_001_migration(self):
        try:
            check = subprocess.run(["git", "cat-file", "-e", BASE + "^{commit}"], cwd=ROOT, capture_output=True)
        except FileNotFoundError:
            self.skipTest("Git unavailable")
        if check.returncode:
            self.skipTest("PILOT-001 history unavailable")
        OBSERVED["migration"] = migrate_legacy()


def inputs():
    record = metadata(COMMAND)
    more = ["pilot/audio/measure.mjs", "pilot/audio/transport.py", "pilot/static/decoder.mjs",
            "adaptive.py", "codec_v2.py", "wolfsonic.py", "pilot/audio/side-b-15.wav",
            "pilot/audio/side-b-15.mp3", "pilot/studio_assets/voices/invite.wav",
            "pilot/studio_assets/voices/terms.wav"]
    for p in [ROOT / f for f in more] + [SAMPLE / n for n in ("luna.wav", "luna.png", "popcorn.png")]:
        record["sha256"][str(p.relative_to(ROOT))] = digest(p.read_bytes())
    record["config"]["OPENBLAS_NUM_THREADS"] = 1
    for tool, flag in (("node", "--version"), ("ffmpeg", "-version")):
        record["host"][tool] = subprocess.check_output([tool, flag], text=True).splitlines()[0]
    return record


if __name__ == "__main__":
    record = inputs()
    suite = unittest.TestSuite()
    for group in (Studio, Legacy):
        suite.addTests(unittest.defaultTestLoader.loadTestsFromTestCase(group))
    names = [case.id().split(".")[-1] for case in suite]
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    failures = {case.id().split(".")[-1] for case, _ in result.errors + result.failures}
    skipped = {case.id().split(".")[-1]: reason for case, reason in result.skipped}
    record.update(development_attempts=[
                      {"source": "uncommitted schema and server under concurrent edits",
                       "scope": "initial six-case development subset", "passed": 5, "failed": 1,
                       "failure": "Worker restart loaded a newer app requiring the published view while the "
                                  "fixture still used an interim schema without that view. Session returned 503.",
                       "follow_up": "Fresh database with consistent migrations passed the targeted rerun."}],
                  total=result.testsRun, errors=len(result.errors), failures=len(result.failures),
                  skipped=skipped, observations=OBSERVED,
                  tests={n: "failed" if n in failures else "skipped" if n in skipped else "passed" for n in names},
                  limits="Fictional local transactions. One simulated virtual API control and a local FFmpeg "
                         "transcode. No physical speaker, customer, live channel or actual purchase evidence.")
    RESULTS.mkdir(exist_ok=True)
    (RESULTS / "service.json").write_text(json.dumps(record, indent=2) + "\n")
    sys.exit(int(not result.wasSuccessful()))
