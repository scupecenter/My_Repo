# AH-71 group (b): grid power gets the procurement link and the multi-purchase-request machinery of optical fiber

Date: 2026-12-05. Base: main `2e65a94696`. Contract: 0.15.4179. Migrations: 4176, 4178, 4179.
Review source: `registers-best-practice-review-2026-12-05.md` §2.7 (G-B09–G-B14) and §4.5 (GAP-3).

## What was already carried (not built here)

| Item | Carrier (open PR) | Verdict |
|---|---|---|
| G-B12 (grid-power derive rules read the link) | #2773, migration 4169 (`gecol_read_from_order`): the two gecol derive rules get `link_field: "procurement_record_id"`, `site_fallback: true`, and `gecol.pr_no` / `contractor` become derived. #2986 (migration 5072) sets the same two rules. | COVERED — do not duplicate. #2773's base is stale; re-check its merge state at merge time. |
| G-B09 (seed `link_triggers`) + G-B10 (seed `register_link_fills`) | #2075, migration 4380: seeds both tables, all OFF (hlc approval date → procurement; gecol installation finish → procurement). | COVERED — do not duplicate. Note: #2075's hlc rule copies `hlc_approval_date`, itself a derived field on hlc; the migration inserts directly, bypassing `link_trigger_save` validation. |
| G-B10 (approval fills) | #2992, migration 5122: seeds delivery + invoice link fills, all OFF. | COVERED — do not duplicate. Known open item in its body: the 0772 trigger writes only a target order still in `entry`, and these links require an APPROVED order, so the rules do not fire while the order is approved — an owner decision, not built here. |
| Link auto-fill overlap | #2771 (migrations 4164–4167) covers link health / link-derive / auto-read / autofill rules. Its 4166/4167 files contain zero `link_triggers` inserts; 4167 says the approval-fill engine (0772) "stays seeded empty". | Does NOT cover G-B09/G-B10. |
| Trigger mechanism | #2939 (migration 5068) seeds 16 alert rules, widens `link_trigger_field_type()`, adds `z_link_trigger_on_change`. Its header says seeding `link_triggers` rows is out of scope by design (carrier #2075). | Neighbour, not a carrier. |

## Decisions (owner rules applied)

- **Q56 (owner decision 2026-10-29) is the shape of everything here.** Each team enters its own purchase request in its own register; the GECOL team enters the GECOL purchase request in the GECOL register, and Procurement scope GECOL is refused as `wrong_register` (018). There is NO scope-GECOL procurement set. Every "grid-power-scope procurement set" in the brief is therefore defined as: the named orders (via `gecol_pr_links`), else the single latest approved same-site order (the derive fallback of 362 / #2773).
- **G-B11 (4176):** `reg_gecol_pr(p_site)` = the latest approved, non-voided, non-cancelled Procurement record of the site, of ANY scope, with a non-empty PR number (by `approved_at`, then `pr_date`). `b_reg_gecol_link_pr` rewrites `procurement_record_id` / `pr_no` on every entry write. While no approved order exists the typed values are LEFT untouched — unlike 041 for HLC, which could strip them because `hlc.pr_no` was always derived. The typed Q56 PR number is the GECOL team's own entry and must not be silently erased. `gecol.procurement_record_id` becomes derived (read-only): the form hides it and the save path refuses a typed value (`field_read_only`, Q45).
- **G-B13 (4178):** mirror of 0063 (Q150/Q148) for GECOL, adapted:
  - No scope filter anywhere. The unnamed fallback is the SINGLE latest approved order — NOT every submitted order as HLC does: with no scope, "every submitted same-site order" would make `pr_no` a comma-list of unrelated CW/TE requests and "complete" nearly unreachable.
  - No HLC-approval-date analogue: `gecol_pr_status` has no date columns; complete = at least one request and every named one approved. The view is `{linked_explicitly, complete, required, approved, items, candidates}` (contract `GecolPurchaseRequests`); candidates = every non-voided same-site Procurement record.
  - No `pr_exception` mechanism (no such field for GECOL): the gate has no exception path.
  - The gate fires ONLY while the record names requests AND holds an execution date (`installation_finish`, `aat_acceptance_date`, `power_on_date`). A record that names nothing is never gated: the typed Q56 PR is not gated. Enforced at submit (via the `reg_validate` wrap) and at final approval (`b_gecol_approval_guard`).
  - Ready-notify: `z_proc_gecol_ready_notify` fires ONLY when a current GECOL record in `entry` NAMES the approved Procurement record (via `gecol_pr_links` or the derived `procurement_record_id`, resolved by entity). A site-wide notify on any approval would mislead (most approvals are unrelated CW/TE orders); no scope-keyed notify can exist (Q56); F6 (#2984) deliberately excludes GECOL. Separate trigger, not a patch of `p4b_contractors_on_approved`, so it does not conflict with #2984.
  - `reg_warnings` addition deliberately SKIPPED: keep the PR focused. Follow-up: reviewer warnings for GECOL (`no_approved_gecol_pr` / incomplete named set / not-linked), mirroring the HLC warnings in `reg_warnings_p4c`.
- **G-B14 (4179):** resolution is both halves:
  - The picker already reflects the auto-derived set: the field is hidden in the form (hlc since 0042, gecol from 4178), the save path refuses a typed derived value with a clear `field_read_only` (never silently), and the L1 names requests through the purchase-requests panel, which shows the auto-derived set and lets the L1 choose within it. The drawer also never offers the generic picker for a derived link (`key !== 'hlc' && key !== 'gecol'` guard, same as the hlc precedent).
  - The mechanism adopts a valid explicit pick: on an entry write where `procurement_record_id` CHANGED, if it names a valid Procurement record of the site (scope HLC for hlc, any scope for gecol; non-voided, non-cancelled), the named set becomes exactly that request and the link derives from it. An invalid pick is ignored and the set derives as before. The new-version copy keeps an adopted pick over the inherited set.
  - On INSERT there is no pick to adopt: the field is hidden and the save path refuses a typed derived value, so a pick can only arrive on an entry write of an existing record; the links row could not be written before the parent row exists (FK to `register_records`) in any case. The set-picker panel is the creation-time path.
  - `register_link_options()` is NOT changed: the generic picker is never rendered for a derived field, so changing it would risk the link catalogue screens for zero user-facing gain.
  - Behaviour difference, by design: for HLC an unapproved pick sticks in the set but not in the data (062 still strips `pr_no` / `procurement_record_id` / `hlc_approval_date` and re-adds them only from approved requests); for GECOL the pick stays visible in the data until the set derives (no strip, Q56).

## Migrations

- **4176 `gecol_link_pr`**: `reg_gecol_pr()`, `reg_gecol_link_pr()` + `b_reg_gecol_link_pr` (BEFORE INSERT OR UPDATE), `gecol.procurement_record_id` derived, `tpl_sync_all()`.
- **4178 `gecol_pr_links`**: table `gecol_pr_links` (RLS + grants, mirror of `hlc_pr_links`); `gecol_links_of`, `gecol_pr_set`, `gecol_pr_status`; set-based redefinition of `reg_gecol_link_pr()`; `gecol_pr_links_copy()` + `gecol_pr_links_new_version`; `gecol_set_pr_links()` (max 20, entry only, audited as `gecol_pr_links_set`, error `not_gecol_pr`); `gecol_pr_view()`; `gecol_exec_field()`, `gecol_pr_gate()`, `reg_validate` wrap (`reg_validate_pre_4178`); `gecol_approval_guard()` + `b_gecol_approval_guard`; `proc_gecol_ready_notify()` + `z_proc_gecol_ready_notify`.
- **4179 `hlc_gecol_link_pick`**: adopt-pick block in `reg_hlc_link_pr()` (062 body) and `reg_gecol_link_pr()` (4178 body); copy guard in `hlc_pr_links_copy()` / `gecol_pr_links_copy()`. No new trigger.
- Each migration is byte-identical between `pmis/apps/api/prisma/migrations/NNNN_name/migration.sql` and `pmis/db/sql/NNNN_name.sql`.

## Trigger budget

Four new triggers: `b_reg_gecol_link_pr` (4176), `gecol_pr_links_new_version`, `b_gecol_approval_guard`, `z_proc_gecol_ready_notify` (4178). Budget 49/31/43/32 → **53/33/46/34** (`max_save_trigger_ms` unchanged at 250). Computed by hand from the trigger definitions; the inventory script was not run here (CI verifies). Merge-order caveat: #2939 raises the budget to 50/32/44/33 and #2985 to 52/33/46/34 — whichever merges first, the next one must rebase the budget numbers.

## API / contract / web

- API: `registers.service.ts` returns `purchase_requests` for gecol via `gecol_pr_view(r.id)`; `p4c.service.ts` `setGecolPurchaseRequests` + `p4c.controller.ts` `PUT /registers/gecol/records/{id}/purchase-requests` (If-Match, same `linksSchema` max 20).
- Contract 0.15.4179 (version field NOT bumped, per convention): new path + operation `setGecolPurchaseRequests`, new schema `GecolPurchaseRequests`, `RegisterRecord.purchase_requests` is now `HlcPurchaseRequests | GecolPurchaseRequests`, `## Versions` line. `schema.d.ts` mirrors the generator output by hand.
- Web: `GecolPurchaseRequests` panel in `P4cPanels.tsx` (mirror of the HLC panel, testids `reg-gecol-prs*`, i18n `p4c.gecol_prs_*` + `registers.gecol_pr_approved`, no approval date); rendered in `RegisterDrawer.tsx` for `key === 'gecol'`; `registerForms.ts` hides `gecol.procurement_record_id`; `p4c.ts` `useSetGecolPurchaseRequests`; mocks: `handlers.p4c.ts` PUT gecol handler (error `not_gecol_pr`, no scope check), `p4cData.ts` `gecolPrView` (fallback = latest approved by PR date; the mock has no approval timestamp), `handlers.registers.ts` `toRecord` attaches the view for gecol, `registersData.ts` gecol def gains `procurement_record_id` read-only.

## Tests

- `pmis/apps/api/test/gecol-link-parity.test.ts` (region 7, advisory lock 770101): 4176 derive + preserve-when-none + latest-wins + derive-at-creation; 4178 name-two + derive-as-they-approve, errors (422 `not_gecol_pr`, 412, 403) + new-version copy, submit gate, final-approval gate after a cancel, ready-notify (named → 1 notification; unnamed → none); 4179 adopt for hlc (valid pick sticks, wrong-scope pick ignored) and gecol (valid pick sticks, other-site pick ignored), adopted pick propagates to a new version.
- `pmis/apps/web/src/pages/p4c.test.tsx`: gecol panel shows the latest approved order of the site (seed recId(5) / PR-2026-014) as complete; the L1 names requests on a site with several; a non-procurement pick is refused 422. `isHidden('gecol', 'procurement_record_id')` is true.
- Notes: the API test is written against main + this PR, where `gecol.pr_no` is still typable. If #2773 merges first, `pr_no` becomes derived and the test needs adapting at merge time (the typed `GP-1` assertions). The web test covers the named path only; the approved-fallback path is covered by the API test (the mock cannot approve a record through the UI in this test).

## Merge-order notes

- #2773 (G-B12, migration 4169) and this PR both touch the gecol link: #2773 makes `pr_no`/`contractor` derived and points the derive rules at the link; this PR derives the link itself. They compose (derive rules read the link this PR fills), but if #2773 lands first, the API test's typed-`pr_no` assertions need adapting, and the 4176 "preserve the typed PR" behaviour becomes unreachable for new writes (the field is read-only by then) while staying correct for legacy typed values.
- #2075 (4380) and #2992 (5122) carry G-B09/G-B10; #2939 (5068) and #2985 (5071) / #2986 (5072) are neighbours with their own budget raises (see above). #2985's fix head is `4b59ffdf8` (auditor-verified safe at 9/9); #2986's fix head is `8fd6c6670` (auditor CLEAN, needs 9/9) — both per the auditor's 2026-12-05 15:29 EET results.
- Migration numbers 4176/4178/4179 were verified free against live open PR heads before the build (4174/4175/4177 stay unused — their items are carried by #2075/#2992/#2773). 4170–4173 are claimed by #2774/#2775/#2797 and were not used.
