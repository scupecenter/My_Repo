# R2-13 / SL-5 (m191) - Settings bundle export and import

Status: draft. No migration, no contract change. Web only.

One JSON file of the whole-object settings, exported from and imported back into the system, with a diff before anything is written.

## How it works

- The **export** reads the existing `GET` settings endpoints and writes one JSON bundle.
- The **import** shows the diff between the bundle and the current values, then writes through the existing `PUT` endpoints, each with its own If-Match, reason, step-up and audit row. No permission, validation or audit logic is duplicated.

## What the bundle covers

Every settings endpoint whose GET returns one whole document that the matching PUT takes back (the catalogue lives in `apps/web/src/lib/settingsBundle.ts` as `BUNDLE_ENTRIES`, each entry naming its GET/PUT paths, its Settings screen, and the value keys that travel).

**Left out on purpose:** row-based settings (holidays, weight sets, SLA rule sets, alert rules, register columns and lists, document types), the workflow editor, anything on the Security tab, the identity and its images, the sign-in page background images (their text settings travel, the images do not), the data reset, and personal per-user choices.

## Out of scope

- New settings endpoints or fields.
- Partial or field-level merging beyond the whole-document PUTs.
