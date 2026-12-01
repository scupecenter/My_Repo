#!/usr/bin/env bash
# FR-4 (spec docs/plans/specs/fr4-state-model-kind-column.md): the tone of a state kind is chosen once, in
# apps/web/src/lib/stateKinds.ts. A page must not define its own state-tone map. This check refuses a
# Record<string, string> map (one line or many) that carries the tone classes, outside the allowlist of the
# maps that existed when the model was introduced; a page conversion removes its file from the list below
# until the list is empty.
set -euo pipefail
cd "$(dirname "$0")/.."
allowlist='
apps/web/src/pages/AnnouncementResults.tsx
apps/web/src/pages/Dashboard.tsx
apps/web/src/pages/Delegation.tsx
apps/web/src/pages/MyWork.tsx
apps/web/src/pages/NewSite.tsx
apps/web/src/pages/Reconciliation.tsx
apps/web/src/pages/RegisterBatch.tsx
apps/web/src/pages/Site.tsx
apps/web/src/pages/Sites.tsx
apps/web/src/pages/Templates.tsx
apps/web/src/pages/Users.tsx
apps/web/src/pages/Warehouse.tsx
apps/web/src/pages/Workload.tsx
apps/web/src/pages/logs/MailDelivery.tsx
apps/web/src/pages/logs/SystemLog.tsx
apps/web/src/pages/settings/FormTemplates.tsx'
found=$(for f in $(git ls-files 'apps/web/src/*.ts' 'apps/web/src/*.tsx'); do perl -0777 -ne 'print "$ARGV\n" if /Record<string, ?string>\s*=\s*\{[^}]*bg-(?:done|wait|late|open|lock)Bg/s' "$f"; done)
bad=0
for f in $found; do
  case "
$allowlist
" in
    *"
$f
"*) ;;
    *) echo "$f defines a state-tone map; use the kind tone from apps/web/src/lib/stateKinds.ts (StateChip)."; bad=1 ;;
  esac
done
[ "$bad" = 0 ] && echo "tone maps: ok" || exit 1
