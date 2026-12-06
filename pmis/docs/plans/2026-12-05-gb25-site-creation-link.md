# G-B25: the site-creation record points at the site it created

Date: 2026-12-05. Owner: Muse. Review: registers best-practice review 2026-12-05, §2.7 (G-B25).

## Problem

Site creation (069:89-91, disabled register — a Matrix-only row) creates sites but declares no link
to the site it creates. The link exists at the data level — `site_drafts.site_id` is set by
`site_create_apply` on L2 approval, with `CHECK (status = 'approved') = (site_id IS NOT NULL)` —
but a reader only ever sees the raw site UUID: the API list/one already returns `site_id`, and
`site_draft_json()` returns the draft row as-is.

## Decision (rule 3)

Link the record to its site where the record actually lives. A `register_links` row plus a
`register_field` — what the gap text asks for — is not buildable here, and building it would be
dead config: a `register_links` target must reference a `register_definitions` row (0409 FK) and
`sites` is not a register; and `site_creation` has no `register_records` rows at all (its records
are `site_drafts`), so a declared field would be inert decoration no read path ever surfaces. So:
- `site_creation_site(p_draft uuid)`: the created site of an approved draft, resolved
  (`{id, site_code, name, name_ar, region_id, overall_status}`), or NULL while the draft is still
  waiting or the site is outside the caller's regions.
- `site_draft_json()` patched in place (the 0407/0409 pattern: idempotent, raises when the anchor
  is gone) so every single-draft response — create, save, submit, decide, discard — carries
  `created_site` next to `site_id`.
- No entry-time validation trigger: the link value is system-set, never typed (`site_create_apply`
  writes `site_id` in the same transaction that creates the site).

## Build

- Migration 4213 (`db/sql/4213_gb25_site_creation_link.sql`, byte-identical prisma mirror).
- Tests: `apps/api/test/gb25-site-creation-link.test.ts` — reader exists; NULL for an unknown draft
  and for a waiting draft; the created site resolved for an approved draft; `site_draft_json`
  carries `created_site` (resolved / null).
- Docs: this plan; changelog fragment `docs/changelog-fragments/2026-12-05-gb25-site-creation-link.md`.

## Out of scope

- A `register_links` row / `register_field` for site creation (not buildable — see Decision).
  Making site creation a `register_records`-backed register so such a declaration could land is a
  bigger build and is left as a follow-up.
- Any change to `site_create_apply`, the draft flow, or the API list/one query (they already return
  `site_id`). No `HANDOVER.md` change.
