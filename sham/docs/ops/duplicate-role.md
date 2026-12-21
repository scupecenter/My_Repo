# Duplicate role and profile

A Duplicate button on each row of Roles and Permission profiles opens the normal create form prefilled from that row: new code (`<code>_copy`), name "Copy of ...", saved as inactive. Saving goes through the existing create call and its server checks, so rights, audit and reason work as for any new role or profile. For a role, inactive, capabilities, dashboard tabs and hidden inbox (System Admin only) follow as one audited patch.
