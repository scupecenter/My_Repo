#!/usr/bin/env bash
# Test of check-migration-collisions.mjs on a throwaway repository (P-27). Run from the repository root:  bash pmis/tools/checks/test-migration-collisions.sh
set -euo pipefail
tool="$(pwd)/pmis/tools/checks/check-migration-collisions.mjs"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
cd "$tmp"; git init -q -b main .
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
m=pmis/apps/api/prisma/migrations
mkdir -p $m/100_alpha $m/200_beta
echo 'select 1;' > $m/100_alpha/migration.sql; echo 'select 2;' > $m/200_beta/migration.sql
git add -A; git commit -q -m base
run() { node "$tool" --base main 2>&1 || true; }
expect() { case "$1" in *"$2"*) ;; *) echo "FAIL: wanted '$2' in: $1"; exit 1;; esac; }
expect "$(run)" "ok against main"
git checkout -q -b number; mkdir $m/100_gamma; echo 'select 3;' > $m/100_gamma/migration.sql
expect "$(run)" "number: 100_gamma here, 100_alpha on main"; git add -A; git commit -q -m n
git checkout -q main; git checkout -q -b revision; echo 'select 9;' > $m/200_beta/migration.sql
expect "$(run)" "revision: 200_beta differs"
git checkout -q -- .; git checkout -q main; git checkout -q -b name; git mv $m/200_beta $m/300_beta
expect "$(run)" "name: 300_beta here, 200_beta on main"
echo "migration collision check test ok"
