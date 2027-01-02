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

cat > "$FIXTURES/bad-eval.ts" <<'EOF'
export const run = (code: string) => eval(code);
EOF
cat > "$FIXTURES/bad-window-eval.ts" <<'EOF'
export const runWindow = (code: string) => window.eval(code);
EOF
cat > "$FIXTURES/bad-eval.tsx" <<'EOF'
export const Run = ({ code }: { code: string }) => <div>{eval(code)}</div>;
EOF
cat > "$FIXTURES/bad-window-eval.tsx" <<'EOF'
export const RunW = ({ code }: { code: string }) => <div>{window.eval(code)}</div>;
EOF
cat > "$FIXTURES/bad-write.tsx" <<'EOF'
export const Paint = ({ html }: { html: string }) => <div>{document.write(html)}</div>;
EOF
cat > "$FIXTURES/bad-write.ts" <<'EOF'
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
USER 65534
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

expect_fail "ast-grep bad-eval.ts (eval)" \
  "$AST_GREP" scan --config .github/ast-grep/sgconfig.yml "$FIXTURES/bad-eval.ts"
expect_fail "ast-grep bad-window-eval.ts (window.eval)" \
  "$AST_GREP" scan --config .github/ast-grep/sgconfig.yml "$FIXTURES/bad-window-eval.ts"
expect_fail "ast-grep bad-eval.tsx (eval)" \
  "$AST_GREP" scan --config .github/ast-grep/sgconfig.yml "$FIXTURES/bad-eval.tsx"
expect_fail "ast-grep bad-window-eval.tsx (window.eval)" \
  "$AST_GREP" scan --config .github/ast-grep/sgconfig.yml "$FIXTURES/bad-window-eval.tsx"
expect_fail "ast-grep bad-write.tsx (document.write)" \
  "$AST_GREP" scan --config .github/ast-grep/sgconfig.yml "$FIXTURES/bad-write.tsx"
expect_fail "ast-grep bad-write.ts (document.write)" \
  "$AST_GREP" scan --config .github/ast-grep/sgconfig.yml "$FIXTURES/bad-write.ts"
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

echo "ast-grep: scanning api/web/connectmobile/contracts sources"
"$AST_GREP" scan --config .github/ast-grep/sgconfig.yml \
  pmis/apps/api/src pmis/apps/web/src pmis/apps/connectmobile/src \
  pmis/packages/contracts/src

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
# Design prototype guard: pmis/design and the legacy dashboard are synthetic
# references that must never enter the app build or be published with real
# data (their innerHTML rendering is only safe on synthetic data). Fail if
# app sources or build config reference them, or if the synthetic-data
# warning leaves the design README.
if grep -RInE "(from|import|require\\()[^\n]*(pmis/design|design/src|legacy-dashboard)" \
    pmis/apps/api/src pmis/apps/web/src pmis/apps/connectmobile/src \
    pmis/apps/web/package.json pmis/apps/api/package.json 2>/dev/null; then
  echo "DESIGN GUARD FAILED: design prototype referenced from app build sources" >&2
  exit 1
fi
if ! grep -q "synthetic sample data only" pmis/design/README.md; then
  echo "DESIGN GUARD FAILED: pmis/design/README.md lost its synthetic-data warning" >&2
  exit 1
fi
echo "design prototype guard OK (not in build, synthetic-data warning present)"

echo "ast-grep + hadolint gate OK"
