# Dashboard skeleton loading (FINAL-D5, part)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

While the first answer of `GET /dashboard` is on its way, the page shows a skeleton (header, tabs, four key number blocks, two card blocks) instead of an empty page full of dashes. It is a busy status region (`aria-busy`, a screen reader text), has no link or button, and its motion stops for people who ask for reduced motion (`motion-safe`). When the answer fails, the existing error state shows as before. A refetch with data already on screen keeps the page.

## Status of the other D5 parts (checked on main)
- Dark look: the dashboard uses the theme tokens; the screen gate (DS-8) walks it in dark. Nothing missing.
- Print: the dashboard has print rules (`page-dashboard`, one card printed alone, notes). Nothing missing.
- Role views: each role chooses the dashboard tabs it opens (contract 0.15.80, set in Roles), the admin chooses the cards of each tab (Settings, Screens, Dashboard) and people arrange their own cards (0.15.585). Nothing is missing for a per-role dashboard at tab level.
- Scheduled PDF or e-mail of the executive page: PR #792 (executive weekly pack through the scheduled export) and the Report Center PRs.
- Read-only client view: PR #661 (guest tier, spec first).
No permission change in this PR.
