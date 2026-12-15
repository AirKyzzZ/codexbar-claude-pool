import json
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from bridge import AccountReader, make_server

ROW = {
    "number": 2,
    "email": "someone@example.com",
    "organizationName": "Secret Org",
    "organizationUuid": "uuid",
    "alias": "work",
    "usageStatus": "ok",
    "usage": {"sevenDay": {"pct": 12.0, "resetsAt": "2026-12-18T05:00:00+00:00", "clock": "Dec 18"}},
    "plan": {"label": "Max 5x", "tier": "x"},
}


class BridgeTest(unittest.TestCase):
    def serve(self, script):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.calls = Path(folder.name) / "calls"
        fake = Path(folder.name) / "cswap"
        fake.write_text(f"#!/bin/sh\necho x >> '{self.calls}'\n{script}\n")
        fake.chmod(0o755)
        server = make_server(0, AccountReader(str(fake)))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.url = f"http://127.0.0.1:{server.server_address[1]}"

    def serve_rows(self, *rows):
        self.serve(f"cat <<'JSON'\n{json.dumps({'schemaVersion': 1, 'accounts': rows})}\nJSON")

    def get(self, path, **headers):
        try:
            with urllib.request.urlopen(urllib.request.Request(self.url + path, headers=headers)) as response:
                return response.status, response.read().decode()
        except urllib.error.HTTPError as error:
            with error:
                return error.code, error.read().decode()

    def test_serves_usage_without_identity(self):
        self.serve_rows(ROW)
        status, body = self.get("/accounts")
        self.assertEqual(status, 200)
        self.assertEqual(
            json.loads(body)["accounts"],
            [
                {
                    "number": 2,
                    "label": "work",
                    "plan": "Max 5x",
                    "usageStatus": "ok",
                    "disabled": False,
                    "sevenDay": {"pct": 12.0, "resetsAt": "2026-12-18T05:00:00+00:00"},
                }
            ],
        )
        self.assertNotIn("someone", body)
        self.assertNotIn("Secret", body)

    def test_account_without_alias_usage_or_plan(self):
        self.serve_rows({"number": 1, "email": "someone@example.com", "usageStatus": "unavailable", "usage": None})
        account = json.loads(self.get("/accounts")[1])["accounts"][0]
        self.assertEqual((account["label"], account["plan"], account["sevenDay"]), ("Account 1", None, None))

    def test_caches_cswap(self):
        self.serve_rows(ROW)
        self.get("/accounts")
        self.get("/accounts")
        self.assertEqual(self.calls.read_text().count("x"), 1)

    def test_refuses_other_hosts_and_paths(self):
        self.serve_rows(ROW)
        self.assertEqual(self.get("/accounts", Host="evil.example")[0], 403)
        self.assertEqual(self.get("/")[0], 404)

    def test_reports_a_cswap_failure(self):
        self.serve("echo broken >&2; exit 1")
        self.assertEqual(self.get("/accounts")[0], 502)


if __name__ == "__main__":
    unittest.main()
