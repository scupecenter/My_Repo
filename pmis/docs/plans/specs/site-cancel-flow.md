# Site cancellation flow: approval warning, task marker, same Site ID after cancellation

Scope: SC-1, SC-2, same Site ID after cancellation, and the change-Site-ID door. One build, two migrations: 1503 (SC-1 + SC-2), 1504 (same Site ID + change Site ID). Contract history lines 0.15.4070 / 0.15.4071; line 4 stays.

## What exists today (code check 2026-12-01)

- `sites.site_code` is a hard `@unique` over every row, cancelled and merged included. Adding a site whose ID a cancelled site holds is rejected by the database.
- Cancel/restore exists: an approved Change Control of type Cancellation sets `overall_status = 'cancelled'` and stores `previous_overall_status`; withdrawing it restores the earlier status (061), audited `site_cancelled` / `site_cancellation_withdrawn`, and trigger `z_site_status_uncancel` (121) re-derives the status. A withdrawal is allowed for any reason.
- The Site ID never changes by design: `site_admin_edit` (087) answers field error `immutable` on `identity/site_code` ("The Site ID never changes.").
- Merge exists (822/823): preview + `admin_merge_sites`, System Admin only, the duplicate is hidden (`is_active = false`, `merged_into_site_id`), never deleted, counts audited.
- Readers for SC-1: `site_linked_records(site)` (650, granted to `pmis_app`).
- The task lists and the workflow code have no notion of a cancelled site today.

## SC-1 - warning while a Cancellation is approved (display only)

When a Change Control of type Cancellation for a site is opened for approval or submitted, the screen shows the open linked work of that site: open tasks, open issues/snags, and open register records with a count per register. Display only: nothing is blocked, no unlink action. Built with the existing readers (`site_linked_records`, task and issue counts). If those readers do not cover a needed count, the fallback is one new read function - exact shape below, needs the grant pass before any SQL.

## SC-2 - automatic 'site cancelled' marker on open tasks

Open tasks of a cancelled site show a 'site cancelled' marker and drop out of the engineers' lists. Derived live from `sites.overall_status` - no stored copy - so withdrawing the cancellation reverts marker and lists by itself. EN/AR.

## Same Site ID after cancellation (1504)

- Uniqueness becomes partial: unique among non-cancelled sites only. The hard unique constraint on `sites.site_code` is replaced by a partial unique index `WHERE overall_status <> 'cancelled'`. **This changes an existing constraint - flagged for the owner pass; it is the only non-additive line of this spec.** Merged (hidden) duplicates keep holding their Site ID; only cancelled rows release it.
- Adding a site (draft 069, master create 154, bulk 073, master import) with a Site ID a cancelled site holds is allowed and shows the note "a cancelled site with this Site ID exists". Never a block.
- Restoring (withdrawing the Cancellation) while an ACTIVE site holds the same Site ID: the withdrawal is refused with a warning and the options - change the Site ID of the site being restored (below), or leave it cancelled. The partial index makes this refusal a hard rule, the warning makes it clear before the attempt.
- Change Site ID (new, the missing path Ahmed asked about): `site_admin_change_code(site, seen, new_code, reason)` - System Admin with a step-up, audited before/after in the same admin-override style as 087, reversible only as a second change. The new code is validated like a creation code and must be unique among non-cancelled sites. Link integrity: every FK uses `site_id` (uuid), so links survive; text copies of the code (list views, exports, register search) read from the `sites` row. A Settings option/permission "edit Site ID" gates the screen, **default OFF** (permission change goes through the owner).

## New DB functions and grants (spec only until the owner pass says yes)

1. `site_cancel_impact(p_site uuid) RETURNS jsonb` - only if `site_linked_records` plus existing counts do not cover SC-1: open task count, open snag/issue count, per-register open record counts. SECURITY DEFINER, `search_path = pg_catalog, public, pg_temp`, PUBLIC revoked, `GRANT EXECUTE ON FUNCTION site_cancel_impact(uuid) TO pmis_app`.
2. `site_admin_change_code(p_site uuid, p_seen timestamptz, p_new_code text, p_reason text) RETURNS jsonb` - as above, with the 087 audit pattern. PUBLIC revoked, `GRANT EXECUTE ... TO pmis_app`.
3. Partial index `sites_site_code_active_key ON sites (site_code) WHERE overall_status <> 'cancelled'` replacing constraint `sites_site_code_key`.
4. No new role, no change to existing grants beyond the two EXECUTE lines; the Settings permission "edit Site ID" is a new permission key seeded OFF for every role.

## Out of scope

No change to the merge flow, no automatic unlinking, no deletion of cancelled sites, no bulk restore.

## Tests

- SC-1: the approval screen of a Cancellation shows the open-work counts of the site; a site with no open work shows an explicit empty state; EN/AR.
- SC-2: cancelling a site marks its open tasks and removes them from the engineers' lists; withdrawing restores both without any stored state; an approved task is untouched; EN/AR.
- Same Site ID: create over a cancelled code succeeds with the note; create over an active code still fails; restore over an active same code is refused with the warning; changing the Site ID frees the restore; the audit holds both changes; permission OFF hides the path everywhere; EN/AR.

## Decision 2026-12-03 (same Site ID and Change Site ID)
- The partial unique index, `site_admin_change_code` and the edit-Site-ID right go ahead.
- The capability is flexible and controlled from Settings, not hard-coded: the right `sites.edit_site_code` is a delegable right listed in Settings, Delegations (EN and AR labels). It is granted to nobody by default, so the Change Site ID path is hidden everywhere until a System Admin grants it there, and it can be taken back the same way. The database door checks the grant directly, so a System Admin needs it too.
- Where a change of behaviour exists, the default is off or neutral: no existing site, create path or restore changes until the right is granted and used.

