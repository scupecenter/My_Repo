#!/usr/bin/env bash
# ast-grep + hadolint gate.
#
# ast-grep applies the structural rules in .github/ast-grep/rules to the
# API and web sources (patterns a text search cannot judge: eval(),
# document.write(), dangerouslySetInnerHTML). hadolint lints every
# Dockerfile/Containerfile in the tree with .hadolint.yaml (no ignored
# rules). Before scanning, the gate proves itself on generated fixtures:
# a bad TypeScript/TSX file and a bad Dockerfile must be caught, and
# clean equivalents must pass, so a silently broken tool or rule can
# never turn this gate green.
#
# Usage: check-structural-lint.sh <ast-grep-binary> <hadolint-binary>
set -euo pipefail

AST_GREP="${1:?ast-grep binary path required}"
HADOLINT="${2:?hadolint binary path required}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

"$AST_GREP" --version
"$HADOLINT" --version

FIXTURES="$(mktemp -d)"
trap 'rm -rf "$FIXTURES"' EXIT

cat > "$FIXTURES/bad.ts" <<'EOF'
export const run = (code: string) => eval(code);
export const paint = (html: string) => document.write(html);
EOF
cat > "$FIXTURES/bad.tsx" <<'EOF'
export const View = ({ html }: { html: string }) => (
  <div dangerouslySetInnerHTML={{ __html: html }} />
);
EOF
cat > "$FIXTURES/good.ts" <<'EOF'
export const parse = (text: string) => JSON.parse(text) as unknown;
export const retrieval = (id: string) => id.trim();
EOF
cat > "$FIXTURES/good.tsx" <<'EOF'
export const View = ({ text }: { text: string }) => <div>{text}</div>;
EOF
cat > "$FIXTURES/Dockerfile.bad" <<'EOF'
FROM ubuntu
RUN apt-get update && apt-get install -y curl
EOF
cat > "$FIXTURES/Dockerfile.good" <<'EOF'
FROM ubuntu:24.04
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl=8.5.0-2ubuntu10 \
 && rm -rf /var/lib/apt/lists/*
USER nobody
EOF

expect_fail() {
  local label="$1"; shift
  if "$@" > "$FIXTURES/out.log" 2>&1; then
    echo "SELF-TEST FAILED: $label was not caught" >&2
    cat "$FIXTURES/out.log" >&2
    exit 1
  fi
  echo "self-test ok: $label caught"
}
expect_pass() {
  local label="$1"; shift
  if ! "$@" > "$FIXTURES/out.log" 2>&1; then
    echo "SELF-TEST FAILED: $label did not pass" >&2
    cat "$FIXTURES/out.log" >&2
    exit 1
  fi
  echo "self-test ok: $label passes"
}

expect_fail "ast-grep bad.ts (eval + document.write)" \
  "$AST_GREP" scan --config .github/ast-grep/sgconfig.yml "$FIXTURES/bad.ts"
expect_fail "ast-grep bad.tsx (dangerouslySetInnerHTML)" \
  "$AST_GREP" scan --config .github/ast-grep/sgconfig.yml "$FIXTURES/bad.tsx"
expect_pass "ast-grep good.ts" \
  "$AST_GREP" scan --config .github/ast-grep/sgconfig.yml "$FIXTURES/good.ts"
expect_pass "ast-grep good.tsx" \
  "$AST_GREP" scan --config .github/ast-grep/sgconfig.yml "$FIXTURES/good.tsx"
expect_fail "hadolint Dockerfile.bad (unpinned base + apt)" \
  "$HADOLINT" --config .hadolint.yaml "$FIXTURES/Dockerfile.bad"
expect_pass "hadolint Dockerfile.good" \
  "$HADOLINT" --config .hadolint.yaml "$FIXTURES/Dockerfile.good"

echo "ast-grep: scanning pmis/apps/api/src and pmis/apps/web/src"
"$AST_GREP" scan --config .github/ast-grep/sgconfig.yml \
  pmis/apps/api/src pmis/apps/web/src

mapfile -t DOCKERFILES < <(
  find . -path ./node_modules -prune -o -path '*/node_modules' -prune -o \
    -path ./.git -prune -o -type f \
    \( -name 'Dockerfile' -o -name 'Dockerfile.*' -o -name '*.dockerfile' \
       -o -name 'Containerfile' -o -name 'Containerfile.*' \) -print | sort
)
echo "hadolint: ${#DOCKERFILES[@]} Dockerfile(s) in tree"
if [ "${#DOCKERFILES[@]}" -gt 0 ]; then
  "$HADOLINT" --config .hadolint.yaml "${DOCKERFILES[@]}"
fi
echo "ast-grep + hadolint gate OK"
