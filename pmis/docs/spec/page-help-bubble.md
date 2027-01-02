# Page help bubble (N-116)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

- A small ? beside every page title (the shared `PageHeader`) opens a bubble with three short lines made from the title: what the page is, how to find things on it (search and filters), and where its settings are (the gear) or, when the page has no gear, the hover-hint tip.
- A page may pass its own lines (`help`, up to three) instead of the generic ones. English and Arabic.
- No setting, no API, no migration. Nothing is stored or sent.
- Tests: `components/PageHelp.test.tsx`.
