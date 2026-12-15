"""Serve the weekly usage of every claude-swap account on localhost, for the CodexBar plugin."""

import argparse
import json
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

DEFAULT_PORT = 47615
CACHE_SECONDS = 30
CSWAP_TIMEOUT_SECONDS = 12


def public_account(row):
    window = (row.get("usage") or {}).get("sevenDay")
    return {
        "number": row["number"],
        "label": row.get("alias") or f"Account {row['number']}",
        "plan": (row.get("plan") or {}).get("label"),
        "usageStatus": row.get("usageStatus"),
        "disabled": bool(row.get("disabled")),
        "sevenDay": window and {"pct": window.get("pct"), "resetsAt": window.get("resetsAt")},
    }


class AccountReader:
    def __init__(self, cswap):
        self.cswap = cswap
        self.lock = threading.Lock()
        self.accounts = None
        self.read_at = 0.0

    def read(self):
        with self.lock:
            if self.accounts is None or time.monotonic() - self.read_at > CACHE_SECONDS:
                self.accounts = self._fetch()
                self.read_at = time.monotonic()
            return self.accounts

    def _fetch(self):
        result = subprocess.run(
            [self.cswap, "list", "--json"],
            capture_output=True,
            text=True,
            timeout=CSWAP_TIMEOUT_SECONDS,
        )
        if result.returncode != 0:
            raise RuntimeError(f"cswap exited with {result.returncode}: {(result.stdout or result.stderr).strip()}")
        return [public_account(row) for row in json.loads(result.stdout)["accounts"]]


def make_server(port, reader):
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            port = self.server.server_address[1]
            if self.headers.get("Host") not in (f"127.0.0.1:{port}", f"localhost:{port}"):
                return self.reply(403, {"error": "local requests only"})
            if self.path != "/accounts":
                return self.reply(404, {"error": "not found"})
            try:
                accounts = reader.read()
            except (OSError, RuntimeError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
                print(f"could not read cswap: {error}", file=sys.stderr, flush=True)
                return self.reply(502, {"error": "could not read cswap, see the bridge log"})
            self.reply(200, {"accounts": accounts})

        def reply(self, status, payload):
            body = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cswap", default="cswap", help="path to the cswap executable")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    args = parser.parse_args()
    make_server(args.port, AccountReader(args.cswap)).serve_forever()


if __name__ == "__main__":
    main()
