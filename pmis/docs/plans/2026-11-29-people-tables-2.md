# Standard table on the secondary Users tables (V-5 follow-up)

No migration, no contract change, no permission change. Stacked on `feat/people-tables`.

- **Change**: invitations (`components/InvitationsTab.tsx`, server search keeps `invitations-search`, status filter in the `extra` slot), departments (`pages/Departments.tsx`), email changes, phone changes and deleted users (`pages/Users.tsx`) move to `StandardTable`. Screen keys: `users-invitations`, `users-departments`, `users-email-changes`, `users-phone-changes`, `users-deleted`.
- **Unchanged**: row, status, approve, reject, restore, purge, resend, revoke, edit and toggle test ids; dialogs; endpoints; rights.
- **Settings**: the Display defaults are the existing Settings > Screens > Tables; prefs are kept per person and screen.
- **Tests**: 8 existing people test files pass (120 tests); Playwright `e2e/people-tables-2.spec.ts` (EN/AR).
