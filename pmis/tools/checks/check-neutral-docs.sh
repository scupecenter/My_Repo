#!/usr/bin/env bash
# Fails when a live doc names the country, the customer project, the former platform or a competitor tool.
# Live docs and code comments (second part below). Docs only for the first part: CHANGELOG, migrations, owner-answer logs, the reference and plans folders are the record and are not scanned.
# Region names and the register key are product data and are not scanned. Real file names (GSDN_*.html, gsdn-pmis) are ignored.
set -euo pipefail
cd "$(dirname "$0")/../.."
words='Libya|Libyan|ليبيا|الليبي|GSDN|Africa/Tripoli|ClickUp|Smartsheet|Asana|Procore|Primavera|Airtable|Jira'
files=$(ls HANDOVER.md ../SECURITY.md ../CONTRIBUTING.md README_AR.md ../.github/PULL_REQUEST_TEMPLATE.md infra/*.md apps/api/README.md apps/api/.env.example apps/web/README.md 2>/dev/null; find docs/customer docs/ops docs/spec docs/test-plans -name '*.md' ! -name 'owner-answers-*' ! -name 'technical-decisions-*' | sort)
files=$(ls HANDOVER.md docs/reference/delivery-phases.md ../SECURITY.md ../CONTRIBUTING.md README_AR.md ../.github/PULL_REQUEST_TEMPLATE.md infra/*.md apps/api/README.md apps/api/.env.example apps/web/README.md 2>/dev/null; find docs/customer docs/ops docs/spec docs/test-plans -name '*.md' ! -name 'owner-answers-*' ! -name 'technical-decisions-*' | sort)
bad=0
for f in $files; do
  hits=$(sed -E 's/GSDN[_-][A-Za-z0-9_.-]*//g; s#/etc/gsdn-pmis[A-Za-z0-9_./-]*##g' "$f" | grep -nE "$words" || true)
  if [ -n "$hits" ]; then echo "$f"; echo "$hits" | head -5; bad=1; fi
done
# Code comments (C-04): full-line comments of code, scripts and tests. Product-name strings that users read (UI text, mails, the TOTP issuer),
# Africa/Tripoli (a setting value), real file names and the generated API types are not scanned. Template files in design/forms are not scanned.
code_hits=$(grep -rnE --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.css' --include='*.prisma' --include='*.sh' --include='*.py' --include='*.csv' --include='*.sql' \
  --exclude=schema.d.ts --exclude=check-neutral-docs.sh --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=migrations --exclude-dir=forms \
  -e '^' apps design infra tools tests db/seed 2>/dev/null | grep -E '^[^:]+:[0-9]+:[[:space:]]*(//|/\*|\*|#|--)' \
  | sed -E 's/GSDN[_-][A-Za-z0-9_.-]*//g; s#/etc/gsdn-pmis[A-Za-z0-9_./-]*##g; s#gsdn-pmis##g' | grep -E "${words/Africa\/Tripoli|/}" || true)
if [ -n "$code_hits" ]; then echo "$code_hits" | head -20; echo "A code comment names a country, project, platform or tool. Use a neutral word."; bad=1; fi
[ "$bad" = 0 ] && echo "neutral docs: ok" || { echo "A live doc or code comment names a country, project, platform or tool. Use a neutral word."; exit 1; }
