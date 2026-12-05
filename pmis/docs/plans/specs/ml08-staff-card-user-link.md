# ML-08: the staff card and the user account link both ways

Source: deep review area 5, row ML-08 (owner rule: most complete and accurate).

## Design
- Migration 6205 redefines `people_staff_card` (owner pmis_definer, grants unchanged): the card returns `user_id`, the never-purged account whose `users.employee_id` equals the registry `employee_id` (unique key on both sides). Read-only join, no column.
- Privacy decision: `user_id` is returned only when `people_staff_can_admin()` is true (System Admin or all-regions users.edit holder), the same people who open the account pages. Everyone else gets `null`, so the card exposes no account id to other staff. No new permission key.
- Web: the hover card shows an "Open account" link to `/admin/users/<user_id>` when `user_id` is present. The user detail page shows the employee ID as a `PersonTag`, whose hover card is the staff card (link back).
- Contract 0.15.6205 (additive `StaffCard.user_id`).

## Tests
`staff-registry.test.ts` (admin sees the linked id, plain user and no-account get null; exact card body now carries `user_id: null`); web `PersonTagUserLink.test.tsx`.
