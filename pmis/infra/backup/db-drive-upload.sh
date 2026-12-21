#!/usr/bin/env bash
# optional encrypted copy of the database in a private Drive folder (DRIVE-1). Run after the nightly backup, as postgres
# (infra/RUNBOOK.md, section 8b). Off by default: it does nothing until a System Admin turns on Settings > Data > System values >
# "Send the backup copy to Drive" (setting backup.drive_upload_enabled) AND the server has the folder and the keys (see $DB_BACKUP_ENV below).
#
# Order, and it stops at the first problem (nothing is uploaded after a failed step):
#   1. the setting is on (off: print "off" and exit 0, no System Log row, no job row);
#   2. the server configuration is complete (exit 2 when not);
#   3. the backup is verified: the repository check finds no error and the System Log holds a successful backup inside the backup window;
#   4. the Drive folder is checked: it is a folder, not in the bin, not in a shared drive, its permission list is readable, and it is shared with nobody but the service account (and its owner);
#   5. a logical copy is taken and encrypted with age (authenticated encryption), and the encrypted file is read back and listed (a copy that cannot be read is not sent);
#   6. the file is uploaded and its size and checksum are compared with the local file;
#   7. only then older copies beyond backup.drive_keep_copies (default 7) are moved to the Drive bin (reversible, never deleted for good), from this script's own files in that folder only;
#   8. one System Log row (source backup_drive) and one job_runs row (name db_drive_upload) record the result. The row is never of the kind that the
#      data reset accepts as a backup, so a copy sent to Drive never stands in for a real backup.
#
# What the encryption does and does not protect: the age identity sits on this server, so the encrypted copy is safe if the Drive folder or the
# service account leaks, but NOT against someone who can read this server - they would find the identity here and could open every copy. The
# defence in depth for a server compromise is the off-server backup chain (pgBackRest), not this copy. Keep the identity's second copy off the
# server; a restore needs it (age -d -i).
#
# Settings in $DB_BACKUP_ENV (no secret in that file, only paths):
#   DB_DRIVE_FOLDER_ID       the id of the private Drive folder (required)
#   DB_DRIVE_SA_KEY_FILE     the service account key file, readable by postgres only (required)
#   DB_DRIVE_ENC_KEY_FILE    an age identity file (made with age-keygen) that encrypts and reads back the copy, readable by postgres only (required).
#                            It must live outside this repository and outside the postgres home, mode 600: the start checks refuse it anywhere else.
#                            Keep another copy of it elsewhere; without it the copies cannot be restored.
#   DB_DRIVE_TMP             parent of the private work folder that is made with mktemp -d and removed at the end (default /var/tmp); needs about the size of the database; refused when it is a link, owned by someone else, or writable by others without the sticky bit
#   DB_DRIVE_API_BASE, DB_DRIVE_TOKEN_URL   only for tests (a local stand-in server)
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=db-common.sh
. "$HERE/db-common.sh"

DRIVE_API=${DB_DRIVE_API_BASE:-https://www.googleapis.com}
TOKEN_URL=${DB_DRIVE_TOKEN_URL:-https://oauth2.googleapis.com/token}
WORK_BASE=${DB_DRIVE_TMP:-/var/tmp}

setting() {
  db_psql -v k="$1" 2>/dev/null <<'SQL' || true
SELECT e ->> 'value' FROM jsonb_array_elements(system_values_json('backup') -> 'items') e WHERE e ->> 'key' = :'k';
SQL
}

if [[ $(setting backup.drive_upload_enabled) != true ]]; then
  echo "db-drive-upload: off (Settings > Data > System values > Backup copy to Drive); nothing done"
  exit 0
fi

: "${DB_DRIVE_FOLDER_ID:=}"
: "${DB_DRIVE_SA_KEY_FILE:=}"
: "${DB_DRIVE_ENC_KEY_FILE:=}"
[[ -n $DB_DRIVE_FOLDER_ID && -n $DB_DRIVE_SA_KEY_FILE && -n $DB_DRIVE_ENC_KEY_FILE ]] \
  || { echo "db-drive-upload: the setting is on but DB_DRIVE_FOLDER_ID, DB_DRIVE_SA_KEY_FILE or DB_DRIVE_ENC_KEY_FILE is not set in $DB_BACKUP_ENV" >&2; exit 2; }
[[ $DB_DRIVE_FOLDER_ID =~ ^[A-Za-z0-9_-]{10,100}$ ]] || { echo "db-drive-upload: DB_DRIVE_FOLDER_ID is not a folder id" >&2; exit 2; }
for f in "$DB_DRIVE_SA_KEY_FILE" "$DB_DRIVE_ENC_KEY_FILE"; do
  [[ -r $f ]] || { echo "db-drive-upload: cannot read $f" >&2; exit 2; }
  [[ -f $f && ! -L $f && -O $f ]] || { echo "db-drive-upload: $f must be a plain file owned by the user that runs this script (not a link)" >&2; exit 2; }
  [[ -z $(find "$f" -perm /077 2>/dev/null) ]] || { echo "db-drive-upload: $f must be readable by postgres only (chmod 600)" >&2; exit 2; }
done
for c in curl openssl python3 age age-keygen pg_dump pg_restore sha256sum md5sum mktemp realpath; do
  command -v "$c" >/dev/null || { echo "db-drive-upload: $c is not installed" >&2; exit 2; }
done
# The age identity belongs outside the repository and outside the postgres home (checked on the resolved path).
REPO_ROOT=$(cd "$HERE/../../.." && pwd -P)
ENC_REAL=$(realpath -m -- "$DB_DRIVE_ENC_KEY_FILE")
case $ENC_REAL in
  "$REPO_ROOT"/*) { echo "db-drive-upload: DB_DRIVE_ENC_KEY_FILE must not live inside the repository ($ENC_REAL)" >&2; exit 2; };;
esac
# HOME may be unset under a timer unit, and "/" would match every path: only a real home folder is checked.
if [[ -n ${HOME:-} && $HOME != / ]]; then
  case $ENC_REAL in
    "$HOME"/*) { echo "db-drive-upload: DB_DRIVE_ENC_KEY_FILE must not live inside the postgres home ($ENC_REAL)" >&2; exit 2; };;
  esac
fi
KEEP=$(setting backup.drive_keep_copies)
[[ $KEEP =~ ^[0-9]+$ ]] && (( KEEP >= 1 && KEEP <= 60 )) || KEEP=7

RUN_ID=$(db_job_start db_drive_upload)
STEP=start
log_row() { # LEVEL MESSAGE CONTEXT_JSON
  db_psql -v lvl="$1" -v msg="$2" -v ctx="$3" >/dev/null 2>&1 <<'SQL' || echo "db-drive-upload: could not write the System Log row" >&2
SELECT log_system_write(:'lvl'::text, 'backup_drive', :'msg'::text, :'ctx'::jsonb, NULL, NULL);
SQL
}
fail() {
  echo "db-drive-upload: $STEP: $*" >&2
  log_row error "Backup copy to Drive failed at step $STEP" "{\"script\":\"db-drive-upload\",\"event\":\"drive_upload_failed\",\"step\":\"$STEP\"}"
  db_job_finish "$RUN_ID" failed "" "$STEP: $*" ""
  exit 1
}
umask 077
# The parent of the work folder: not a link, owned by root or by this user, and not writable by others unless it has the sticky bit (like /var/tmp).
STEP=work-folder
mkdir -p "$WORK_BASE" 2>/dev/null || true
[[ -d $WORK_BASE && ! -L $WORK_BASE ]] || fail "$WORK_BASE is not a plain folder (a link is refused)"
base_owner=$(stat -c %u "$WORK_BASE"); base_mode=$(stat -c %a "$WORK_BASE")
[[ $base_owner == 0 || $base_owner == "$(id -u)" ]] || fail "$WORK_BASE is owned by someone else"
if (( (8#$base_mode & 8#022) != 0 && (8#$base_mode & 8#1000) == 0 )); then fail "$WORK_BASE can be written by others and has no sticky bit"; fi
WORK=$(mktemp -d "$WORK_BASE/drive-upload.XXXXXX") || fail "cannot make a private work folder"
[[ -d $WORK && ! -L $WORK && -O $WORK ]] || fail "the work folder is not ours"
chmod 700 "$WORK"
cleanup() { rm -rf "$WORK" 2>/dev/null || true; }
trap cleanup EXIT

STEP=verify-backup
db_pgbackrest verify >/dev/null 2>&1 || fail "the repository check reported a problem; no copy was sent"
[[ $(db_psql -c "SELECT data_reset_backup() ->> 'ok'" 2>/dev/null || true) == true ]] || fail "no successful backup in the System Log inside the backup window; no copy was sent"

STEP=token
python3 - "$DB_DRIVE_SA_KEY_FILE" "$TOKEN_URL" >"$WORK/token" <<'PY' || fail "could not get a Drive access token"
import base64, json, os, subprocess, sys, tempfile, time, urllib.parse, urllib.request
key = json.load(open(sys.argv[1]))
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=")
head = b64(json.dumps({"alg": "RS256", "typ": "JWT"}).encode())
now = int(time.time())
claim = b64(json.dumps({"iss": key["client_email"], "scope": "https://www.googleapis.com/auth/drive", "aud": sys.argv[2], "iat": now, "exp": now + 3000}).encode())
# the private key and the signing input go through 0600 temporary files that are removed at once
tmp = tempfile.mkdtemp()
kf, df = os.path.join(tmp, "k"), os.path.join(tmp, "d")
try:
    open(kf, "w").write(key["private_key"]); os.chmod(kf, 0o600)
    open(df, "wb").write(head + b"." + claim)
    sig = subprocess.run(["openssl", "dgst", "-sha256", "-sign", kf, df], capture_output=True, check=True).stdout
finally:
    for p in (kf, df):
        if os.path.exists(p): os.unlink(p)
    os.rmdir(tmp)
body = urllib.parse.urlencode({"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": (head + b"." + claim + b"." + b64(sig)).decode()}).encode()
print(json.load(urllib.request.urlopen(urllib.request.Request(sys.argv[2], data=body)))["access_token"])
PY
# The token goes to curl in a private config file (-K), never on the command line, so it is not in the process list.
printf 'header = "Authorization: Bearer %s"\n' "$(cat "$WORK/token")" >"$WORK/curl.cfg"
rm -f "$WORK/token"
auth=(-K "$WORK/curl.cfg")
SA_EMAIL=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["client_email"])' "$DB_DRIVE_SA_KEY_FILE") || fail "cannot read the service account address"

STEP=check-folder
FOLDER=$(curl -fsS "${auth[@]}" "$DRIVE_API/drive/v3/files/$DB_DRIVE_FOLDER_ID?supportsAllDrives=true&fields=id,mimeType,trashed,driveId,permissions(id,type,role,emailAddress,deleted)") || fail "cannot read the folder (is it shared with the service account?)"
printf '%s' "$FOLDER" | python3 -c '
import json, sys
f = json.load(sys.stdin)
if f.get("mimeType") != "application/vnd.google-apps.folder": sys.exit("the id is not a folder")
if f.get("trashed"): sys.exit("the folder is in the bin")
sa = sys.argv[1].lower()
if f.get("driveId"): sys.exit("the folder is inside a shared drive (its members are not listed here); use a folder of its own, shared with the service account only")
perms = [p for p in (f.get("permissions") or []) if not p.get("deleted")]
if not perms: sys.exit("cannot list who the folder is shared with; the service account needs edit access to the folder, shared with the service account only")
mail = lambda p: (p.get("emailAddress") or "").lower()
# private = the service account itself, and the folder owner. Anyone, a domain, a group, or any other user is refused.
bad = [p for p in perms if not (p.get("type") == "user" and (mail(p) == sa or p.get("role") == "owner"))]
if bad: sys.exit("the folder is shared with " + bad[0]["type"] + (" " + bad[0].get("emailAddress", "") if bad[0].get("emailAddress") else "") + "; share it with the service account only")
if not any(mail(p) == sa for p in perms) and not any(p.get("role") == "owner" and mail(p) == sa for p in perms): sys.exit("the service account has no access to the folder; share it with the service account only")
' "$SA_EMAIL" || fail "the folder is not private and ready"

STEP=copy
grep -q '^AGE-SECRET-KEY-' "$DB_DRIVE_ENC_KEY_FILE" || fail "DB_DRIVE_ENC_KEY_FILE is not an age identity file (make one with: age-keygen -o FILE; chmod 600 FILE)"
RCPT=$(age-keygen -y "$DB_DRIVE_ENC_KEY_FILE") || fail "cannot read the age identity file"
NAME="${SHAM_DB_NAME}-$(date +%Y%m%d-%H%M).dump.age"
OUT="$WORK/$NAME"
need=$(db_psql -c "SELECT pg_database_size(current_database())" 2>/dev/null || echo 0)
avail=$(df -B1 --output=avail "$WORK" | tail -n 1 | tr -d ' ')
(( avail > need + need / 5 )) || fail "not enough free space in $WORK"
pg_dump -p "$SHAM_DB_PORT" -d "$SHAM_DB_NAME" -Fc --no-owner --no-privileges \
  | age -r "$RCPT" -o "$OUT" \
  || fail "pg_dump or encryption failed"
STEP=read-back
age -d -i "$DB_DRIVE_ENC_KEY_FILE" "$OUT" | pg_restore -l >/dev/null 2>&1 \
  || fail "the encrypted copy cannot be read back"
SIZE=$(stat -c %s "$OUT")
MD5=$(md5sum "$OUT" | cut -d' ' -f1)
SHA=$(sha256sum "$OUT" | cut -d' ' -f1)

STEP=upload
META=$(python3 -c 'import json,sys; print(json.dumps({"name": sys.argv[1], "parents": [sys.argv[2]], "appProperties": {"drive_copy": "db-drive-upload"}}))' "$NAME" "$DB_DRIVE_FOLDER_ID")
LOC=$(curl -fsS -D - -o /dev/null "${auth[@]}" -H "Content-Type: application/json; charset=UTF-8" -H "X-Upload-Content-Length: $SIZE" \
  -X POST "$DRIVE_API/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,size,md5Checksum" -d "$META" | tr -d '\r' | awk 'tolower($1)=="location:"{print $2}') \
  || fail "could not start the upload"
[[ -n $LOC ]] || fail "the upload did not start"
RES=$(curl -fsS "${auth[@]}" -X PUT -H "Content-Length: $SIZE" --upload-file "$OUT" "$LOC") || fail "the upload failed"
STEP=compare
printf '%s' "$RES" | python3 -c '
import json, sys
r = json.load(sys.stdin); size, md5 = sys.argv[1], sys.argv[2]
if str(r.get("size")) != size or r.get("md5Checksum") != md5: sys.exit("size or checksum differs")
print(r["id"])
' "$SIZE" "$MD5" >"$WORK/fileid" || fail "the uploaded file does not match the local file"
FILE_ID=$(cat "$WORK/fileid"); rm -f "$WORK/fileid"

STEP=retention
REMOVED=0
LIST=$(curl -fsS "${auth[@]}" -G "$DRIVE_API/drive/v3/files" --data-urlencode "q='$DB_DRIVE_FOLDER_ID' in parents and trashed = false and appProperties has { key='drive_copy' and value='db-drive-upload' }" \
  --data-urlencode "orderBy=createdTime desc" --data-urlencode "fields=files(id)" --data-urlencode "pageSize=200" --data-urlencode "supportsAllDrives=true" --data-urlencode "includeItemsFromAllDrives=true") \
  || fail "uploaded, but the list of older copies could not be read"
for id in $(printf '%s' "$LIST" | python3 -c 'import json,sys; [print(f["id"]) for f in json.load(sys.stdin)["files"][int(sys.argv[1]):]]' "$KEEP"); do
  curl -fsS "${auth[@]}" -X PATCH -H "Content-Type: application/json" -d '{"trashed": true}' "$DRIVE_API/drive/v3/files/$id?supportsAllDrives=true" >/dev/null || fail "uploaded, but an older copy could not be moved to the bin"
  REMOVED=$((REMOVED + 1))
done

STEP=done
CTX="{\"script\":\"db-drive-upload\",\"event\":\"drive_upload_ok\",\"name\":\"$NAME\",\"bytes\":$SIZE,\"sha256\":\"$SHA\",\"kept\":$KEEP,\"removed\":$REMOVED}"
log_row info "Backup copy sent to Drive ($NAME)" "$CTX"
db_job_finish "$RUN_ID" ok "" "" "$CTX"
echo "db-drive-upload: $NAME sent ($SIZE bytes, sha256 $SHA); older copies moved to the bin: $REMOVED; kept: $KEEP"
