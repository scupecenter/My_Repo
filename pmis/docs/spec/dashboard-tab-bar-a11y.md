# Dashboard tab bar: keyboard pattern and reachable unavailable reason (DB-T)

The dashboard tab bar follows the WAI tabs keyboard pattern, and a tab that is not available explains why on hover and focus. Display only: no table, no migration, no setting.

## Keyboard
- Arrow keys move focus between the shown tabs; in RTL the directions swap. Home and End jump to the first and last tab.
- The focused tab is chosen with Enter or Space (the buttons keep their click), so an arrow pass does not refetch the dashboard.
- Only the active tab is in the tab order (`tabIndex` 0 on the selected tab, -1 on the rest).

## Unavailable tabs
- A tab the caller cannot use is `aria-disabled`, not `disabled`: a disabled button swallows its own `title`, so the reason was never shown. The reason now reads on hover and focus, and the click is guarded instead.
- Unavailable tabs get a not-allowed cursor and reduced opacity.

## Tests
`apps/web/src/pages/dashboardTabsA11y.test.tsx` covers the arrow, Home and End moves in both directions, the RTL swap, the guarded click on an unavailable tab, and the reachable reason.

## Settings
No new setting. Tab availability keeps coming from the existing role and access checks.

## Not covered
Vertical tab lists, a manual activation mode setting, and per-card keyboard shortcuts (tracked separately).
