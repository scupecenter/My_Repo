# Client read-only portal (spec)

Status: spec first, the code follows in this PR. Builds on guest access (PR #635, migration 0731). Planned migration 0733 if one is needed (rechecked at push time). Off by default.

## What it is
A calm landing page for a guest account: instead of the staff shell, a client sees only a small read-only view of what was shared with it (chosen regions and modules), the end date of the access, and a sign-out.

## Rules
- Only a guest account sees it. A staff user never gets the portal route.
- Data comes from the same read routes the guest already has (the deny-by-default list in `auth/guest-routes.ts`); the portal adds no new data path and no new permission.
- No write, export, download or message control is drawn. Where the staff shell would show one, the portal shows nothing.
- No public link and no sign-in bypass: the guest signs in with a password like every account.
- English and Arabic, RTL, tooltips, keyboard use.

## Build plan
1. Web route `/portal` and a guest-only layout; the sign-in redirect sends a guest there.
2. A small read model over existing endpoints (summary of the shared sites and registers); a new read endpoint only if the existing ones cannot give it, and it is added to the guest route list.
3. Tests: guest sees the portal, staff do not, no write control is rendered, expired guest is signed out.

## Covered / excluded
Covered: view of shared data in the chosen scope. Excluded: everything that writes, exports, downloads or messages.
