## Roles and responsibilities inside execution (K-4, DAY1-18)

### Changed
- One-click access grant (N-045, migration 10600): `POST /access-requests/{id}/grant` grants View on the request's module to a profile and marks the request granted in one step, behind the switch `access_request.one_click_grant` (off by default; System Admin, reason, step-up, If-Match, audited). The grant merges into the profile's current grants through the existing profile path.
- Responsibilities of a role: `GET /roles/{id}/responsibilities` lists the default profile's grants with their modules, screens and owning role; the Roles page shows the view per role. N-052 stays on open #759; N-124 checked against open #1912 (no overlap).
