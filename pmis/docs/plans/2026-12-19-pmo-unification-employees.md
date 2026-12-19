# PMO unification — staff registry, users and roles (decision 397, item 22)

One central register under PMO; PMO sees all it is allowed, a project sees only its assigned people filtered server- and database-side. PMO staff carry an explicit PMO team instead of none. Acceptance: a person assigned to two projects sees both only; a person on one project sees only that project.

Mandatory linkage is enforced, not only carried (12616): project + plan item + unified request + responsible + due date are all-or-nothing — a database check constraint refuses partial linkage on every write path, the save door (`people_save_staff`) and the API patch schema apply the same rule with a field error, and clearing a linkage means clearing all five together.
