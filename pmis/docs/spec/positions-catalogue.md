# Positions catalogue (decision 362)

34 positions = the 20 existing roles unchanged + 14 new (Executive Sponsor, Steering
Chair/Member, Key User, Key Supplier, Project Assurance, PMO Manager/Analyst/Coordinator,
Risk & Change Manager, Project Planner, Cost Controller, Quality Manager, HSE Manager).
Planning is separate from cost control and quality is separate from health, safety and
environment. Acceptance and procurement/contracts managers are not seeded: the five
existing counterparts already cover them (HOTO Engineer, TE Team Lead and CW Site Engineers
for acceptance/handover; Project Procurement Team and Project Support for procurement).
Project Manager and Project Support already existed and are not duplicated.

12 permission profiles = the 10 existing + `governance_approver` + `assurance_reviewer`.
Level 1 is data entry (`entry` assignment level / data-entry profiles); level 2 is
review/approve/reject (approvals engine). `comment` and `recommend` are independent
actions (migration 12310) and never approve. Assurance has no approve and no entry.

Seeded positions default to no regions and no modules (least privilege): a System Admin
explicitly sets a position's default scope in Settings before it flows to any assignment
or registration, and registration refuses while no default scope is set.
Registration: local creation with `role_id` binds the user to the position atomically
(`idm_create_local_user_with_position`) with the position's default profile/regions/
modules; invitations already carry assignments atomically. Permissions are edited from
Settings (existing role/profile editors); impact preview (`GET /roles/{id}/impact`,
`GET /permission-profiles/{id}/impact`) precedes safe delete (`DELETE`, refused while
referenced) or disable. Existing assignments never change silently; seeding is
ON CONFLICT DO NOTHING and grants are written only for newly created profiles.

Dashboard: committee/PMO positions open all tabs within their permissions; CW/TE team
leads open only their part unless an admin already chose their tabs. Assignment
region/module scope still limits the data itself.
