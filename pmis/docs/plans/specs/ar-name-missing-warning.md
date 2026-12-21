# Warning when the Arabic name is missing (G2)

No migration, no table, no grant, no API or contract change. Web only (EN and AR strings).

Change: in Settings > Register columns, a short notice (`regcols.ar_missing`) shows under the Arabic field of the column dialog (create and edit), the register rename dialog and the section dialog while the English name is filled and the Arabic one is empty. It never blocks a save: the Arabic name stays optional and Arabic screens fall back to the English name, as today.

Reuses: the existing dialogs and their fields, the `role="status"` notice style of the dialog hints, the EN and AR string files. No new mechanism.

Tests: `arMissingWarning.test.tsx` (shows when only the English name is typed, hides once the Arabic one is typed).
