# Register screens: error-state test backfill

Web tests only; no API, contract, migration or behaviour change. `apps/web/src/pages/registerErrorStates.test.tsx` covers the register screens' failure paths that had no test:

- Register list load failure: the shared error state with retry shows; the retry reloads the rows.
- Register definitions load failure: the page says "Something went wrong." (role alert) instead of redirecting.
- Full record page (decision V5) for a record that cannot be read: "This record or register was not found." instead of a hanging spinner.
- Save (create) failure: an error toast and nothing typed is lost.
- Edit against a stale version (412): an error toast and the form keeps the edited values.

Already covered elsewhere (not repeated): 422 field mapping and 409 duplicate (registersRealShapes), 412 on a layout save and 404 (registerLayouts), 422 on the import settings (registerStreamAsync), links-panel states (#2576).
