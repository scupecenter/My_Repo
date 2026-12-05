# Standard table on Users and Assignments (V-5)

No migration, no contract change, no permission change.

- **Checked first**: `StandardTable` (search, count, column menu, Layout panel with Display options, CSV export of the view, prefs per user and screen) is the table standard of the site-page tabs and the warehouse. Users and Assignments were hand-made tables. Companies is the Contractors register (already has every layout). Messages is a thread list.
- **Change**: `pages/Users.tsx` (list, search stays server side with the same test id `users-search`; status and role selects and the + Filter tree go to the `extra` slot; invite, new and assign to `primary`) and `pages/Assignments.tsx` (rows, select checkbox, load more). Row test ids, select test ids and every action are unchanged. The Deleted view of Users keeps its own table.
- **Settings**: the Display defaults are the existing Settings > Screens > Tables; screen keys `users` and `assignments` keep their Display and column prefs per person.
- **Tests**: existing people tests (12 files) pass; Playwright `e2e/people-tables.spec.ts` (EN/AR).
- **Not changed**: Messages (a conversation list), Companies (already a register), the other tables inside Users (invitations, email and phone changes, departments, deleted).
