#!/usr/bin/env bash
# Serve the local offline engine-pattern fixture (M0 preflight surface) on 127.0.0.1.
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${PORT:-8765}"
HOST="${HOST:-127.0.0.1}"
SERVE_DIR="${SERVE_DIR:-src/preflight}"

exec python3 - "$HOST" "$PORT" "$SERVE_DIR" <<'PY'
import http.server
import sys

host, port, directory = sys.argv[1], int(sys.argv[2]), sys.argv[3]
CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:"

class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=directory, **kwargs)

    def end_headers(self):
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

server = http.server.ThreadingHTTPServer((host, port), Handler)
print(f"Serving {directory} at http://{host}:{port}/", flush=True)
try:
    server.serve_forever()
except KeyboardInterrupt:
    pass
finally:
    server.server_close()
PY
