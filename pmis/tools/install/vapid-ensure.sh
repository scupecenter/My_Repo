#!/usr/bin/env bash
# GSDN Workspace: make sure the API environment file has a Web Push (VAPID) key pair, and keep it.
#   vapid-ensure.sh <env-file> <subject> <api-dir>
# A pair already in the file is never changed: a new pair makes every browser subscription saved so far stop working. When the public or the private key
# is missing, a new pair is made with the API's own web-push package (<api-dir>/node_modules) and written with the subject (mailto: or https://).
set -euo pipefail
ENV_FILE=${1:?usage: vapid-ensure.sh <env-file> <subject> <api-dir>}
SUBJECT=${2:?subject}
API_DIR=${3:?api dir}
[[ -f $ENV_FILE ]] || { echo "vapid: $ENV_FILE not found" >&2; exit 1; }
[[ $SUBJECT =~ ^(mailto:|https://)[^[:space:]]+$ ]] || { echo "vapid: the subject must start with mailto: or https://" >&2; exit 1; }
val() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -1; }
pub=$(val VAPID_PUBLIC_KEY); priv=$(val VAPID_PRIVATE_KEY); sub=$(val VAPID_SUBJECT)
if [[ -n $pub && -n $priv ]]; then
  if [[ -z $sub ]]; then printf 'VAPID_SUBJECT=%s\n' "$SUBJECT" >> "$ENV_FILE"; fi
  echo "   Web Push keys: kept."
  exit 0
fi
keys=$(cd "$API_DIR" && node -e 'const k=require("web-push").generateVAPIDKeys();process.stdout.write(JSON.stringify(k))')
pub=$(printf '%s' "$keys" | python3 -c 'import json,sys;print(json.load(sys.stdin)["publicKey"])')
priv=$(printf '%s' "$keys" | python3 -c 'import json,sys;print(json.load(sys.stdin)["privateKey"])')
[[ -n $pub && -n $priv ]] || { echo "vapid: key generation failed" >&2; exit 1; }
tmp=$(mktemp "$ENV_FILE.XXXXXX")
grep -vE '^(VAPID_PUBLIC_KEY|VAPID_PRIVATE_KEY|VAPID_SUBJECT)=' "$ENV_FILE" > "$tmp" || true
printf 'VAPID_PUBLIC_KEY=%s\nVAPID_PRIVATE_KEY=%s\nVAPID_SUBJECT=%s\n' "$pub" "$priv" "${sub:-$SUBJECT}" >> "$tmp"
chmod --reference="$ENV_FILE" "$tmp"; chown --reference="$ENV_FILE" "$tmp" 2>/dev/null || true
mv "$tmp" "$ENV_FILE"
echo "   Web Push keys: created (kept on every update)."
