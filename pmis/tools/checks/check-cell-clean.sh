#!/usr/bin/env bash
# The cell cleaning rules have ONE source (apps/api/src/templates/cell-clean.ts, used by the import wizard) and a byte-identical copy for the web
# (apps/web/src/lib/cellClean.ts, used by paste and fill-down). The two apps are separate packages, so the copy is checked, not imported.
# Run from the repository root:  bash pmis/tools/checks/check-cell-clean.sh
set -euo pipefail
if cmp -s pmis/apps/api/src/templates/cell-clean.ts pmis/apps/web/src/lib/cellClean.ts; then echo "cell-clean ok"; else echo "cell-clean copy differs: pmis/apps/api/src/templates/cell-clean.ts vs pmis/apps/web/src/lib/cellClean.ts"; exit 1; fi
