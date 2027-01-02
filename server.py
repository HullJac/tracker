import json
import os
import sqlite3
from contextlib import contextmanager
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit


ROOT = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("DAYBOOK_DB_PATH", ROOT / "data" / "daybook.sqlite3"))
PORT = int(os.environ.get("PORT", "8000"))
MAX_BODY_BYTES = 5 * 1024 * 1024
COLLECTIONS = (
    "expenses",
    "incomes",
    "recurringExpenses",
    "routines",
    "routineLogs",
    "events",
    "recurringEvents",
    "reminders",
    "goals",
)
DEFAULT_DATA = {
    **{name: [] for name in COLLECTIONS},
    "balance": {"scores": {}, "hours": {}, "sleep": 7.5, "work": 40, "fixed": 35, "updatedAt": ""},
    "preferences": None,
}
DEFAULT_SETTINGS = {"supabaseUrl": "", "supabaseKey": "", "currency": "USD"}
STATIC_FILES = {
    "index.html",
    "styles.css",
    "app.js",
    "sw.js",
    "manifest.webmanifest",
    "icon.svg",
    "modules/components.js",
    "modules/dates.js",
    "modules/store.js",
    "modules/balance.js",
    "modules/goals.js",
    "modules/calendar.js",
    "modules/server-store.js",
}


@contextmanager
def database_connection():
    connection = sqlite3.connect(DB_PATH, timeout=15)
    try:
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA synchronous=FULL")
        yield connection
    finally:
        connection.close()


def initialize_database():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with database_connection() as connection:
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA synchronous=FULL")
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS app_state (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                data TEXT NOT NULL,
                settings TEXT NOT NULL,
                revision INTEGER NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        connection.commit()


def drop_container_privileges():
    if os.environ.get("DAYBOOK_DROP_PRIVILEGES") != "1":
        return
    if os.geteuid() != 0:
        raise RuntimeError("Container privilege dropping requires the initial process to run as root.")

    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    nobody_uid = 65534
    nobody_gid = 65534
    os.chown(DB_PATH.parent, nobody_uid, nobody_gid)
    for path in (DB_PATH, Path(f"{DB_PATH}-wal"), Path(f"{DB_PATH}-shm")):
        if path.exists():
            os.chown(path, nobody_uid, nobody_gid)
    os.setgid(nobody_gid)
    os.setuid(nobody_uid)


def decode_state(row):
    if row is None:
        return {
            "initialized": False,
            "data": DEFAULT_DATA,
            "settings": DEFAULT_SETTINGS,
            "revision": 0,
        }
    return {
        "initialized": True,
        "data": json.loads(row["data"]),
        "settings": json.loads(row["settings"]),
        "revision": row["revision"],
        "updatedAt": row["updated_at"],
    }


def latest_by_timestamp(current, incoming):
    current_time = current.get("updatedAt") or "" if isinstance(current, dict) else ""
    incoming_time = incoming.get("updatedAt") or "" if isinstance(incoming, dict) else ""
    return incoming if incoming_time > current_time else current


def merge_collection(current, incoming):
    records = {}
    unkeyed = []
    for item in [*current, *incoming]:
        if not isinstance(item, dict) or not item.get("id"):
            unkeyed.append(item)
            continue
        previous = records.get(str(item["id"]))
        if previous is None or (item.get("updatedAt") or "") > (previous.get("updatedAt") or ""):
            records[str(item["id"])] = item
    return [*records.values(), *unkeyed]


def merge_data(current, incoming):
    result = {}
    for key, default in DEFAULT_DATA.items():
        old_value = current.get(key, default)
        new_value = incoming.get(key, default)
        if key in ("balance", "preferences"):
            result[key] = latest_by_timestamp(old_value, new_value) if new_value is not None else old_value
        elif isinstance(default, list):
            old_items = old_value if isinstance(old_value, list) else []
            new_items = new_value if isinstance(new_value, list) else []
            result[key] = merge_collection(old_items, new_items)
        else:
            result[key] = new_value
    return result


def merge_settings(current, incoming):
    current_time = current.get("updatedAt") or ""
    incoming_time = incoming.get("updatedAt") or ""
    return incoming if incoming_time > current_time else current


def validate_state(payload):
    if not isinstance(payload, dict):
        raise ValueError("Expected a JSON object.")
    data = payload.get("data")
    settings = payload.get("settings")
    if not isinstance(data, dict) or not isinstance(settings, dict):
        raise ValueError("State must include data and settings objects.")
    for collection in COLLECTIONS:
        if collection in data and not isinstance(data[collection], list):
            raise ValueError(f"{collection} must be a list.")
    for key in ("balance", "preferences"):
        value = data.get(key)
        if value is not None and not isinstance(value, dict):
            raise ValueError(f"{key} must be an object or null.")
    return data, settings


def read_state(connection):
    row = connection.execute("SELECT * FROM app_state WHERE id = 1").fetchone()
    return decode_state(row)


def store_initial_state(data, settings):
    with database_connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        state = read_state(connection)
        if not state["initialized"]:
            connection.execute(
                "INSERT INTO app_state (id, data, settings, revision, updated_at) VALUES (1, ?, ?, 1, datetime('now'))",
                (json.dumps({**DEFAULT_DATA, **data}), json.dumps({**DEFAULT_SETTINGS, **settings})),
            )
            state = read_state(connection)
        connection.commit()
        return state


def store_state(data, settings):
    with database_connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        current = read_state(connection)
        merged_data = merge_data(current["data"], data)
        merged_settings = merge_settings(current["settings"], settings)
        revision = current["revision"] + 1
        connection.execute(
            """
            INSERT INTO app_state (id, data, settings, revision, updated_at)
            VALUES (1, ?, ?, ?, datetime('now'))
            ON CONFLICT(id) DO UPDATE SET
                data = excluded.data,
                settings = excluded.settings,
                revision = excluded.revision,
                updated_at = excluded.updated_at
            """,
            (json.dumps(merged_data), json.dumps(merged_settings), revision),
        )
        state = read_state(connection)
        connection.commit()
        return state


class DaybookHandler(SimpleHTTPRequestHandler):
    def send_json(self, status, payload):
        body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError as error:
            raise ValueError("Invalid content length.") from error
        if length <= 0 or length > MAX_BODY_BYTES:
            raise ValueError("Request body must be between 1 byte and 5 MB.")
        try:
            payload = json.loads(self.rfile.read(length))
        except (json.JSONDecodeError, UnicodeDecodeError) as error:
            raise ValueError("Request body must be valid JSON.") from error
        return validate_state(payload)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/state":
            try:
                with database_connection() as connection:
                    self.send_json(200, read_state(connection))
            except sqlite3.Error:
                self.send_json(500, {"error": "Could not read the Daybook database."})
            return
        if path == "/api/health":
            try:
                with database_connection() as connection:
                    connection.execute("SELECT 1").fetchone()
                self.send_json(200, {"ok": True})
            except sqlite3.Error:
                self.send_json(500, {"ok": False, "error": "Database unavailable."})
            return
        super().do_GET()

    def do_POST(self):
        if urlsplit(self.path).path != "/api/state":
            self.send_json(404, {"error": "Not found."})
            return
        try:
            data, settings = self.read_json()
            self.send_json(200, store_initial_state(data, settings))
        except ValueError as error:
            self.send_json(400, {"error": str(error)})
        except sqlite3.Error:
            self.send_json(500, {"error": "Could not initialize the Daybook database."})

    def do_PUT(self):
        if urlsplit(self.path).path != "/api/state":
            self.send_json(404, {"error": "Not found."})
            return
        try:
            data, settings = self.read_json()
            self.send_json(200, store_state(data, settings))
        except ValueError as error:
            self.send_json(400, {"error": str(error)})
        except sqlite3.Error:
            self.send_json(500, {"error": "Could not save to the Daybook database."})

    def translate_path(self, path):
        relative = unquote(urlsplit(path).path).lstrip("/")
        candidate = Path(relative)
        if candidate.is_absolute() or ".." in candidate.parts:
            return str(ROOT / "__not_found__")
        if not relative:
            relative = "index.html"
        allowed = relative in STATIC_FILES
        return str(ROOT / candidate) if allowed else str(ROOT / "__not_found__")


class DaybookHTTPServer(ThreadingHTTPServer):
    daemon_threads = True


if __name__ == "__main__":
    drop_container_privileges()
    initialize_database()
    server = DaybookHTTPServer(("0.0.0.0", PORT), DaybookHandler)
    print(f"Daybook listening on port {PORT}", flush=True)
    server.serve_forever()
