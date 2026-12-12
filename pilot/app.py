"""WSGI application. Never accept client identities, amounts or validity windows in a claim."""
from datetime import timedelta
import hmac
import os
import secrets
import sqlite3
import time
from urllib.parse import urlsplit

from flask import Flask, Response, abort, g, make_response, request, send_from_directory, session
from werkzeug.exceptions import HTTPException

from .ledger import Ledger, REASONS, SOURCES, STAGES, fail, success, unavailable, valid_id, valid_key
from .manage import (CAMPAIGN_ID, HERE, MODE, ORIGIN, cleanup, connect, digest, iso, parse,
                     settings, utc)
from .reporting import dashboard, report_csv
from .studio import studio

config = settings()
network_limit = max(1, int(os.getenv("CM_NETWORK_LIMIT", "120")))
app = Flask(__name__)
app.config.update(SECRET_KEY=config["secret"], MAX_CONTENT_LENGTH=8192,
                  SESSION_COOKIE_NAME="cm_browser", SESSION_COOKIE_HTTPONLY=True,
                  SESSION_COOKIE_SAMESITE="Lax", SESSION_COOKIE_SECURE=MODE == "deploy",
                  PERMANENT_SESSION_LIFETIME=timedelta(days=90),
                  SESSION_REFRESH_EACH_REQUEST=False)
if MODE == "deploy":
    app.config["TRUSTED_HOSTS"] = [urlsplit(ORIGIN).hostname]


@app.before_request
def begin():
    g.start_time = time.perf_counter()


@app.after_request
def headers(response):
    response.headers.update({
        "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff",
        "Permissions-Policy": "microphone=(self), camera=(self), geolocation=()",
        "Content-Security-Policy": (
            "default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'self'; "
            "img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; "
            "worker-src 'self' blob:" + ("; frame-ancestors 'none'" if MODE == "deploy" else "")),
    })
    if request.path.startswith("/api/"):
        response.headers["Cache-Control"] = "private, no-store"
        if MODE == "test":
            response.headers["X-Worker"] = str(os.getpid())
        if "start_time" in g:
            response.headers["Server-Timing"] = f"app;dur={(time.perf_counter()-g.start_time)*1000:.3f}"
    return response


@app.errorhandler(HTTPException)
def error(exc):
    if request.path.startswith("/api/"):
        return fail(status=exc.code)
    return exc


@app.route("/")
@app.route("/listen")
@app.route("/merchant")
@app.route("/campaign")
@app.route("/wallet")
@app.route("/play")
@app.route("/c")
def index():
    return app.send_static_file("index.html")


@app.get("/sw.js")
def worker():
    return app.send_static_file("sw.js")


@app.get("/field")
def field():
    return app.send_static_file("field.html")


@app.get("/audio/<file>")
def audio(file):
    if file != "manifest.json" and not (file.startswith("side-b-") and file.endswith((".wav", ".mp3"))):
        abort(404)
    return send_from_directory(HERE / "audio", file)


def operator(book):
    authorization = request.headers.get("Authorization")
    if authorization is not None:
        for role, secret in config["tokens"].items():
            if hmac.compare_digest(authorization.encode(), ("Bearer " + secret).encode()):
                return role
        return None
    result = book.db.execute("SELECT role FROM access WHERE kind='staff' AND hash=? AND expires_at>?",
                             (digest(request.cookies.get("cm_staff", "")), book.at)).fetchone()
    return result["role"] if result else None


app.config.update(CM_OPERATOR=operator, CM_ORIGIN=ORIGIN)
app.register_blueprint(studio)


def login(book, data, logout=False):
    current = digest(request.cookies.get("cm_staff", ""))
    if logout:
        book.db.execute("DELETE FROM access WHERE kind='staff' AND hash=?", (current,))
        response = make_response(*success())
        response.delete_cookie("cm_staff")
        return response
    role = data.get("role")
    if role not in ("merchant", "manager", "other"):
        return fail()
    if MODE == "deploy":
        token = data.get("token")
        if not isinstance(token, str) or not book.db.execute(
                "DELETE FROM access WHERE hash=? AND role=? AND kind='login' AND expires_at>?",
                (digest(token), role, book.at)).rowcount:
            return fail("unauthorized", 401)
    book.db.execute("DELETE FROM access WHERE kind='staff' AND hash=?", (current,))
    staff = secrets.token_urlsafe(32)
    book.db.execute("INSERT INTO access VALUES (?,?,'staff',?)",
                    (digest(staff), role, iso(book.now + timedelta(minutes=30))))
    book.db.execute("INSERT INTO audit VALUES (?,?,?,?,NULL)", (book.at, role, "login", "Staff session"))
    response = make_response(*success(role=role))
    response.set_cookie("cm_staff", staff, max_age=1800, httponly=True,
                        secure=MODE == "deploy", samesite="Strict")
    return response


def telemetry(book, data):
    event, key, ms = data.get("event"), data.get("key"), data.get("ms")
    if (not valid_key(key) or not isinstance(event, str) or
            (ms is not None and (type(ms) not in (int, float) or not 0 <= ms <= 3600_000))):
        return fail()
    reason = data.get("reason")
    if event == "error":
        if not isinstance(reason, str) or reason not in REASONS:
            return fail()
    elif STAGES.get(event) != "client" or reason is not None:
        return fail()
    book.observe(event, key, origin="client", source=data.get("source"), reason=reason,
                 ms=None if ms is None else round(ms))
    return success()


def network_key():
    peer = ("network/" + (request.remote_addr or "")).encode()
    return hmac.digest(config["secret"].encode(), peer, "sha256").hex()


def dispatch(route, data, book):
    # Authenticate before looking up a merchant-submitted coupon or returning a report.
    till = route in ("validate", "redeem")
    manager = route in ("dashboard", "config", "export.csv", "export.json")
    if till or manager:
        role = operator(book)
        if not role:
            return fail("unauthorized", 401)
        if till and role != "merchant":
            return fail("wrong_merchant", 403)
        if manager and role != "manager":
            return fail("unauthorized", 403)

    if route.startswith("field/"):
        cid = route[6:]
    elif route in ("wallet", "session", "dashboard", "export.csv", "export.json"):
        cid = request.args.get("id", CAMPAIGN_ID)
    elif till or route == "cancel":
        code = data.get("code")
        if not isinstance(code, str):
            return fail()
        row = book.db.execute("SELECT id,sid FROM coupons WHERE code=?", (code,)).fetchone()
        if row is None or (route == "cancel" and row["sid"] != book.sid):
            return unavailable("unknown_coupon")
        cid = row["id"]
        if data.get("id", cid) != cid:
            return fail("campaign_mismatch", 409)
    elif route in ("claim", "resolve", "event", "config"):
        cid = data.get("id", CAMPAIGN_ID)
    else:
        cid = CAMPAIGN_ID
    if not valid_id(cid):
        return fail()
    if not book.db.execute("SELECT 1 FROM published WHERE id=?", (cid,)).fetchone():
        return fail("unknown_campaign", 404, "unavailable")
    book = Ledger(book.db, book.now, book.sid, cid)
    if route in ("resolve", "event"):
        if not book.limit("events:" + book.sid, 60) or not book.limit("reports:" + network_key(), 1200):
            return fail("rate_limited", 429, "temporary_error")
    if route == "login" and not book.limit("login:" + network_key(), 120):
        return fail("rate_limited", 429, "temporary_error")
    if route.startswith("field/"):
        return success(campaign=book.offer())
    if route in ("login", "logout"):
        return login(book, data, route == "logout")
    if route in ("session", "claim", "cancel"):
        marker = digest("wallet/" + book.sid)[:24]
        if route == "session":
            campaigns, coupons = [], []
            for row in book.db.execute("SELECT id FROM campaign WHERE id IN published ORDER BY rowid"):
                selected = Ledger(book.db, book.now, book.sid, row["id"])
                campaigns.append(selected.offer())
                latest = selected.latest()
                if latest:
                    coupons.append(latest)
            return success(demo=MODE != "deploy", role=operator(book), coupon=book.latest(),
                           campaigns=campaigns, coupons=coupons, marker=marker)
        if data.get("marker", marker) != marker:
            return fail("session_changed", 409)
    if route == "wallet":
        return success(coupon=book.latest())
    if till:
        if route == "validate":
            return book.coupon_action(route, data)
        return book.operate(role, route, data, lambda: book.coupon_action(route, data))
    if manager:
        if route == "config":
            return book.operate(role, route, data, lambda: book.configure(data))
        report = dashboard(book)
        if route == "dashboard":
            return success(**report)
        response = (Response(report_csv(report), mimetype="text/csv")
                    if route.endswith(".csv") else make_response(report))
        response.headers["Content-Disposition"] = f'attachment; filename="{cid}-{MODE}-{route}"'
        return response
    if "source" in data and (not isinstance(data["source"], str) or data["source"] not in SOURCES):
        return fail()
    if route == "resolve":
        return book.resolve(data)
    if route == "event":
        return telemetry(book, data)
    if route == "cancel":
        def cancel():
            if not book.limit("cancel:" + book.sid, 10) or not book.limit("void:" + network_key(), network_limit):
                return fail("rate_limited", 429, "temporary_error")
            return book.coupon_action(route, data)
        return book.operate(book.sid, route, data, cancel)
    if route == "claim":
        def issue():
            if not book.limit("sid:" + book.sid, 10) or not book.limit("net:" + network_key(), network_limit):
                return fail("rate_limited", 429, "temporary_error")
            return book.claim(data)
        return book.operate(book.sid, route, data, issue)
    return fail(status=404)


@app.route("/api/<path:route>", methods=["GET", "POST"])
def api(route):
    read = route.startswith("field/") or route in ("session", "wallet", "dashboard", "export.json", "export.csv")
    data = {}
    if read:
        if request.method not in ("GET", "HEAD"):
            return fail(status=405)
    else:
        if request.method != "POST":
            return fail(status=405)
        site = request.headers.get("Sec-Fetch-Site")
        # The local preview proxy may rewrite Host. Never relax the configured deployment origin.
        preview = MODE == "demo" and not ORIGIN and site == "same-origin"
        if site == "cross-site" or (request.origin and not preview and request.origin not in (
                (ORIGIN,) if ORIGIN else ("https://" + request.host, "http://" + request.host))):
            return fail("unauthorized", 403)
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return fail()
    if route in ("session", "wallet", "resolve") and not session.get("sid"):
        session.permanent = True
        session["sid"] = secrets.token_urlsafe(24)
    sid = session.get("sid")
    if route in ("event", "claim", "cancel") and not sid:
        return fail("session_required", 401)
    db = None
    try:
        db = connect()
        db.execute("BEGIN IMMEDIATE")
        now = utc()
        if MODE == "test" and "X-Now" in request.headers:
            now = parse(request.headers["X-Now"])
        book = Ledger(db, now, sid or "operator")
        cleanup(db, now)
        book.expire()
        result = dispatch(route, data, book)
        db.commit()
        return result
    except sqlite3.Error:
        app.logger.exception("Ledger transaction failed")
        return fail("busy", 503, "temporary_error")
    finally:
        if db is not None:
            db.close()
