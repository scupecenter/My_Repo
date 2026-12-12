# Plan: keyboard flow (E10)

1. `formKeys.ts`: one handler for forms and pages (Enter moves to the next field, Ctrl+Enter and Ctrl+S press the save button already on screen).
2. `FormDialog`, `InlinePanel` and `InlineCell` use it; a cell moves down on Enter.
3. `ShortcutsHelp` and the English and Arabic wording list the keys.
4. Tests: `formKeys.test.tsx`.
5. Not in this change: any save path, permission or API. The key only presses the same button a click would.
