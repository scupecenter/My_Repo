# GAP2-13: due maintenance visible on the site page (2026-12-06)

## Gap
Preventive-maintenance schedules (contract 0.15.161) are register-bound and site-bound: a schedule says "every N weeks/months create a draft in register R for site S". The due panel showed only on the register page. A site team lives on the site page and never opens the maintenance register, so a due service of their own site was invisible where the work happens. Benchmark maintenance tools surface due work where the asset/site is.

## Design (no migration, no contract change, no permission change)
- The existing `PmDuePanel` gains a second scope: `siteId`. On the site page (default section, next to the weekly draft) it lists the due schedules bound to THIS site across all registers, each row naming its register; "Create draft" saves one draft as the caller through the register's own create path (rights, region rules and field rules unchanged) and the schedule moves to its next due date.
- The register scope is untouched; the panel still renders only when something is due (zero noise otherwise).
- Nothing is created by a timer, as before: the panel is a read of the same schedules door plus the existing generate door.

## Tests
- `pages/sitePmDue.test.tsx`: only the due schedules bound to this site show (another site's due schedule does not); the register is named; Create draft empties the panel (the schedule moved on); no due site-bound schedule, no panel.
- Register-scope behavior, PM settings tests, site activity test, i18n guards and eslint pass.

## Data reset
No new table.
