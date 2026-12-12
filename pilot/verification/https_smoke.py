"""Deploy-mode API over CA-verified loopback TLS. No external network or physical devices."""
from datetime import UTC, datetime
import hashlib
import http.client
from http.cookies import SimpleCookie
import json
import os
from pathlib import Path
import platform
import secrets
import socket
import ssl
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
ID = "53B10C0FFEE1"
INPUTS = ["app.py", "manage.py", "ledger.py", "reporting.py", "dev_https.py",
          "migrations/001.sql", "verification/https_smoke.py", "requirements.lock"]


def run(workspace, listener, record):
    listener.bind(("127.0.0.1", 0))
    listener.listen(32)
    host, port = listener.getsockname()
    origin = f"https://{host}:{port}"
    env = {k: v for k, v in os.environ.items() if not k.startswith(("CM_", "GUNICORN_"))}
    env.update(CM_MODE="deploy", CM_ORIGIN=origin, CM_HOME=str(workspace / "state"))
    tls = workspace / "tls"

    def command(module, *args):
        return subprocess.check_output([sys.executable, "-m", module, *args], text=True,
                                       cwd=ROOT, env=env).strip()

    command("pilot.dev_https", host, tls)
    command("pilot.manage", "init")
    ctx = ssl.create_default_context(cafile=str(tls / "test-ca.crt"))
    server = subprocess.Popen([
        sys.executable, "-m", "gunicorn", "-w", "2", "--bind", f"fd://{listener.fileno()}",
        "--certfile", tls / "server.crt", "--keyfile", tls / "server.key",
        "--log-level", "error", "pilot.app:app",
    ], cwd=ROOT, env=env, pass_fds=(listener.fileno(),))
    try:
        cookies = SimpleCookie()

        def api(route, body=None, expected=200):
            connection = http.client.HTTPSConnection(host, port, context=ctx, timeout=5)
            try:
                headers = {"Content-Type": "application/json", "Origin": origin,
                           "Cookie": "; ".join(f"{name}={entry.value}" for name, entry in cookies.items())}
                payload = json.dumps(body) if body is not None else None
                connection.request("POST" if payload else "GET", "/api/" + route, payload, headers)
                record["tls"] = connection.sock.version()
                response = connection.getresponse()
                data = json.loads(response.read())
                record["calls"].append({"route": route, "http": response.status,
                                        "outcome": data.get("outcome"), "reason": data.get("reason")})
                assert response.status == expected
                assert "no-store" in response.getheader("Cache-Control")
                for name, value in response.getheaders():
                    if name.lower() == "set-cookie":
                        cookies.load(value)
                        if "Max-Age=0" not in value:
                            assert "Secure" in value and "HttpOnly" in value
                return data
            finally:
                connection.close()

        def enter(role):
            code = command("pilot.manage", "login", role)
            body = {"role": role, "token": code}
            assert api("login", body)["role"] == role
            assert api("login", body, 401)["reason"] == "unauthorized"

        def claim(marker):
            return {"id": ID, "marker": marker, "key": secrets.token_hex(16)}

        start = time.monotonic()
        sess = api("session")
        assert sess["demo"] is False and sess["role"] is None
        assert api("login", {"role": "manager"}, 401)["reason"] == "unauthorized"
        assert api("claim", claim(sess["marker"]))["reason"] == "paused"
        enter("manager")
        assert api("config", {"key": secrets.token_hex(16), "action": "resume"})["campaign"]["status"] == "active"
        api("logout", {})
        api("dashboard", expected=401)
        assert "budget_cents" not in api("field/" + ID)["campaign"]
        assert api("resolve", {"id": ID})["campaign"]["status"] == "active"
        cookies.clear()
        marker = api("session")["marker"]
        assert marker != sess["marker"]
        assert api("claim", claim(sess["marker"]), 409)["reason"] == "session_changed"
        coupon = api("claim", claim(marker))["coupon"]
        enter("merchant")
        order = {"key": secrets.token_hex(16), "code": coupon["code"], "location": "Market", "coffee": True}
        receipt = api("redeem", order)
        assert receipt["coupon"]["status"] == "redeemed" and api("redeem", order) == receipt
        api("logout", {})
        enter("manager")
        campaign = api("export.json")["campaign"]
        assert campaign["redeemed"] == 1 and campaign["reserved"] == 0 and campaign["settled_cents"] == 350
        record.update(elapsed_s=round(time.monotonic() - start, 3), redeemed=1, settled_cents=350)
    finally:
        server.terminate()
        server.wait(timeout=15)


def main():
    if not __debug__:
        raise SystemExit("Run without Python optimization")
    record = {
        "class": "Software only, temporary deploy-mode SQLite, two Gunicorn workers, generated local CA",
        "limitations": "IPv4 loopback and Python HTTPS client. No proxy, mobile browser, field audio or real sales.",
        "command": ".venv/bin/python -m pilot.verification.https_smoke",
        "timestamp": datetime.now(UTC).isoformat(), "python": platform.python_version(), "ssl": ssl.OPENSSL_VERSION,
        "commit": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
        "sha256": {"pilot/" + p: hashlib.sha256((ROOT / "pilot" / p).read_bytes()).hexdigest() for p in INPUTS},
        "calls": [], "passed": False,
    }
    try:
        with tempfile.TemporaryDirectory() as directory, socket.socket() as listener:
            run(Path(directory), listener, record)
        record["passed"] = True
    finally:
        path = ROOT / "pilot/results/https.json"
        path.write_text(json.dumps(record, indent=2) + "\n")
        print("Passed" if record["passed"] else "Failed", path)


if __name__ == "__main__":
    main()
