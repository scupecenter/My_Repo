## idm_set_user_status: administrators only (P-L19)

### Security
- The `idm_set_user_status` door no longer accepts the staff-register manager (`people_staff_can_admin`), and returned to whoever holds `users.edit` only (migration 9130).
- Disabling the linked account when an employee is deactivated moved to a separate narrow door, `staff_registry_disable_user`, with the same constraints: register manager, identity confirmation, an inactive register row, and it does not modify their own account.
