# P1 Users & Roles: five stacked rows become two

Status (checked against main 2026-12-09): 6 of 6 points executed, 0 open.


Row 1 is the tab strip: Users, Roles and profiles, Groups, Delegation, Responsibility Matrix, Assignments, Departments, Invitations (caret menu: Email changes, Phone changes), Online now. Row 2 is the toolbar (search, Status, Roles, + Filter, count, Invite, New user, Assign roles).

- Deleted is now a Status filter value (it shows the deleted list; restore and purge unchanged).
- Departments, Invitations, Email changes, Phone changes are `/admin/users?view=departments|invitations|email_changes|phone_changes`. Old `?email_changes` / `?phone_changes` links still work. Routes and permissions are unchanged (Online: `manage_users`; changes: users.edit for all regions).
- The duplicate "Users" heading and the Users/Assignments second row are gone; Assignments is a tab. Permission profiles keep their small row under Roles.
- Test ids: `users-tab-departments|invitations|online` and `users-tab-email_changes|phone_changes` are kept (now in the strip). `users-tab-active` is `people-tab-users`; `users-tab-deleted` is the `users-filter-status` value `deleted`.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Row 1 tab strip: Users, Roles, Groups, Delegation, Responsibility Matrix, Assignments, Departments, Invitations (caret: Email changes, Phone changes), Online now | components/PeopleAdmin.tsx tab strip (people-tabs, users-tab-departments, invitations) |
| 2 | Row 2 toolbar (search, Status, Roles, Filter, count, Invite, New user, Assign roles) | pages/Users.tsx; tests phase3b.test.tsx and peopleMerge.test.tsx use users-filter-status |
| 3 | Deleted is a Status filter value; restore and purge unchanged | Users.tsx; users-filter-status test usage |
| 4 | Departments, Invitations, Email changes, Phone changes as /admin/users?view=...; old ?email_changes links still work | Users.tsx lines 201 and 205 |
| 5 | Duplicate Users heading and second row removed; Assignments is a tab | PeopleAdmin.tsx people-tab-assignments |
| 6 | Test ids kept (users-tab-*, people-tab-users) | PeopleAdmin.tsx; peopleMerge.test.tsx |
