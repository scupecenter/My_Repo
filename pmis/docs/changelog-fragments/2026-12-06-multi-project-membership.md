# Multi Project membership, picker and switcher preparation

- Added `project_members` behind forced row-level security and seeded active users into the default program project.
- Added full Multi Project settings, off by default: picker after login, switcher visibility, default project, cross-project links and portfolio read-only mode.
- Added the permission-filtered project directory, post-login picker page, switcher component and own-default-project door.
- Project isolation in the signed RLS context remains the next slice; no existing answer changes while disabled.
