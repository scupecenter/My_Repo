# Page help bubble (N-116)

Status (checked against main 2026-12-04): built, code found: `apps/web/src/components/PageHelp.test.tsx`.

- A small ? beside every page title (the shared `PageHeader`) opens a bubble with three short lines made from the title: what the page is, how to find things on it (search and filters), and where its settings are (the gear) or, when the page has no gear, the hover-hint tip.
- A page may pass its own lines (`help`, up to three) instead of the generic ones. English and Arabic.
- No setting, no API, no migration. Nothing is stored or sent.
- Tests: `components/PageHelp.test.tsx`.
