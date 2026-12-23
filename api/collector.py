"""Vercel Python entry point for the collector service (scheduled by vercel.json cron)."""
import json
import os
import sys
from http.server import BaseHTTPRequestHandler

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from collector.collect import run  # noqa: E402


class handler(BaseHTTPRequestHandler):
    def _reply(self, code, payload):
        body = json.dumps(payload).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        secret = os.environ.get("CRON_SECRET", "")
        if secret and ("secret=" + secret) not in (self.path or ""):
            self._reply(401, {"error": "unauthorized"})
            return
        try:
            self._reply(200, run())
        except Exception as exc:  # surface the failure instead of a blank 500
            self._reply(500, {"error": str(exc)[:500]})
