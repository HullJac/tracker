import json
import tempfile
import threading
import unittest
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import server


class ServerApiTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.original_db_path = server.DB_PATH
        server.DB_PATH = Path(self.temp_dir.name) / "daybook.sqlite3"
        server.initialize_database()
        handler = partial(server.DaybookHandler, directory=str(server.ROOT))
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.httpd.server_port}"

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=2)
        server.DB_PATH = self.original_db_path
        self.temp_dir.cleanup()

    def request_json(self, path, method="GET", payload=None):
        body = None if payload is None else json.dumps(payload).encode()
        request = Request(
            f"{self.base_url}{path}",
            data=body,
            method=method,
            headers={"Content-Type": "application/json"} if body is not None else {},
        )
        with urlopen(request, timeout=2) as response:
            return response.status, response.headers, json.loads(response.read())

    def test_initial_state_persists_after_server_restart(self):
        status, headers, state = self.request_json("/api/state")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertFalse(state["initialized"])

        initial_data = dict(server.DEFAULT_DATA)
        initial_data["events"] = [{"id": "event-1", "title": "NAS persisted", "updatedAt": "2026-12-31T12:00:00Z"}]
        initial_data["recurringEvents"] = [{"id": "recurring-1", "title": "Weekly plan", "date": "2026-12-31", "frequency": "weekly", "updatedAt": "2026-12-31T12:00:00Z"}]
        initialized = self.request_json("/api/state", "POST", {"data": initial_data, "settings": server.DEFAULT_SETTINGS})[2]
        self.assertTrue(initialized["initialized"])
        self.assertEqual(initialized["data"]["events"][0]["title"], "NAS persisted")
        self.assertEqual(initialized["data"]["recurringEvents"][0]["title"], "Weekly plan")

        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=2)
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), partial(server.DaybookHandler, directory=str(server.ROOT)))
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.httpd.server_port}"
        reloaded = self.request_json("/api/state")[2]
        self.assertEqual(reloaded["data"]["events"][0]["title"], "NAS persisted")
        self.assertEqual(reloaded["data"]["recurringEvents"][0]["title"], "Weekly plan")

    def test_updates_merge_records_and_keep_newer_edits(self):
        self.request_json("/api/state", "POST", {"data": server.DEFAULT_DATA, "settings": server.DEFAULT_SETTINGS})
        first_data = dict(server.DEFAULT_DATA)
        first_data["expenses"] = [{"id": "expense-1", "title": "Original", "updatedAt": "2026-12-31T10:00:00Z"}]
        self.request_json("/api/state", "PUT", {"data": first_data, "settings": server.DEFAULT_SETTINGS})

        second_data = dict(server.DEFAULT_DATA)
        second_data["expenses"] = [
            {"id": "expense-1", "title": "Updated", "updatedAt": "2026-12-31T11:00:00Z"},
            {"id": "expense-2", "title": "Separate device", "updatedAt": "2026-12-31T10:30:00Z"},
        ]
        state = self.request_json("/api/state", "PUT", {"data": second_data, "settings": server.DEFAULT_SETTINGS})[2]
        expenses = {item["id"]: item["title"] for item in state["data"]["expenses"]}
        self.assertEqual(expenses, {"expense-1": "Updated", "expense-2": "Separate device"})

        stale_data = dict(server.DEFAULT_DATA)
        stale_data["expenses"] = [{"id": "expense-1", "title": "Stale", "updatedAt": "2026-12-31T09:00:00Z"}]
        state = self.request_json("/api/state", "PUT", {"data": stale_data, "settings": server.DEFAULT_SETTINGS})[2]
        expenses = {item["id"]: item["title"] for item in state["data"]["expenses"]}
        self.assertEqual(expenses["expense-1"], "Updated")

    def test_rejects_invalid_state_without_changing_database(self):
        self.request_json("/api/state", "POST", {"data": server.DEFAULT_DATA, "settings": server.DEFAULT_SETTINGS})
        with self.assertRaises(HTTPError) as error:
            self.request_json("/api/state", "PUT", {"data": {"expenses": "not-a-list"}, "settings": {}})
        self.assertEqual(error.exception.code, 400)
        error.exception.close()
        state = self.request_json("/api/state")[2]
        self.assertEqual(state["data"]["expenses"], [])

    def test_health_and_static_assets_are_available(self):
        status, _, health = self.request_json("/api/health")
        self.assertEqual(status, 200)
        self.assertTrue(health["ok"])
        with urlopen(f"{self.base_url}/index.html", timeout=2) as response:
            self.assertEqual(response.status, 200)
            self.assertIn(b"modules/calendar.js", response.read())


if __name__ == "__main__":
    unittest.main()
