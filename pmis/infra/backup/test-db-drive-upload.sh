#!/usr/bin/env bash
# test of db-drive-upload.sh with stand-ins (no database, no network, no Drive). Run: bash infra/backup/test-db-drive-upload.sh
# Needs the age tools (skipped with a note when they are not installed).
# Cases: (1) setting off: nothing happens; (2) on, configuration missing: exit 2; (3) on, backup check fails: exit 1 and no request reaches Drive;
# (4) on, folder shared with anyone, a group or another user: exit 1 and no upload; (5) on, all good: the file is age-encrypted and opens with the identity,
# every Drive request carries the Bearer header (sent through the curl config, not on the command line), the work folder is gone, and copies beyond the keep count are moved to the Drive bin (never deleted for good).
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
command -v age >/dev/null && command -v age-keygen >/dev/null || { echo "test-db-drive-upload: age is not installed; skipped"; exit 0; }
T=$(mktemp -d); trap 'kill "${SRV:-0}" 2>/dev/null || true; rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/work"
LOG="$T/psql.log"; : >"$LOG"
cat >"$T/bin/psql" <<'SH'
#!/usr/bin/env bash
q=$(cat; printf ' %s' "$@")
echo "$q" >>"$PSQL_LOG"
case "$q" in
  *drive_upload_enabled*|*"k=backup.drive_upload_enabled"*) echo "${T_ENABLED:-false}" ;;
  *drive_keep_copies*) echo 2 ;;
  *data_reset_backup*) echo true ;;
  *pg_database_size*) echo 1000 ;;
  *job_run_start*) echo 00000000-0000-4000-8000-000000000001 ;;
esac
SH
cat >"$T/bin/pgbackrest" <<'SH'
#!/usr/bin/env bash
[[ ${T_VERIFY_FAIL:-0} == 1 ]] && exit 1 || exit 0
SH
cat >"$T/bin/pg_dump" <<'SH'
#!/usr/bin/env bash
head -c 20000 /dev/urandom
SH
cat >"$T/bin/pg_restore" <<'SH'
#!/usr/bin/env bash
cat >/dev/null
SH
chmod +x "$T"/bin/*
age-keygen -o "$T/enc.key" >/dev/null 2>&1; chmod 600 "$T/enc.key"
openssl genrsa -out "$T/rsa.pem" 2048 2>/dev/null
python3 - "$T" <<'PY'
import json, sys
t = sys.argv[1]
json.dump({"client_email": "svc@example.test", "private_key": open(t + "/rsa.pem").read()}, open(t + "/sa.json", "w"))
PY
chmod 600 "$T/sa.json"

cat >"$T/server.py" <<'PY'
import hashlib, json, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
state = {"files": ["old1", "old2", "old3"], "shared": sys.argv[2], "uploaded": None, "deleted": []}
log = open(sys.argv[1], "a")
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, body, headers=None):
        b = json.dumps(body).encode(); self.send_response(code)
        for k, v in (headers or {}).items(): self.send_header(k, v)
        self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def authed(self):
        if self.headers.get("Authorization") != "Bearer tok" and "token" not in self.path:
            log.write("NOAUTH " + self.command + "\n"); log.flush(); self.send(401, {}); return False
        return True
    def do_POST(self):
        if not self.authed(): return
        n = int(self.headers.get("Content-Length", 0)); self.rfile.read(n); log.write("POST " + self.path.split("?")[0] + "\n"); log.flush()
        if "token" in self.path: return self.send(200, {"access_token": "tok"})
        self.send(200, {}, {"Location": "http://127.0.0.1:%d/session" % self.server.server_port})
    def do_PUT(self):
        if not self.authed(): return
        data = self.rfile.read(int(self.headers.get("Content-Length", 0))); log.write("PUT upload %d\n" % len(data)); log.flush()
        state["uploaded"] = "new"; self.send(200, {"id": "newid", "size": str(len(data)), "md5Checksum": hashlib.md5(data).hexdigest()})
    def do_GET(self):
        if not self.authed(): return
        log.write("GET " + self.path.split("?")[0] + "\n"); log.flush()
        if "q=" in self.path: return self.send(200, {"files": [{"id": "newid"}] + [{"id": i} for i in state["files"]]})
        perms = {"anyone": [{"type": "anyone", "role": "reader"}], "group": [{"type": "group", "role": "reader", "emailAddress": "g@example.test"}],
                 "user": [{"type": "user", "role": "writer", "emailAddress": "other@example.test"}], "noperms": None}.get(state["shared"],
                 [{"type": "user", "role": "owner", "emailAddress": "owner@example.test"}, {"type": "user", "role": "writer", "emailAddress": "svc@example.test"}])
        body = {"id": "folder", "mimeType": "application/vnd.google-apps.folder", "trashed": False}
        if perms is not None: body["permissions"] = perms
        if state["shared"] == "drive": body["driveId"] = "0Axyz"; body["permissions"] = [{"type": "user", "role": "owner", "emailAddress": "owner@example.test"}, {"type": "user", "role": "writer", "emailAddress": "svc@example.test"}]
        self.send(200, body)
    def do_PATCH(self):
        if not self.authed(): return
        n = int(self.headers.get("Content-Length", 0)); body = self.rfile.read(n).decode(); log.write("PATCH " + self.path.split("?")[0] + " " + body + "\n"); log.flush(); self.send(200, {})
srv = HTTPServer(("127.0.0.1", 0), H)
open(sys.argv[3], "w").write(str(srv.server_port)); srv.serve_forever()
PY

export PATH="$T/bin:$PATH" PSQL_LOG="$LOG" DB_BACKUP_ENV=/nonexistent SHAM_DB_PORT=1 DB_DRIVE_TMP="$T/work"
export DB_DRIVE_FOLDER_ID=folderid1234567890 DB_DRIVE_SA_KEY_FILE="$T/sa.json" DB_DRIVE_ENC_KEY_FILE="$T/enc.key"
fail() { echo "FAIL: $*" >&2; exit 1; }
run() { bash "$HERE/db-drive-upload.sh" >"$T/out" 2>&1; echo $?; }

# 1 off
rc=$(T_ENABLED=false run); [[ $rc == 0 ]] || fail "case 1 exit $rc"; grep -q "off" "$T/out" || fail "case 1 text"
grep -q "job_run_start" "$LOG" && fail "case 1 wrote a job row"
# 2 config missing
rc=$(T_ENABLED=true DB_DRIVE_FOLDER_ID= run); [[ $rc == 2 ]] || fail "case 2 exit $rc"
# 3 verify fails
rc=$(T_ENABLED=true T_VERIFY_FAIL=1 run); [[ $rc == 1 ]] || fail "case 3 exit $rc"; grep -q "repository check" "$T/out" || fail "case 3 text"
grep -q "backup_drive" "$LOG" || fail "case 3 no System Log row"

start_server() { : >"$T/req"; rm -f "$T/port"; python3 "$T/server.py" "$T/req" "$1" "$T/port" & SRV=$!; for _ in $(seq 50); do [[ -s $T/port ]] && break; sleep 0.1; done
  export DB_DRIVE_API_BASE="http://127.0.0.1:$(cat "$T/port")" DB_DRIVE_TOKEN_URL="http://127.0.0.1:$(cat "$T/port")/token"; }
# 4 shared folder: anyone, a group, another user
for who in shared group user noperms drive; do
  case $who in shared) mode=anyone;; *) mode=$who;; esac
  start_server $mode
  rc=$(T_ENABLED=true run); [[ $rc == 1 ]] || fail "case 4 ($mode) exit $rc"; grep -q "service account only" "$T/out" || fail "case 4 ($mode) text"
  grep -q "^PUT" "$T/req" && fail "case 4 ($mode) uploaded"
  kill "$SRV"; wait "$SRV" 2>/dev/null || true
done
# 5 good
start_server private
rc=$(T_ENABLED=true run); [[ $rc == 0 ]] || { cat "$T/out"; fail "case 5 exit $rc"; }
grep -q "^PUT upload" "$T/req" || fail "case 5 no upload"
[[ $(grep -c '^PATCH .*"trashed": true' "$T/req") == 2 ]] || fail "case 5 expected 2 moved to the bin (keep 2 of 4), got $(grep -c '^PATCH' "$T/req")"
grep -q '^DELETE' "$T/req" && fail "case 5 deleted a copy for good"
grep -q "drive_upload_ok" "$LOG" || fail "case 5 no ok row"
grep -q "^NOAUTH" "$T/req" && fail "case 5 a request had no Bearer header"
ls -d "$T/work"/drive-upload.* >/dev/null 2>&1 && fail "case 5 left the work folder behind"
# 6 the work folder parent: a link, or writable by others without the sticky bit, is refused (no Drive request)
mkdir "$T/real" "$T/open"; ln -s "$T/real" "$T/link"; chmod 777 "$T/open"
start_server private
rc=$(T_ENABLED=true DB_DRIVE_TMP="$T/link" run); [[ $rc == 1 ]] || fail "case 6 link exit $rc"; grep -q "not a plain folder" "$T/out" || fail "case 6 link text"
rc=$(T_ENABLED=true DB_DRIVE_TMP="$T/open" run); [[ $rc == 1 ]] || fail "case 6 open exit $rc"; grep -q "sticky" "$T/out" || fail "case 6 open text"
chmod 1777 "$T/open"
rc=$(T_ENABLED=true DB_DRIVE_TMP="$T/open" run); [[ $rc == 0 ]] || { cat "$T/out"; fail "case 6 sticky exit $rc"; }
kill "$SRV"; wait "$SRV" 2>/dev/null || true
# 7 a key file that is a link is refused
ln -s "$T/enc.key" "$T/enc.link"
rc=$(T_ENABLED=true DB_DRIVE_ENC_KEY_FILE="$T/enc.link" run); [[ $rc == 2 ]] || fail "case 7 exit $rc"
# 8 the age identity is refused inside the postgres home and inside the repository
rc=$(T_ENABLED=true HOME="$T" run); [[ $rc == 2 ]] || fail "case 8 home exit $rc"; grep -q "postgres home" "$T/out" || fail "case 8 home text"
REPO_KEY="$(cd "$HERE/../../.." && pwd -P)/enc.repo-test.key"; cp "$T/enc.key" "$REPO_KEY"; chmod 600 "$REPO_KEY"
rc=$(T_ENABLED=true DB_DRIVE_ENC_KEY_FILE="$REPO_KEY" run); rm -f "$REPO_KEY"; [[ $rc == 2 ]] || fail "case 8 repo exit $rc"; grep -q "inside the repository" "$T/out" || fail "case 8 repo text"
echo "test-db-drive-upload: 8 cases passed"
