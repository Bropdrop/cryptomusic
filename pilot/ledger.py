"""One execution context per API transaction. Callers must hold BEGIN IMMEDIATE."""
import base64
from datetime import timedelta
import json
import re
import secrets

from .manage import CAMPAIGN_ID, digest, iso, parse

SOURCES = {"audio", "manual", "qr", "link", "digital", "file"}
REASONS = {"unsupported", "denied", "background", "stopped", "no_offer", "audio_error",
           "network", "unknown_campaign", "timeout"}
STAGES = {
    "listener_opened": "client", "listening_started": "client", "candidate_decoded": "client",
    "campaign_resolved": "server", "offer_displayed": "client", "claim_requested": "server",
    "coupon_issued": "server", "coupon_redeemed": "server", "allocation_released": "server",
}


def fail(reason="invalid_request", status=400, outcome="not_eligible"):
    return {"outcome": outcome, "reason": reason}, status


def success(**data):
    return {"outcome": "success", **data}, 200


def unavailable(reason):
    return fail(reason, 200, "unavailable")


def valid_key(key):
    return isinstance(key, str) and re.fullmatch("[A-Za-z0-9._:-]{8,96}", key)


def valid_id(value):
    return isinstance(value, str) and re.fullmatch("[0-9A-F]{12}", value)


def public(row):
    if row is None:
        return None
    data = dict(row)
    data["locations"] = json.loads(data["locations"])
    for field in ("mode", "source", "sid", "state"):
        data.pop(field, None)
    return data


class Ledger:
    def __init__(self, db, now, sid, campaign_id=CAMPAIGN_ID):
        self.db = db
        self.now = now
        self.at = iso(now)
        self.sid = sid
        self.id = campaign_id

    def describe(self, row):
        data = public(row)
        if data is None:
            return None
        creative = self.db.execute("""
            SELECT logo IS NOT NULL, art IS NOT NULL, json_extract(report,'$.seconds')
            FROM studio WHERE id=?""", (data["id"],)).fetchone()
        data.update(has_logo=bool(creative and creative[0]), has_art=bool(creative and creative[1]),
                    seconds=creative[2] if creative else 30 if data["id"] == CAMPAIGN_ID else None)
        return data

    def campaign(self):
        row = self.db.execute("SELECT * FROM campaign WHERE id=?", (self.id,)).fetchone()
        data = self.describe(row)
        totals = self.db.execute("SELECT * FROM ledger WHERE id=?", (self.id,)).fetchone()
        for field in ("reserved", "redeemed", "reserved_cents", "settled_cents"):
            data[field] = totals[field] if totals else 0
        data["remaining_cents"] = data["budget_cents"] - data["reserved_cents"] - data["settled_cents"]
        data["remaining"] = min(data["quantity"] - data["reserved"] - data["redeemed"],
                                data["remaining_cents"] // data["face_cents"])
        state = row["state"]
        if state != "revoked":
            if self.at >= data["ends_at"]:
                state = "ended"
            elif self.at < data["starts_at"]:
                state = "scheduled"
            elif state == "active" and not data["remaining"]:
                state = "exhausted"
        data.update(status=state, paused=row["state"] == "paused")
        return data

    def offer(self):
        campaign = self.campaign()
        return {k: campaign[k] for k in ("id", "name", "offer", "terms", "locations", "ends_at",
                                        "starts_at", "quantity", "face_cents", "lifetime_minutes",
                                        "status", "remaining", "has_logo", "has_art", "seconds")}

    def latest(self):
        return self.describe(self.db.execute(
            "SELECT * FROM coupons WHERE id=? AND sid=? ORDER BY issued_at DESC,rowid DESC LIMIT 1",
            (self.id, self.sid)).fetchone())

    def observe(self, event, key=None, *, origin="server", sid=None, source=None, reason=None, ms=None):
        self.db.execute("INSERT OR IGNORE INTO events VALUES (?,?,?,?,?,?,?,?,?)", (
            sid or self.sid, event, key or secrets.token_hex(16), self.at, source, reason, ms, origin, self.id))

    def audit(self, actor, action, detail):
        self.db.execute("INSERT INTO audit VALUES (?,?,?,?,?)", (self.at, actor, action, detail, self.id))

    def expire(self):
        for row in self.db.execute("SELECT * FROM coupons WHERE status='reserved' AND expires_at<=?",
                                   (self.at,)).fetchall():
            Ledger(self.db, self.now, self.sid, row["id"]).release(row, "expired", "system")

    def release(self, row, status, actor):
        self.db.execute("UPDATE coupons SET status=? WHERE code=?", (status, row["code"]))
        self.observe("allocation_released", sid=row["sid"], source=row["source"], reason=status)
        self.audit(actor, status, f"Released {row['face_cents']} cents")

    def limit(self, bucket, maximum):
        """Fixed one-minute interval from first admitted request."""
        used = self.db.execute("SELECT hits FROM limits WHERE id=? AND bucket=?", (self.id, bucket)).fetchone()
        if used and used[0] >= maximum:
            return False
        self.db.execute("""INSERT INTO limits VALUES (?,?,1,?)
                        ON CONFLICT(id,bucket) DO UPDATE SET hits=hits+1""",
                        (bucket, iso(self.now + timedelta(minutes=1)), self.id))
        return True

    def operate(self, actor, operation, data, fn):
        key = data.get("key")
        if not valid_key(key):
            return fail()
        identity = (self.id, actor, operation, key)
        request_hash = digest(json.dumps(data, sort_keys=True))
        old = self.db.execute("SELECT * FROM operations WHERE id=? AND actor=? AND operation=? AND key=?",
                              identity).fetchone()
        if old:
            if old["digest"] != request_hash:
                return fail("key_conflict", 409)
            return json.loads(old["result"]), old["http"]
        body, http = fn()
        if http < 400 or http in (404, 409):
            self.db.execute("INSERT INTO operations VALUES (?,?,?,?,?,?,?,?)",
                            (actor, operation, key, request_hash, json.dumps(body), http, self.at, self.id))
        if http != 429 and body.get("reason") and operation in ("claim", "redeem"):
            self.observe("error", reason=body["reason"])
        return body, http

    def resolve(self, data):
        if not valid_id(data.get("id")):
            return fail()
        key = data.get("key")
        if key is not None and not valid_key(key):
            return fail()
        if data["id"] != self.id:
            self.observe("error", key, reason="unknown_campaign")
            return fail("unknown_campaign", 404, "unavailable")
        self.observe("campaign_resolved", key, source=data.get("source"))
        return success(campaign=self.offer(), coupon=self.latest())

    def claim(self, data):
        if not valid_id(data.get("id")):
            return fail()
        source = data.get("source", "manual")
        self.observe("claim_requested", source=source)
        if data["id"] != self.id:
            return fail("unknown_campaign", 404, "unavailable")
        old = self.latest()
        if old and old["status"] == "reserved":
            return success(coupon=old)
        if old and old["status"] == "redeemed":
            return fail("already_used", 200, "already_used")
        c = self.campaign()
        if c["status"] != "active":
            return unavailable(c["status"])
        expires = min(c["ends_at"], iso(self.now + timedelta(minutes=c["lifetime_minutes"])))
        code = base64.b32encode(secrets.token_bytes(16)).decode().rstrip("=")
        self.db.execute("""INSERT INTO coupons SELECT ?,id,?,?,name,offer,terms,locations,face_cents,
                         ?,?,'reserved',NULL FROM campaign WHERE id=?""",
                        (code, self.sid, source, self.at, expires, self.id))
        self.observe("coupon_issued", source=source)
        return success(coupon=self.latest())

    def coupon_action(self, operation, data):
        code = data.get("code")
        if not isinstance(code, str):
            return fail()
        row = self.db.execute("SELECT * FROM coupons WHERE code=? AND id=?", (code, self.id)).fetchone()
        cancel = operation == "cancel"
        if row is None or (cancel and row["sid"] != self.sid):
            return unavailable("unknown_coupon")
        if not cancel and data.get("location") not in json.loads(row["locations"]):
            return fail("wrong_location", 200)
        if row["status"] == "redeemed":
            return fail("already_used", 200, "already_used")
        if row["status"] == "expired":
            return fail("expired", 200, "expired")
        if row["status"] != "reserved":
            return unavailable(row["status"])
        if self.at < row["issued_at"]:
            return unavailable("scheduled")
        if cancel:
            self.release(row, "cancelled", "customer")
        if operation == "redeem":
            attestation = "coffee" if self.id == CAMPAIGN_ID else "eligible"
            if data.get(attestation) is not True:
                return fail("coffee_required" if attestation == "coffee" else "eligibility_required", 200)
            self.db.execute("INSERT INTO redemptions VALUES (?,'merchant',?,1,?)",
                            (code, data["location"], self.at))
            self.observe("coupon_redeemed", sid=row["sid"], source=row["source"])
            self.audit("merchant", "redeemed",
                       f"{data['location']} · {attestation} attested · {row['face_cents']} cents")
        return success(coupon=self.describe(self.db.execute(
            "SELECT * FROM coupons WHERE code=? AND id=?", (code, self.id)).fetchone()))

    def configure(self, data):
        previous = self.campaign()
        if previous["status"] == "revoked":
            return unavailable("revoked")
        attributes = {"quantity", "budget_cents", "lifetime_minutes", "starts_at", "ends_at"}
        action = data.get("action", "edit")
        if self.id != CAMPAIGN_ID and (action == "edit" or data.keys() - {"id", "key", "action"}):
            return fail("frozen_terms", 409)
        if data.keys() - attributes - {"id", "key", "action"}:
            return fail()
        if action not in ("edit", "pause", "resume", "revoke"):
            return fail()
        changes = {field: data[field] for field in attributes if field in data}
        for field, value in changes.items():
            if field.endswith("_at"):
                try:
                    changes[field] = iso(parse(value))
                except (ValueError, TypeError, OverflowError):
                    return fail()
            elif type(value) is not int or not 0 <= value <= 100_000_000:
                return fail()
        c = {**previous, **changes}
        if (not c["quantity"] or not 1 <= c["lifetime_minutes"] <= 43200
                or c["starts_at"] >= c["ends_at"]):
            return fail()
        if (c["quantity"] < c["reserved"] + c["redeemed"] or
                c["budget_cents"] < c["reserved_cents"] + c["settled_cents"]):
            return fail("committed_allocation", 409)
        if self.db.execute("""SELECT 1 FROM coupons WHERE id=? AND status='reserved'
                               AND (expires_at>? OR issued_at<?) LIMIT 1""",
                           (self.id, c["ends_at"], c["starts_at"])).fetchone():
            return fail("frozen_window", 409)
        state = {"pause": "paused", "resume": "active", "revoke": "revoked",
                 "edit": "paused" if previous["paused"] else "active"}[action]
        if action == "revoke":
            for row in self.db.execute("SELECT * FROM coupons WHERE status='reserved' AND id=?", (self.id,)).fetchall():
                self.release(row, "revoked", "manager")
        self.db.execute("""UPDATE campaign SET state=:state,quantity=:quantity,budget_cents=:budget_cents,
                        lifetime_minutes=:lifetime_minutes,starts_at=:starts_at,ends_at=:ends_at WHERE id=:id""",
                        {**c, "state": state})
        diff = [f"{k} {previous[k]} → {v}" for k, v in sorted(changes.items()) if previous[k] != v]
        self.audit("manager", action, ", ".join(diff) or state)
        return success(campaign=self.campaign())
