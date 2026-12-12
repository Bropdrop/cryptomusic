"""Serve one local Cryptomusic trial with Python 3.12. From the checkout root:

    python3 adoption/serve.py
    python3 adoption/serve.py --file /tmp/Cryptomusic-Try.html --port 3041

For a phone on a trusted LAN, use this computer's private IPv4 address and
a fresh certificate directory outside the checkout. The optional certificate
helper uses the pilot environment. The server uses only the standard library.

    ip=192.168.1.50
    certs="$(mktemp -d)/phone"
    .venv/bin/python -m pilot.dev_https "$ip" "$certs"
    python3 adoption/serve.py --host "$ip" --cert "$certs/server.crt" --key "$certs/server.key"

Trust only test-ca.crt on the authorized test phone. Open the printed HTTPS
URL, then stop the server with Ctrl+C and remove the temporary trust and keys.
"""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from ipaddress import IPv4Address, IPv4Network
from pathlib import Path
import ssl


DEFAULT_FILE = Path(__file__).resolve().parent / "dist" / "Cryptomusic-Try.html"
LAN = tuple(map(IPv4Network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))


def local_address(host):
    try:
        ip = IPv4Address(host)
    except ValueError:
        return False
    return ip.is_loopback or any(ip in network for network in LAN)


class TrialPage(BaseHTTPRequestHandler):
    def log_message(self, *args):
        # No access or error log. Requests may contain private addresses or text.
        pass

    def reply(self, status):
        self.send_response_only(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Permissions-Policy", "microphone=(self), camera=(), geolocation=()")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Length", str(len(self.server.page) if status == 200 else 0))
        if status == 200:
            self.send_header("Content-Type", "text/html; charset=utf-8")
        if status == 405:
            self.send_header("Allow", "GET, HEAD")
        self.end_headers()

    def send_error(self, code, message=None, explain=None):
        self.reply(405 if code == 501 else code)

    def do_GET(self):
        if self.path.partition("?")[0] not in ("/", "/index.html"):
            return self.reply(404)
        self.reply(200)
        if self.command == "GET":
            self.wfile.write(self.server.page)

    do_HEAD = do_GET


class TrialServer(ThreadingHTTPServer):
    def verify_request(self, request, client_address):
        return local_address(client_address[0])

    def handle_error(self, request, client_address):
        # The default implementation prints the client's address on disconnect.
        pass


def create_server(host="127.0.0.1", port=3040, file=DEFAULT_FILE, cert=None, key=None):
    if not local_address(host):
        raise ValueError("Use a loopback or private LAN IPv4 address.")
    if not 0 <= port <= 65535:
        raise ValueError("Use a port from 0 to 65535.")
    if bool(cert) != bool(key) or (not IPv4Address(host).is_loopback and not cert):
        raise ValueError("LAN access requires both --cert and --key.")
    context = None
    if cert:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert, key)
    # Read exactly one file at startup. No request value is ever a file path.
    page = Path(file).read_bytes()
    server = TrialServer((host, port), TrialPage)
    server.page = page
    if context:
        server.socket = context.wrap_socket(server.socket, server_side=True)
    return server


def main():
    parser = argparse.ArgumentParser(description="Serve a single local trial page.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=3040)
    parser.add_argument("--file", type=Path, default=DEFAULT_FILE)
    parser.add_argument("--cert", type=Path)
    parser.add_argument("--key", type=Path)
    args = parser.parse_args()
    try:
        server = create_server(**vars(args))
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    with server:
        print(f"{'https' if args.cert else 'http'}://{args.host}:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
