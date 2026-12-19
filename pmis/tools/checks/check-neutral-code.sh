#!/usr/bin/env bash
# C-04: the neutral-name guard widened from live docs to code, the database mirrors, design
# files and the install tooling. The renames of the existing hits land in their own small PRs
# (the C-04 spec); until they do, this check guards the line: a file already on the baseline
# (pmis/tools/checks/neutral-code-baseline.txt) is reported and tolerated, a NEW file that
# names the country, the former platform or a competitor tool fails the build.
# Product data is not scanned: region names, the vendor register key and the time zone
# Africa/Tripoli (a setting value). Real file names (GSDN_*.html, /etc/gsdn-pmis) are ignored.
# CHANGELOG, migrations (they are never edited once merged), i18n bundles and lock files are out.
set -euo pipefail
cd "$(dirname "$0")/../.."
words='Libya|Libyan|ليبيا|الليبي|GSDN|ClickUp|Smartsheet|Asana|Procore|Primavera|Airtable|Jira'
baseline=tools/checks/neutral-code-baseline.txt
areas=(apps/api/src apps/web/src db/sql design infra tools/install docs/reference docs/spec tests)
hits=$({ for area in "${areas[@]}"; do
    [ -d "$area" ] || continue
    grep -rlE "$words" "$area" --include='*.ts' --include='*.tsx' --include='*.sql' --include='*.md' --include='*.py' --include='*.sh' --include='*.mjs' --include='*.json' 2>/dev/null
  done; } | grep -v 'package-lock\|i18n/en\.json\|i18n/ar\.json' | sort -u)
# Ignore the real file names, as the docs check does: re-test each file with them stripped.
real=""
while IFS= read -r f; do
  stripped=$(sed -E 's/GSDN[_-][A-Za-z0-9_.-]*//g; s#/etc/gsdn-pmis[A-Za-z0-9_./-]*##g' "$f" | grep -cE "$words" || true)
  [ "$stripped" != "0" ] && real="$real$f\n"
done <<< "$hits"
real=$(printf '%b' "$real" | sort -u | sed '/^$/d')
new=$(comm -23 <(printf '%s\n' "$real") <(sort "$baseline"))
gone=$(comm -13 <(printf '%s\n' "$real") <(sort "$baseline"))
[ -n "$gone" ] && { echo "neutral code: cleaned since the baseline (delete these rows from $baseline):"; printf '%s\n' "$gone"; }
if [ -n "$new" ]; then
  echo "NEW files naming a country, project, platform or tool (rename or neutralize them):"
  printf '%s\n' "$new"
  exit 1
fi
echo "neutral code: ok ($(printf '%s\n' "$real" | grep -c .) files on the baseline, no new ones)"
