#!/usr/bin/env bash
# FR-4 (spec docs/plans/specs/fr4-state-model-kind-column.md): the tone of a state kind is chosen once, in
# apps/web/src/lib/stateKinds.ts. A page must not define its own state-tone map. This check refuses a new
# Record<string, string> map that carries the tone classes, outside the allowlist of maps that existed when
# the model was introduced; a page conversion removes its file from the list below until the list is empty.
set -euo pipefail
cd "$(dirname "$0")/.."
allowlist='apps/web/src/components/AssignmentPanels.tsx
apps/web/src/components/CompanyContactsDocuments.tsx
apps/web/src/components/CompanyOnboarding.tsx
apps/web/src/components/DelayPeriods.tsx
apps/web/src/components/DocSlots.tsx
apps/web/src/components/ExportDialog.tsx
apps/web/src/components/ExportLog.tsx
apps/web/src/components/InvitationsTab.tsx
apps/web/src/components/RegisterDrawer.tsx
apps/web/src/components/SiteApplicability.tsx
apps/web/src/components/SiteDocuments.tsx
apps/web/src/components/SiteSnags.tsx
apps/web/src/components/SitesBoard.tsx
apps/web/src/components/TaskGrid.tsx
apps/web/src/components/TaskTiming.tsx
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
apps/web/src/pages/logs/SystemLog.tsx
apps/web/src/pages/settings/FormTemplates.tsx'
found=$(grep -rlE 'Record<string, ?string> ?= ?\{[^}]*bg-(done|wait|late|open|lock)Bg' apps/web/src --include='*.tsx' --include='*.ts' || true)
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
