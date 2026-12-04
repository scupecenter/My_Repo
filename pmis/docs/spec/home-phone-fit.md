# Home fits a 390 px screen

Status (checked against main 2026-12-04): partly confirmed: the known-findings list in `apps/web/e2e/visual-gate.spec.ts` is empty, as this spec says. The `gx overflow-auto` card class it names was not found by that exact string in `apps/web/src`, so the change may have been renamed.

Layout only, no behavior change. On Home the My Work table sits in a scrolling card (`overflow-auto`). Its hidden screen-reader summary lists (`sr-only`, absolutely positioned) had no positioned ancestor, so the card could not clip them and they widened the page: 584 px of sideways scroll at 390 px. The scrolling cards now carry `relative`, which makes them the containing block, so the card clips and scrolls its own content and the page stays at the screen width.

Applied to every grid card that scrolls (`card gx overflow-auto`): My Work table, Library Archive table, task row table. The `overflow-hidden` grid cards (Site Master lists, register list, display preview) clip their own content and showed no overflow in the 390 px gate, so they are unchanged.

Checked by the screen gate: no sideways scroll and nothing past the edge on Home at 390 px; its Home entry is removed from the known-findings list.
