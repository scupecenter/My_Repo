# GAP2-15: client errors are caught and reported (2026-12-06)

## Gap
The API has a client-error door (POST /client-errors, any signed-in session, rate limited) and the logs screens exist, but the web app never called the door: an uncaught render error blanked the whole app with no trace, and window errors and unhandled rejections vanished silently. Benchmark tools catch crashes at the app boundary and report them.

## Design (no migration, no contract change, no permission change)
- `components/ErrorBoundary.tsx` wraps the app: an uncaught render error shows a recovery card (EN/AR, reload or back to the portal, the message for support) instead of a blank page, and is reported through POST /client-errors.
- `lib/errorReporting.ts` posts fire-and-forget (a failed report never surfaces as its own error) and installs the global hooks (`error`, `unhandledrejection`) from `main.tsx`. The door is rate limited, so the same message goes at most once per 30 seconds.
- The mock mirrors the door (guard only, 202) and exposes `clientErrorsSeen()` for tests.

## Tests
- `components/ErrorBoundary.test.tsx`: a crashing screen shows the recovery card and one report lands; a window error is reported once and a repeat within 30 s is suppressed. Logs screens, i18n guards and eslint pass.

## Data reset
No new table.
