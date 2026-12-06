# DS-4 / E3: one set of choice controls (as-built)

As-built record of draft PR #1861 (branch `feat/e3-chooser-base-r`), written from the code at head 1e09a918b, not from a plan. Where the code and the HANDOVER note disagree, this document follows the code and says so.

## What this branch is

Four stacked pieces of design-system work, all front end, no migration, no contract change:

1. **DS-4 stage 1 - base primitives** (`apps/web/src/components/ui/`): `Button` (priorities primary/secondary/danger/ghost, sizes md/sm, wraps the existing `.btn` classes), `StatusChip` (tones wait/lock/late/open/done/plain over the `.chip` classes and status tokens), `Toolbar` (a labelled `role="toolbar"` flex row with logical spacing; in development it warns when more than one child is `priority="primary"`; `end` content sits at the far end).
2. **DS-4 stage 2a - option controls**: `Switch` (a native checkbox with `role="switch"`, optional label, description line and a "Saved" confirmation via `ui.saved`; visually a toggle, semantically and in tests still the same checkbox), `Input` (wraps `.input`), `Badge` (a small count pill). The HANDOVER entry says the Switch was rolled out to every on/off option in Settings (83 switches on 47 screens) with the security settings screens left untouched, and that checkboxes remain for row selection and approvals.
3. **DS-4 stage 2b (LI-2, LI-4) - the one Chooser** (`apps/web/src/components/ui/Chooser.tsx`): type-ahead filtering over label/search/hint, recents on top (kept in this browser per `recentsKey`, at most 5, under `ui.recent`), option groups, an optional lead (dot, avatar, icon) and badge per option, disabled options, single or multiple choice (multiple shows removable chips with a "+N" / `ui.fewer` expander past `maxChips`, Backspace removes the last chip), "create new" when the caller passes `onCreate` and the typed text is not an existing label, remote mode (`onQuery`, `minQuery`), an inline mode for dialogs, and a footer slot. Keyboard: arrows, Home, End, Enter, Escape, with `aria-activedescendant` on a combobox input. It only draws and reports a choice; what a choice may do stays with the caller. `Combobox` (Data hub) and `PeoplePicker` are re-built as thin callers of it with unchanged test ids and people lookup.
4. **E3 - the one Select** (`apps/web/src/components/Select.tsx`): a 10-line `forwardRef` wrapper that takes every prop of a select element and draws it, and is the single place a raw `select` element is allowed. `apps/web/eslint.config.js` bans `JSXOpeningElement[name.name='select']` everywhere else ("Use the shared Select component (components/Select)..."), next to the existing physical-direction-utilities ban. Searchable pickers stay `Combobox`, `PeoplePicker`, `LabelPicker`, `ScopePicker`.

New i18n keys, EN and AR: `ui.recent`, `ui.create_new`, `ui.fewer`, `ui.saved`.

## Tests

`components/ui/chooser.test.tsx` (filter/group/keyboard pick; chips with "+N" and expand; disabled option, recents, create), `components/ui/stage2.test.tsx`, `components/ui/ui.test.tsx`, `components/Select.test.tsx`.

## Unfinished at this head (verified against the code)

- The HANDOVER entry for E3 says every raw select was converted and "the count stays at 0 outside that component". At head 1e09a918b there were still 37 raw `<select` elements in 22 files, among them `pages/Warehouse.tsx` (2), `pages/DailyPlan.tsx` (3), `components/Comments.tsx` (1) and 14 Settings screens, each an error under the new lint rule. They were converted to the shared `Select` later on this branch (commit f6d3f99ce, with one unused `Switch` import removed in Settings > Calendar); ESLint over `src` is clean from that commit on.
- The stage-2b entry defers data-driven native selects ("246 on 115 screens") to follow-up PRs. The first follow-up is #1862.
- The DS-4 stage-1 entry lists further primitives as later stages (Field, Tabs, Menu, Tooltip and the gradual screen migration).
