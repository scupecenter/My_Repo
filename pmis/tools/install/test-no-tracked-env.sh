#!/usr/bin/env bash
# V14-13C: no environment file is tracked in git. .gitignore blocks .env and .env.* (with
# .env.example as the one allowed template), but a file tracked before the rule -- or force
# added past it -- stays tracked and keeps shipping its values, so this guard checks the
# index itself. Run: tools/install/test-no-tracked-env.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
cd "$root"
grep -qx '.env' .gitignore && grep -qx '.env.*' .gitignore && grep -qx '!.env.example' .gitignore \
  || { echo "FAIL .gitignore must block .env and .env.* and allow only .env.example" >&2; exit 1; }
tracked=$(git ls-files | grep -E '(^|/)\.env(\..*)?$' | grep -vE '(^|/)\.env\.example$' || true)
if [[ -n $tracked ]]; then
  echo "FAIL tracked environment files (remove them; .env.example is the only template):" >&2
  echo "$tracked" >&2
  exit 1
fi
echo "ok: no tracked .env file; .env.example is the only environment template"
