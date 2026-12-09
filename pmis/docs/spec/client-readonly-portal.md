# Client read-only portal (spec)

Status: built. Builds on guest access (PR #635, migration 0872). No migration and no new endpoint were needed: the portal reads `GET /me` (the GUEST assignment carries the scope and the end date), `GET /regions`, `GET /sites` and `GET /registers`, all already on the guest route list. Off by default (with guest access itself).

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
2. The read model reuses the existing endpoints (`/me`, `/regions`, `/sites`, `/registers`); no new endpoint was needed, so nothing was added to the guest route list.
3. Tests (`pages/Portal.test.tsx`): a guest lands on the portal from `/` and from a staff route, staff never see it, the only button is the sign-out, sign-out works. The expired guest is refused by the session guard (covered by the API tests of #635).

## Covered / excluded
Covered: view of shared data in the chosen scope. Excluded: everything that writes, exports, downloads or messages.
