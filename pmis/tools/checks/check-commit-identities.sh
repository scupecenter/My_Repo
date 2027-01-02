#!/bin/sh
# check-commit-identities.sh — fail when a commit carries an identity that is
# not in the recorded baseline (pmis/tools/checks/identity-baseline.txt).
#
# Usage:
#   pmis/tools/checks/check-commit-identities.sh [--range <rev-range>] [--since <date>] [--repo <path>]
#
#   --range  git rev range to check (default: HEAD)
#   --since  only commits after this date (git log --since value)
#   --repo   repository checkout to read (default: the repository root,
#            found from this script)
#
# Both the author email and the committer email of every commit in range are
# compared with the baseline. The baseline records every identity already in
# history at the census (grandfathered, classified in
# pmis/docs/audits/identity-census.md — baseline membership is not proof of
# who an identity is). A NEW identity fails the check: document it with
# evidence and add it to the baseline in the same change, never to make the
# check pass without evidence.
set -eu

RANGE="HEAD"
SINCE=""
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
while [ $# -gt 0 ]; do
  case "$1" in
    --range) RANGE="$2"; shift 2 ;;
    --since) SINCE="$2"; shift 2 ;;
    --repo) REPO="$2"; shift 2 ;;
    *) echo "usage: $0 [--range <rev-range>] [--since <date>] [--repo <path>]" >&2; exit 2 ;;
  esac
done

BASELINE="$REPO/pmis/tools/checks/identity-baseline.txt"
if [ ! -f "$BASELINE" ]; then
  echo "identity check: baseline not found: $BASELINE" >&2
  exit 2
fi

TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT INT TERM

# One line per identity use: author and committer emails, lowercased.
if [ -n "$SINCE" ]; then
  git -C "$REPO" log "$RANGE" --since "$SINCE" --format='%ae%n%ce'
else
  git -C "$REPO" log "$RANGE" --format='%ae%n%ce'
fi | tr '[:upper:]' '[:lower:]' | sort | uniq -c | sort -rn > "$TMP"

UNKNOWN=0
while read -r COUNT EMAIL; do
  [ -n "$EMAIL" ] || continue
  if ! awk -v e="$EMAIL" '!/^#/ && tolower($1) == e { found = 1 } END { exit !found }' "$BASELINE"; then
    echo "new unverified identity: $EMAIL ($COUNT use(s) as author/committer in $RANGE${SINCE:+ since $SINCE})"
    UNKNOWN=1
  fi
done < "$TMP"

if [ "$UNKNOWN" -eq 1 ]; then
  echo "identity check: FAILED — document each identity above with evidence (pmis/docs/audits/identity-census.md) and add it to pmis/tools/checks/identity-baseline.txt in the same change." >&2
  exit 1
fi
echo "identity check: OK — every author/committer identity in $RANGE${SINCE:+ since $SINCE} is in the recorded baseline."
