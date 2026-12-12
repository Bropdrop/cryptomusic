"""Isolated HTTP integration harness. Never attaches to an existing database or server."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
import hashlib
import http.client
from http.cookies import SimpleCookie
import importlib.metadata
import json
import os
from pathlib import Path
import platform
import re
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[2]
PID = "53B10C0FFEE1"
WORKERS = 4
NETWORK_LIMIT = 1000


def key():
    return uuid.uuid4().hex


def iso(at):
    return at.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class Client:
    """One browser session or one operator bearer client, with timing observations."""
    def __init__(self, service, role=None):
        self.service = service
        self.headers = {"Content-Type": "application/json"}
        if role:
            self.headers["Authorization"] = "Bearer " + service.tokens[role]
        self.metrics = []

    def request(self, route, body=None, status=200, *, at=None):
        headers = self.headers.copy()
        if at:
            headers["X-Now"] = iso(at)
        conn = http.client.HTTPConnection("127.0.0.1", self.service.port, timeout=10)
        try:
            payload = json.dumps(body) if body is not None else None
            start = time.perf_counter()
            conn.request("POST" if payload is not None else "GET", "/api/" + route, payload, headers)
            res = conn.getresponse()
            raw = res.read()
            elapsed = (time.perf_counter() - start) * 1000
            cookie = SimpleCookie(res.getheader("Set-Cookie", ""))
            if cookie:
                self.headers["Cookie"] = "; ".join(f"{k}={v.value}" for k, v in cookie.items())
            timing = re.search(r"app;dur=([0-9.]+)", res.getheader("Server-Timing", ""))
            result = raw.decode() if route.endswith(".csv") else json.loads(raw)
            self.metrics.append({
                "operation": route, "http": res.status, "roundtrip_ms": round(elapsed, 3),
                "service_ms": float(timing[1]) if timing else None, "worker": res.getheader("X-Worker"),
                "outcome": result.get("outcome") if isinstance(result, dict) else None,
            })
            if status is not None and res.status != status:
                raise AssertionError(f"{route}: expected HTTP {status}, got {res.status}, "
                                     f"reason={result.get('reason') if isinstance(result, dict) else '-'}")
            return result
        finally:
            conn.close()

    def claim(self, request_key=None, **kwargs):
        return self.request("claim", {"id": PID, "key": request_key or key()}, **kwargs)

    def redeem(self, code, request_key=None, **kwargs):
        return self.request("redeem", {"code": code, "key": request_key or key(),
                                      "coffee": True, "location": "Harbour"}, **kwargs)


class Service:
    """Runs the production WSGI app via a temporary four-process Gunicorn master."""

    def __init__(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="cm-tests-")
        self.home = Path(self.tmp.name)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(("CM_", "GUNICORN_"))}
        self.env.update(CM_MODE="test", CM_HOME=str(self.home), CM_NETWORK_LIMIT=str(NETWORK_LIMIT))
        self.proc = None
        self.port = 0

    def start(self):
        if not self.port:
            subprocess.run([sys.executable, "-m", "pilot.manage", "init"], cwd=ROOT,
                           env=self.env, stdout=subprocess.DEVNULL, check=True)
        self.tokens = json.loads((self.home / "config.json").read_text())["tokens"]
        with socket.socket() as listener:
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            listener.bind(("127.0.0.1", self.port))
            self.port = listener.getsockname()[1]
            listener.listen(256)
            self.origin = f"http://127.0.0.1:{self.port}"
            self.proc = subprocess.Popen(
                [sys.executable, "-m", "gunicorn", "--workers", str(WORKERS), "--bind",
                 f"fd://{listener.fileno()}", "--log-level", "error", "pilot.app:app"],
                cwd=ROOT, env=self.env, pass_fds=(listener.fileno(),))
        # An accepting socket only demonstrates one worker is ready. Ensure small
        # bursts cannot complete during Gunicorn's worker startup staggering.
        observed = set()
        with ThreadPoolExecutor(max_workers=WORKERS) as pool:
            for _ in range(100):
                if self.proc.poll() is not None:
                    raise RuntimeError("test server failed to boot")
                try:
                    for client in pool.map(lambda _: self.visitor(), range(WORKERS)):
                        observed.add(client.metrics[-1]["worker"])
                except OSError:
                    pass
                if len(observed) == WORKERS and None not in observed:
                    return self
                time.sleep(0.05)
        raise RuntimeError("Not all workers answered during warmup")

    def visitor(self):
        client = Client(self)
        client.request("session")
        return client

    def stop(self):
        if self.proc:
            self.proc.terminate()
            self.proc.wait(timeout=15)
            self.proc = None

    def close(self):
        self.stop()
        self.tmp.cleanup()


def metadata(command):
    def git(*args):
        try:
            return subprocess.check_output(["git", *args], cwd=ROOT, text=True,
                                           stderr=subprocess.DEVNULL).strip()
        except (OSError, subprocess.CalledProcessError):
            return None

    def cgroup(filename):
        path = Path("/sys/fs/cgroup", filename)
        return path.read_text().strip() if path.exists() else None

    def read_cpu():
        path = Path("/proc/cpuinfo")
        if path.exists():
            for line in path.read_text().splitlines():
                if line.startswith("model name"):
                    return line.split(":", 1)[1].strip()
        return platform.processor()

    folders = ("", "examples", "tests", "migrations")
    sources = [p for folder in folders for p in (ROOT / "pilot" / folder).iterdir()
               if p.is_file() and p.suffix in (".py", ".sql", ".lock")]
    return {
        "evidence_class": "local software tests on fictional data", "timestamp": iso(datetime.now(UTC)),
        "command": command, "commit": git("rev-parse", "HEAD"),
        "sha256": {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
                   for p in sorted(sources)},
        "config": {"CM_MODE": "test", "CM_NETWORK_LIMIT": NETWORK_LIMIT, "gunicorn_workers": WORKERS,
                   "db": "isolated local SQLite", "client": "Python http.client over loopback HTTP"},
        "host": {
            "kernel": platform.release(), "machine": platform.machine(),
            "cpu": read_cpu(),
            "visible_cores": len(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else os.cpu_count(),
            "cpu.max": cgroup("cpu.max"), "memory.max": cgroup("memory.max"),
            "python": platform.python_version(),
            "sqlite": sqlite3.sqlite_version, **{name: importlib.metadata.version(name)
                                                 for name in ("flask", "gunicorn")},
        },
    }


def save(filename, data):
    (ROOT / "pilot/results" / filename).write_text(json.dumps(data, indent=2) + "\n")
