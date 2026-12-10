# Status menu on register rows (LI-3)

- `StatusMenu` wraps the existing status chip of a register row. With the setting on and at least one of submit, review, approve, reject in `RegisterRecord.allowed_actions`, a click opens a popover with those steps and the state each leads to.
- Each step runs `useRecordOp` (If-Match, optimistic state, rollback); a return opens the existing `RejectDialog` for its note. Void is not in the menu.
- Used in the register table state column (`Register.tsx`) and the wide grid (`RegisterViews.tsx`), so every register has it.
- Migration 1059: ui.features section `status_menu` {`enabled`}, default false. Settings > Screens > Interface, card Status menu.
- Tests: statusMenu.test.tsx, ui-features.test.ts, Playwright status-menu.spec.ts.
