## 2026-12-06: due maintenance on the site page (GAP2-13)
**Addition**
- Due preventive-maintenance schedules linked to the site appear on the site page itself (beside the weekly draft), from any register, with the register name on each line. A "Create draft" button saves one draft in the user's name through the existing register-creation route, and the schedule moves to its next due date.
**Security**
- No new table, role or permission key: the existing schedules and creation doors, and nothing is created by a timer. Accompanied by two performance-only migrations: 8614 (a trigram index for the normalised phone number in user-list search, with search-text normalisation) and 8615 (rewriting `auth_local_lookup` with three indexed branches with exactly the same result); contracts 0.15.8614 and 0.15.8615.
