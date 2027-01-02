## 2026-12-04: Settings screens: missing error states
**Fixed**
- The "Lists" screen in Settings showed an empty table when reading failed; it now shows the usual error state with retry.
- The "Other reminders" card disappeared entirely during loading or when its two reads failed; it now shows the usual loading/error state.
- The "Custom widgets" screen showed a blank page during loading or on error; it now shows the usual state.
**Security**
- No change to permission evaluation or to the contract; no migration.
