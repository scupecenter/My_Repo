#!/usr/bin/env bash
# Tests smoke-test.sh against a small local server (python3 only): a good installation passes; a missing route, a broken asset and a 500 fail.
# Run: tools/install/test-smoke.sh
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
T=$(mktemp -d); trap 'kill ${SRV:-0} 2>/dev/null || true; rm -rf "$T"' EXIT
cat > "$T/srv.py" <<'PY'
import http.server, sys, os
MODE = os.environ.get("MODE", "good")
INDEX = b'<!doctype html><html><head><script type="module" src="/assets/app.js"></script><link rel="stylesheet" href="/assets/app.css"></head><body><div id="root"></div></body></html>'
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, body=b"", ctype="text/plain", extra=None):
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(body)))
        for k, v in (extra or {}).items(): self.send_header(k, v)
        self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        p = self.path.split("?")[0]
        sec = {"X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin"}
        if p == "/assets/app.js": return self.send(200 if MODE != "badasset" else 404, b"console.log(1)", "text/javascript")
        if p == "/assets/app.css": return self.send(200, b"body{}", "text/css")
        if p == "/api/v1/health": return self.send(200, b'{"status":"ok","checks":{}}', "application/json")
        if p.startswith("/api/v1/"):
            name = p.split("/")[-1]
            if MODE == "noroute" and name == "sites": return self.send(404)
            if MODE == "broken" and name == "users": return self.send(500)
            return self.send(401, b"{}", "application/json")
        return self.send(200, INDEX, "text/html", sec)
http.server.HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
PY
run() { MODE=$1 python3 "$T/srv.py" "$2" & SRV=$!; sleep 1; bash "$HERE/smoke-test.sh" "http://127.0.0.1:$2" >"$T/out" 2>&1; rc=$?; kill $SRV; wait $SRV 2>/dev/null || true; SRV=0; return $rc; }
ok() { echo "ok   $1"; }; bad() { echo "FAIL $1" >&2; cat "$T/out" >&2; exit 1; }
run good 18701 && ok "a good installation passes" || bad "good installation failed"
run noroute 18702 && bad "a missing route passed" || ok "a missing route (404) fails"
grep -q 'API /sites answered 404' "$T/out" && ok "the failure names the route" || bad "failure text"
run broken 18703 && bad "a 500 passed" || ok "a broken route (500) fails"
run badasset 18704 && bad "a missing asset passed" || ok "a missing asset fails"
echo "smoke: all checks passed"
