#!/usr/bin/env bash
# Tests vapid-ensure.sh with a fake node (no network, no npm): creates once, keeps an existing pair, completes a half-set one, rejects a bad subject.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/api"
n=0
cat > "$T/bin/node" <<'EOF'
#!/usr/bin/env bash
c=$(cat "$FAKE_COUNT" 2>/dev/null || echo 0); echo $((c+1)) > "$FAKE_COUNT"
printf '{"publicKey":"PUB%s","privateKey":"PRIV%s"}' "$((c+1))" "$((c+1))"
EOF
chmod +x "$T/bin/node"; export FAKE_COUNT="$T/count" PATH="$T/bin:$PATH"
ok() { echo "ok   $1"; }; bad() { echo "FAIL $1" >&2; exit 1; }
val() { sed -n "s/^$1=//p" "$T/env" | tail -1; }

printf 'PORT=3000\nVAPID_PUBLIC_KEY=\n' > "$T/env"; chmod 640 "$T/env"
bash "$HERE/vapid-ensure.sh" "$T/env" mailto:a@example.org "$T/api" >/dev/null
[[ $(val VAPID_PUBLIC_KEY) == PUB1 && $(val VAPID_PRIVATE_KEY) == PRIV1 && $(val VAPID_SUBJECT) == mailto:a@example.org ]] && ok "creates a pair" || bad "creates a pair"
[[ $(grep -c '^VAPID_PUBLIC_KEY=' "$T/env") == 1 && $(val PORT) == 3000 ]] && ok "no duplicate line, other lines kept" || bad "duplicate or lost lines"
bash "$HERE/vapid-ensure.sh" "$T/env" mailto:other@example.org "$T/api" >/dev/null
[[ $(val VAPID_PUBLIC_KEY) == PUB1 && $(val VAPID_SUBJECT) == mailto:a@example.org && $(cat "$T/count") == 1 ]] && ok "second run keeps the pair and the subject" || bad "second run changed the pair"
printf 'VAPID_PUBLIC_KEY=KEEPPUB\nVAPID_PRIVATE_KEY=KEEPPRIV\n' > "$T/env"
bash "$HERE/vapid-ensure.sh" "$T/env" https://workspace.example.org "$T/api" >/dev/null
[[ $(val VAPID_PUBLIC_KEY) == KEEPPUB && $(val VAPID_SUBJECT) == https://workspace.example.org && $(cat "$T/count") == 1 ]] && ok "an existing pair is kept, a missing subject is added" || bad "existing pair"
printf 'VAPID_PUBLIC_KEY=ONLYPUB\n' > "$T/env"
bash "$HERE/vapid-ensure.sh" "$T/env" mailto:a@example.org "$T/api" >/dev/null
[[ $(val VAPID_PUBLIC_KEY) == PUB2 && $(val VAPID_PRIVATE_KEY) == PRIV2 ]] && ok "a half-set pair is replaced by a whole one" || bad "half pair"
if bash "$HERE/vapid-ensure.sh" "$T/env" ftp://x "$T/api" >/dev/null 2>&1; then bad "bad subject accepted"; else ok "bad subject refused"; fi
echo "vapid-ensure: all checks passed"
