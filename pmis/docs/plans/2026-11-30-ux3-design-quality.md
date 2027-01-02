# UX-3: design-quality system

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Built on what exists: `components/States.tsx` (loading, empty, no results, no permission, error, not available, QueryError, QueryFallback), the Toast with an Undo action, logical (start/end) layout classes.

## What this adds
1. **One state for a failed or pending read.** Ten screens that showed a bare "Loading..." line (which stayed for ever on a 403 or 501) now use `QueryFallback`: Display, Interface, Finance hub, Data hub, Map and Field PWA settings, Warehouse, Site dispatch, Record documents, Field history.
2. **Optimistic update with an Undo notice.** `lib/optimistic.ts` (`optimisticPatch`, `UNDO_MS`): the cached list changes at once and is put back on error. Applied to pinning and unpinning a saved view on the home page: the unpin is instant, a failure restores the pin, and the notice carries Undo for 8 seconds (pin and unpin both).
3. **Design scales and RTL guard in CI.** `lib/designQuality.test.ts` scans the sources: no physical left/right classes (0 today), arbitrary pixel sizes may not grow past 37, and the converted screens may not return to a bare Loading line. `components/states.test.tsx` draws the shared states in English and Arabic with the page direction set.

## Applied gradually
33 more screens still show a bare Loading line (counted by `grep "common.loading')}"`); they move to QueryFallback in follow-up PRs with counts. Pixel-image snapshots are not added: the baselines would have to be created by the CI runner, so the guard is DOM and source based.
