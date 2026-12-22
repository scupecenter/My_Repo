## 2026-12-04: access screens: list refresh and error states
**Fix**
- Editing a role (create or edit) used to refresh only the roles list; now it also refreshes the users pages and assignment lists that show the role name and its initial profile.
- The access-requests panel used to disappear silently when reading failed; now it shows the usual error state (403: request access, 501, retry button).
- The profiles list on the "Profiles and permissions" page used to show an empty table while loading or on error; now it shows the usual loading/error state.
**Security**
- No change to permission evaluation or to the contract; no migration.
