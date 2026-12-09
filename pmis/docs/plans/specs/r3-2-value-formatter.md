# R3-2: one value formatter

Web only. No migration, no contract change, no permission, no security setting.

`apps/web/src/lib/format.ts` holds the one place that formats a moment (`fmtMoment`, `fmtMomentDate`, `fmtMomentTime`) and a number (`fmtNum`, `fmtPercent`, `fmtCurrency`). The locale tag and the options are the caller's, so every screen keeps the digits, locale and time zone it already showed. The functions add no rule of their own. The existing `fmtDate` and `fmtDateTime` in `lib/time.ts` are unchanged.

## Rollout (every similar place)
Every raw `toLocaleString`, `toLocaleDateString` and `toLocaleTimeString` call in `apps/web/src` outside `lib/format.ts` and tests goes through it. This re-land converts the 30 date and time calls and the number sites of the earlier work, and the four places the earlier work left or that appeared after it: the Site Master selection sum, the warehouse passed-at moment, the warehouse available quantity, and the register drawer `en-CA` today token. `lib/avatar.ts` keeps `toLocaleUpperCase` (initials, not a value format).

Check: `grep -rn "toLocale\(Date\|Time\)\?String(" apps/web/src` returns only `lib/format.ts` and tests.

## Not in scope
Any change of digits or time zone on a screen. That is its own decision.

## Tests
`lib/format.test.ts` checks the output equals the raw call for the locale and option sets the screens use (default, en, ar, en-GB, ar-LY, ar-LY-u-nu-latn, Africa/Tripoli sets, month and weekday sets) and for numbers. The tests of the touched screens run unchanged.
