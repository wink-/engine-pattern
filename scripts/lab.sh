#!/usr/bin/env bash
# Serve the local offline engine-pattern fixture on 127.0.0.1 with strict CSP.
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${PORT:-8765}"
HOST="${HOST:-127.0.0.1}"

exec python3 - "$HOST" "$PORT" <<'PY'
import http.server
import sys

host, port = sys.argv[1], int(sys.argv[2])
CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:"

class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
    }

    def do_GET(self):
        if self.path in ("/", ""):
            self.send_response(302)
            self.send_header("Location", "/src/ui/index.html")
            self.end_headers()
            return
        super().do_GET()

    def end_headers(self):
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

server = http.server.ThreadingHTTPServer((host, port), Handler)
print(f"Serving engine-pattern at http://{host}:{port}/src/ui/index.html", flush=True)
print(f"  DOM cost floor: http://{host}:{port}/src/control/dom_only.html", flush=True)
print(f"  M0 preflight:   http://{host}:{port}/src/preflight/index.html", flush=True)
try:
    server.serve_forever()
except KeyboardInterrupt:
    pass
finally:
    server.server_close()
PY
