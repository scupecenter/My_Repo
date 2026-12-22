## Project visibility scope (P-M11, row-security side)

### Security
- The read policy of the `projects` table is now restricted: only its members and the system admin see the project, instead of allowing every signed-in user.
- Direct write rights on `projects` and `project_members` were withdrawn from the application role `pmis_app` in `app_grants.sql`. The project picker, the switcher, and portfolio aggregation read through SECURITY DEFINER functions, so nothing changes for the user.
