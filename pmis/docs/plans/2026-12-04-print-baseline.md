# PRINT-LAYOUTS: baseline print rules for every screen

Status: built. CSS only plus a test; no migration, no contract change, no behaviour change on screen.

Audit result: the app already has self-printing sheets (dashboard card, assignment letter, site sheet, QR sheet, report sheets). A plain Ctrl+P on any other screen
still printed screen chrome, cut wide tables at their scroll box, split rows and cards across pages and followed the dark theme.

Fix (`styles/index.css`, one `@media print` block): hide the bottom tab bar, skip link, Settings bar and toast area (and anything marked `.no-print`);
open `overflow-*` boxes; repeat table headers per page; keep a row or card whole; headings stay with their text; dark ink on white with colours kept.
The existing sheets keep their own rules (they are more specific).

Tests: `styles/printBaseline.test.ts` (rules present, and the elements they name exist).
