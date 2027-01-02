# Plan: progress-calculation standards (PR #458)

Status: in progress. One PR, one branch `feat/progress-standards`, contract label 0.15.269, migrations 0540+ in order, one commit per proposal, tests per proposal, docs EN+AR in the same PR. Owner decisions came from the project owner on 2026-11-27 and were relayed in chat. Merge order, deploy and main stay with the owner: the PR opens as a draft and merges only at a real 8/8 in an owner-granted window. No dependency changes; CHANGELOG.md untouched.

Carrier check (2026-12-04, against main and open PR heads): the pull request this tracked, #458, is merged. Treat this file as the record of that work.

## Commits (all pushed)

- [DONE] 0540 register / level-of-effort ground work.
- [DONE] 0541 draft calibrated weight set v2 (A4 25→20, A6 12→15, A7 13→15; every activity totals 100; a draft is never auto-published).
- [DONE] 0542 task estimated man-days / planned duration and the suggested weight.
- [DONE] 0543 partial credit (off by default; GET/PUT /settings/partial-credit).
- [DONE] 0544 warehouse-linked central equipment.
- [DONE] 0545 per-region forecast date + the full contract pass (`86805046`).
- [DONE] 0546 Arabic name backfill for the 45 items + the weight freeze narrowed to allow name-only changes on a published set (`2f1d0c48`).
- [DONE] 0547 the B11 split: draft workflow v2 with B12 (Internal AC/DC → 4.3) and B16 (Site internal fiber → 4.5) after B9, feeding MS3, with the B11 SLA; B9/B11/B12/B16 apply to every site; migration carry-over of an approved B11 into B12/B16 with the same date and an audit line (`bac4f805`).
- [DONE] 0548 the milestone and phase-gate date rule for v2+ sites: a milestone's date is the date of its last linked task, set automatically (Site RFI/MS4 included); a phase gate takes the milestone's date and nothing else; conditions and Change Control suspensions decide open/blocked but never move the date; version 1 sites and historical dates untouched (`ca28ca2c`).
- [DONE] 0549 the owner-approved Arabic names of the 45 items, on the published and the draft set (`f8e277e6`).
- [DONE] API + contract + web for the date rule: `is_milestone_task` and `workflow_version` on TaskSummary, and the drawer's actual date is read-only with a hint on a v2+ milestone task (`35610e8c`).
- [DONE] Docs EN+AR (this note and rules.md §6.1).
- [DONE] 0590 merge compatibility with 0552 (main, #471): in migration-number order the 0552 in-place replace of weight_set_errors runs after 0540/0544 and would drop their register and warehouse blocks, and its method whitelist does not know warehouse; 0590 extends the whitelist and re-applies both blocks, idempotently, so deployed databases that already applied 0552 change nothing.
- [DONE] 0591 doc_live_spec dedupe: 0547's version-2 copy of document placements left two active placement rows for tasks placed on both sides of a split stage; 0591 keeps one placement per task (verified: A2 one placement, B9 keeps [B8,B9]).

## What stayed manual

- NMS ×3 (3.8, 6.6, 7.7), Pilot (6.1) and HLD (1.3): no existing workflow task or register key to link, so they stay manual central items.
- Training (8.1) stays manual by decision.

## Out of scope

- Site-complexity weighting factor: approved by the owner 2026-11-28 (derived/automatic only) and built on branch `feat/site-complexity-weighting` (migration 0593), so no longer out of scope of the engine.
- DAY1-16b: the clamp [0.25, 4] of the coefficient is now the setting `dashboard.site_complexity_clamp` (migration 9371, contract 0.15.9371), editable next to the switch in Settings > Dashboard; defaults unchanged.
- Settings gap 1 from the review: built 2026-12-03 (migration 4682, contract 0.15.4682) — Settings > Dashboard gains the switch for `dashboard.site_complexity_weighting` (default on, reason, If-Match, audited).
- Old-version sites: frozen on workflow v1 everywhere above.

## Tests

- `test/b11-split.test.ts` (7): the v2 draft structure and SLA, applicability, the weight links (4.3 = [B11,B12], 4.5 = [B11,B16]; B12 moves only 4.3, B16 only 4.5), both sets total 100, the migration carry-over.
- `test/milestone-autodate.test.ts` (7): the typed date is overridden by the last linked task's date; a pending linked task leaves the date alone; Site RFI takes the latest of civil works, CW PAC and Grid Power with Optical Fiber skipped when not required; a submit needs no typed date; the gate keeps the milestone date against a later condition; a suspension blocks but never shifts; version 1 keeps today's behavior exactly.
- `test/name-ar-corrections.test.ts` (2): every one of the 45 items carries exactly the approved Arabic name on both sets; the approval is audited.

---

## Plan note (PR #458)

One branch `feat/progress-standards`, migrations 0540+ in order, one commit per proposal, and tests with every commit. Merging stays with the owner, only at a complete 8/8.

- **The Arabic names of the 45 items:** the owner approved them in full (1.3 "General Design (HLD)", 1.4 "Detailed Technical Design per Site (LLD)", 1.2 "Approval of the Site Layout and Tower Analysis Report (Layout/STA/ST)", 4.1 "Site Adaptation Items (Adaption)", 5.2 "Materials on Site (MOS)", 5.4 "Hardware Installation Document (HWID)", 7.1 "Independent Site Test (EIR) for Each System", 7.3 "Site Inspection Visit (SSV)", 4.6 "Fiber Optic Link (Optical Fiber)", 5.1 "Approval of the Material Delivery Note (DN) for TE Works", 5.3 "TE Installation Items", "Preliminary" acceptance for PAC/PAT, 3.7 "Router", 3.9 "Core Network Server (Core Server)", 4.5 "Site Fiber Optics", 6.5 "On-Air"; 2.1 and 8.1 as they are; the 3.2–3.4 equipment in the owner's wording). The Latin abbreviation goes at the end of the name in parentheses. Names are edited from the draft weight-set editor.
- **The B11 split (draft workflow v2):** B11 for the adaptation items (4.1) only; B12 "Internal Electrical Works" for 4.3 and B16 "Site Fiber Optics" for 4.5 after B9 like B11, feeding MS3 with the same service-level agreement (4–8 working days from CW MOS Actual (AZ)). All four of B9/B11/B12/B16 apply to every site. A site with an approved B11 gets B12 and B16 approved for it with the same date and an audit entry; a running B11 leaves them open. Version 1 sites are frozen.
- **Milestone and gate dates (version 2 and later):** a milestone's date = the date of its last linked task, calculated automatically and never typed manually, and site readiness for installation (Site RFI/MS4) is like the other milestones: its linked tasks are the civil works (MS3), the civil-works preliminary acceptance (B13), Grid Power (C2) and the fiber link (C4) when the site requires it, and the latest of them decides. The gate takes the milestone date only; the conditions (permits, tasks, date fields with an offset) and the suspensions in Change Control control opening/blocking and never move the date. Version 1 sites stay on today's behavior literally and no historical date is rewritten. Milestones have no weight and no duration (titles only).
- **Staying manual:** the three NMS items, Pilot and HLD (no workflow task and no existing register links them), and training is manual by decision.
- The site-complexity weighting factor: approved by the owner on 2026-11-28 (derived/automatic only) and built on branch `feat/site-complexity-weighting` (migration 0593). The first settings gap is built by the settings-UI agent in its own PR.
