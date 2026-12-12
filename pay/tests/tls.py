"""Verify trusted HTTPS startup on loopback without installing a root or sending a transaction."""
import hashlib
import json
from pathlib import Path
import re
import ssl
import subprocess
from tempfile import TemporaryDirectory
from urllib.request import HTTPSHandler, ProxyHandler, build_opener
from datetime import datetime, timezone
import os

from pilot.dev_https import generate

ROOT = Path(__file__).resolve().parents[2]
report = {
    "utc": datetime.now(timezone.utc).isoformat(),
    "command": ".venv/bin/python -m pay.tests.tls",
    "scope": "Temporary CA on IPv4 loopback only. No Android trust store, microphone or chain activity.",
    "files": {k:hashlib.sha256((ROOT / k).read_bytes()).hexdigest()
              for k in ("pilot/dev_https.py", "pay/server.mjs", "pay/tests/tls.py")},
    "checks": [],
}
with TemporaryDirectory() as temp:
    directory = Path(temp)/"tls"
    from contextlib import redirect_stdout
    from io import StringIO
    with redirect_stdout(StringIO()):
        generate("127.0.0.1", directory)
    env = dict(os.environ, HOST="127.0.0.1", PORT="0", TLS_CERT=str(directory/"server.crt"),
               TLS_KEY=str(directory/"server.key"))
    child = subprocess.Popen(["node","pay/server.mjs"], stdout=subprocess.PIPE, cwd=ROOT,
                             text=True, env=env)
    try:
        url = re.search(r"https://127\.0\.0\.1:\d+",child.stdout.readline())[0]
        context = ssl.create_default_context(cafile=str(directory/"test-ca.crt"))
        client = build_opener(ProxyHandler({}),HTTPSHandler(context=context))
        for path in ("/pay", "/pay/main.js", "/pay/listen-worker.js", "/pay/input-worklet.js", "/pay/cache.js"):
            with client.open(url+path,timeout=10) as response:
                assert response.status == 200
                assert "microphone=(self)" in response.headers['Permissions-Policy']
                data = response.read()
                if path == "/pay":
                    assert b'data-lab=""' in data
                report["checks"].append({"path":path,"http":response.status,"bytes":len(data)})
        report["trusted"] = True
    finally:
        child.terminate()
        child.wait(timeout=8)

print(json.dumps(report, indent=2))
