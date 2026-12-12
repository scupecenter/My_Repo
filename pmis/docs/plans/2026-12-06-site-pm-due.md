# GAP2-13: due maintenance visible on the site page (2026-12-06)

## Gap
Preventive-maintenance schedules (contract 0.15.161) are register-bound and site-bound: a schedule says "every N weeks/months create a draft in register R for site S". The due panel showed only on the register page. A site team lives on the site page and never opens the maintenance register, so a due service of their own site was invisible where the work happens. Benchmark maintenance tools surface due work where the asset/site is.

## Design (no permission change; bundled performance migrations 8614/8615, contracts 0.15.8614/0.15.8615)
- The existing `PmDuePanel` gains a second scope: `siteId`. On the site page (default section, next to the weekly draft) it lists the due schedules bound to THIS site across all registers, each row naming its register; "Create draft" saves one draft as the caller through the register's own create path (rights, region rules and field rules unchanged) and the schedule moves to its next due date.
- The register scope is untouched; the panel still renders only when something is due (zero noise otherwise).
- Nothing is created by a timer, as before: the panel is a read of the same schedules door plus the existing generate door.

## Tests
- `pages/sitePmDue.test.tsx`: only the due schedules bound to this site show (another site's due schedule does not); the register is named; Create draft empties the panel (the schedule moved on); no due site-bound schedule, no panel.
- Register-scope behavior, PM settings tests, site activity test, i18n guards and eslint pass.

## Bundled performance work (disclosed)
- Migration 8614 (`db/sql/8614_users_phone_trgm.sql`, mirror in prisma migrations): GIN trigram index on `search_norm(phone)`; the users list and deleted-users list normalise `q` with `search_norm` and match `search_user_text(...)` / `search_norm(phone)` so the trigram indexes serve the filter. A `q` that normalises to nothing matches nothing.
- Migration 8615 (`db/sql/8615_auth_local_lookup_fast.sql`, mirror in prisma migrations): `auth_local_lookup` (SECURITY DEFINER) rewritten from the OR form of 0013 into three UNION ALL branches (employee code / e-mail / phone), semantically identical, one indexed equality per branch. Pinned by `apps/api/test/auth-login.test.ts` (identical row for all three identifier shapes; nothing for disabled, deleted or break-glass accounts).
- Test-only: `followup-b-ops.test.ts` drains the start-up daily job in setup (120 s setup timeout).

## Data reset
No new table.
