"""Run from the checkout root with python3 -m unittest adoption.tests.test_serve."""

from contextlib import contextmanager, redirect_stderr
from http.client import HTTPConnection, HTTPSConnection
import io
from pathlib import Path
import shutil
import ssl
import subprocess
import tempfile
from threading import Thread
import unittest

from adoption.serve import DEFAULT_FILE, create_server, local_address


class TrialServerTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.file = self.directory / "test.html"
        self.page = b"trial fixture\n"
        self.file.write_bytes(self.page)

    @contextmanager
    def serve(self, **options):
        with create_server(port=0, file=self.file, **options) as server:
            thread = Thread(target=server.serve_forever, args=(0.02,), daemon=True)
            thread.start()
            try:
                yield server.server_port
            finally:
                server.shutdown()
                thread.join()

    def request(self, port, method, path, context=None):
        if context:
            connection = HTTPSConnection("127.0.0.1", port, context=context, timeout=5)
        else:
            connection = HTTPConnection("127.0.0.1", port, timeout=5)
        try:
            connection.request(method, path)
            response = connection.getresponse()
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            self.assertEqual(response.getheader("X-Content-Type-Options"), "nosniff")
            self.assertIn("microphone=(self)", response.getheader("Permissions-Policy"))
            self.assertIsNone(response.getheader("Content-Security-Policy"))
            return response, response.read()
        finally:
            connection.close()

    def test_routes_and_no_logging(self):
        self.assertEqual(DEFAULT_FILE.name, "Cryptomusic-Try.html")
        self.assertEqual(DEFAULT_FILE.parent.name, "dist")
        log = io.StringIO()
        with redirect_stderr(log), self.serve() as port:
            for path in ("/", "/index.html", "/?sample=private-value"):
                for method in ("GET", "HEAD"):
                    response, body = self.request(port, method, path)
                    self.assertEqual(response.status, 200)
                    self.assertEqual(response.getheader("Content-Length"), str(len(self.page)))
                    self.assertEqual(response.getheader("Content-Type"), "text/html; charset=utf-8")
                    self.assertEqual(body, self.page if method == "GET" else b"")
            for path in ("/test.html", "/serve.py", "/dist/", "/private-value"):
                response, body = self.request(port, "GET", path)
                self.assertEqual((response.status, body), (404, b""))
            response, body = self.request(port, "POST", "/")
            self.assertEqual((response.status, body), (405, b""))
            self.assertEqual(response.getheader("Allow"), "GET, HEAD")
        self.assertEqual(log.getvalue(), "")

    def test_binding_policy(self):
        for host in ("0.0.0.0", "::", "localhost", "8.8.8.8", "169.254.1.1",
                     "192.0.2.1", "172.32.0.1", "172.15.0.1", "224.0.0.1"):
            with self.subTest(host=host), self.assertRaisesRegex(ValueError, "IPv4"):
                create_server(host, 0, self.file, "unused", "unused")
        for host in ("10.0.0.1", "172.16.0.1", "172.31.255.1", "192.168.1.1"):
            self.assertTrue(local_address(host))
            with self.subTest(host=host), self.assertRaisesRegex(ValueError, "--cert"):
                create_server(host, 0, self.file)
        for partial in ({"cert": "unused"}, {"key": "unused"}):
            with self.assertRaisesRegex(ValueError, "--cert"):
                create_server(port=0, file=self.file, **partial)

    @unittest.skipUnless(shutil.which("openssl"), "TLS fixture generation requires OpenSSL")
    def test_tls_with_fresh_ca(self):
        def openssl(*args):
            subprocess.run(["openssl", *args], check=True, cwd=self.directory,
                           capture_output=True, timeout=20)

        openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                "-subj", "/CN=Disposable test CA", "-keyout", "ca.key", "-out", "test-ca.crt",
                "-addext", "basicConstraints=critical,CA:TRUE")
        openssl("req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=127.0.0.1",
                "-keyout", "server.key", "-out", "server.csr")
        (self.directory / "extensions").write_text(
            "subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n")
        openssl("x509", "-req", "-days", "1", "-in", "server.csr", "-CA", "test-ca.crt",
                "-CAkey", "ca.key", "-CAcreateserial", "-extfile", "extensions", "-out", "server.crt")
        context = ssl.create_default_context(cafile=self.directory / "test-ca.crt")
        with self.serve(cert=self.directory / "server.crt", key=self.directory / "server.key") as port:
            response, body = self.request(port, "GET", "/", context)
            self.assertEqual((response.status, body), (200, self.page))
            response, body = self.request(port, "HEAD", "/index.html", context)
            self.assertEqual((response.status, body), (200, b""))


if __name__ == "__main__":
    unittest.main()
