#!/usr/bin/env bash
# PMO/PMIS: wait for the API to report a healthy installation, or fail. Used by install-ubuntu.sh and update.sh after the API restarts.
#   bash pmis/tools/install/health-gate.sh <api-port> [seconds]
# Reads GET /api/v1/health from the API on 127.0.0.1 and requires: database ok, migrations ok, storage ok, pdf ok, status not down.
# The PDF engine is required because the installer installs it; it is not required only when the operator turned it
# off on purpose (SHAM_PDF_ENGINE=off, or PDF_ENGINE=off in /etc/sham/sham.env). Mail, jobs and integrity are printed,
# not required (mail is optional, the rest report their own alerts).
set -euo pipefail
PORT=${1:?usage: health-gate.sh <api-port> [seconds]}
WAIT=${2:-90}
if [[ -n ${WORKER_UNIT:-} ]]; then
  systemctl is-active -q "$WORKER_UNIT" || { echo "Health: worker unit $WORKER_UNIT is not active" >&2; exit 1; }
fi
body=''
for _ in $(seq 1 "$WAIT"); do
  body=$(curl -s --max-time 5 "http://127.0.0.1:$PORT/api/v1/health" || true)
  [[ -n $body ]] && break
  sleep 1
done
[[ -n $body ]] || { echo "Health: no answer from the API on 127.0.0.1:$PORT" >&2; exit 1; }
PDF_REQUIRED=1
if [[ ${SHAM_PDF_ENGINE-} == off ]] || { [[ -r /etc/sham/sham.env ]] && grep -q '^PDF_ENGINE=off' /etc/sham/sham.env; }; then PDF_REQUIRED=0; fi
python3 - "$body" "$PDF_REQUIRED" <<'PY'
import json, sys
try:
    h = json.loads(sys.argv[1])
    c = h["checks"]
except Exception:
    print("Health: the answer is not the expected JSON", file=sys.stderr); sys.exit(1)
print("Health: status=%s %s" % (h.get("status"), " ".join("%s=%s" % (k, c[k]) for k in sorted(c))))
need = {"database": "ok", "migrations": "ok", "storage": "ok"}
if len(sys.argv) > 2 and sys.argv[2] == "1":
    need["pdf"] = "ok"
bad = [k for k, v in need.items() if c.get(k) != v]
if h.get("status") == "down" or bad:
    print("Health: required check(s) not ok: %s" % ", ".join(bad or ["status"]), file=sys.stderr); sys.exit(1)
PY
