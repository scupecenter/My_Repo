# U-02 step 1: one pending-decisions list over the request tables

Scope: complete, safest, nothing lost, full Settings. Step 1 is read only and needs no table.

## What it is
- `pending_decisions(p_kinds text[], p_limit int)` (migration 4385, mirrored in `db/sql`): one shape (kind, ref, title, requester, requested_at, door) over eight request kinds. SECURITY DEFINER because most of the tables are definer-only, but each kind is read through the door that already exists for it, so the gate is exactly that door's gate. A kind the caller may not read is skipped, never an error.
- `GET /me/pending-decisions` (contract 0.15.4385): items oldest first plus counts per kind. `limit` caps each kind.
- Web: the Requests tab link in Approvals (with the count), the page `/approvals/requests` (kind chips, age, an Open link to the kind's own screen), and a Requests chip on the dashboard approvals card when the count is above zero.

| kind | read through | decided on |
|---|---|---|
| email_change | idm_email_change_list('pending') | /admin/users |
| phone_change | idm_phone_change_list('pending') | /admin/users |
| access_request | access_requests_list('open') | /admin/profiles |
| structure_proposal | admin_structure_proposals_json(NULL, 'pending') | /admin/settings/registers/structure |
| link_trigger | link_trigger_proposals_json('open') | /link-proposals |
| data_reset | data_reset_require_admin(false), status requested | /admin/settings/data/reset |
| site_draft | status in_approval, not from a batch, site_new_may and site_new_holds of its region (as site_draft_decide) | /sites/new/:id |
| library_form_template | lib_require_config(), status draft | /library/forms |

## Not in step 1, and why
- Import batch decisions: the holders are decided per row inside the import service, so a SQL list would either over-show or copy that logic. Left to a follow-up that adds the kind from the import service.
- Task delay periods: a period is added or voided; it has no pending state, so there is nothing to wait for.
- Step 2 (a decision_requests table with a kind registry) stays later and optional, as in the proposal.

## Safety
Nothing is decided or changed. No new table, RLS policy, permission key or role. EXECUTE: `pending_decisions(text[],integer)` to pmis_definer and pmis_app, revoked from PUBLIC. A failure of one kind's door hides that kind only (the list still answers).

## Failures are not hidden
A kind whose gate denies the caller (insufficient_privilege or the door's own RAISE EXCEPTION) is skipped. Any other error in a kind's read is logged (RAISE WARNING with the kind, SQLERRM and SQLSTATE) and the function returns one row for that kind with `unavailable = true`; the API returns those kinds in `unavailable[]` and the page shows "source unavailable" for them. Every row carries `total`, the true count of that kind's open rows (not capped by `limit`); the API `counts` come from it.
