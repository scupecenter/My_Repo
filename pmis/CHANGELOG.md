# Workspace — Changelog (CHANGELOG)

Every change to decisions, specifications, the database, the contract (API), the design, or the forms is added here, **newest at the top**.
Headings used: **Decisions** · **Added** · **Changed** · **Security** · **Open**.
The binding reference for delivery rules is `docs/adr/0018-delivery-process.md` and `../CONTRIBUTING.md`; this file recounts when and why they changed.



## 2026-12-26 02:00 EET: Descriptive files refreshed to main ec45bf60f835 (ledger total 186, Master decision 613)
**Changed**
- **Current state (2026-12-26 02:00 EET):** `main` is `ec45bf60f835` before this descriptive-files refresh. The product name is ALM — Asset Lifecycle Management (ALM); the repository description and topics already carry ALM. The ledger total is 186 = executed and uploaded 186 + remaining Coding 0, with 0 dropped and nothing deferred or awaiting a decision (Master decision 613, read back difference/duplication/loss 0/0/0). The intended open carriers for the newest scope are 11 only: 8 O&M (#4464, #4466, #4481, #4472, #4463, #4462, #4482, #4476), 1 ALM rename (#4483) and 2 Programs (#4487 core/security, #4484 dashboard/Portfolio/escalation); all are open, unmerged and blocked awaiting exact-head checks — uploaded is not merged, green or operationally accepted. Duplicate carriers were folded into these survivors and closed with zero-loss proof, including Programs duplicate #4486 folded into #4487. The dynamic O&M positions and `om.*` settings keys are implemented in code inside #4466 and #4463, not documentation only. Wave 1 merges include #4442, #4456 and #4455; #4417 remains open. `main` is not proven green: at this read its 13 head checks are 4 success, 3 failure (Merge gate (exact-head, ancestors, migrations, hot files), Structurizr/C4 model and drift check, Knip + jscpd + Spectral (shrink-only ratchet gate)), 4 pending and 2 skipped. Branch protection measured live: exactly the 8 required checks, `strict=false`, `enforce_admins=false`; #4428 activates `enforce_admins` only after `main` is proven 0 failure and 0 pending, with read-back and direct-push refusal proof; #3497 merges absolutely last. The canonical Master record remains the source of truth for item ownership and status.
- All current descriptive repository files were re-checked: the eight core files above plus the C4 model README and the Site Master migration guide were updated directly on `main`, in English, with no pull request; the remaining current customer, operations, reference, application and tool documents already carry the ALM name, and dated historical plans, specifications, audits, ADRs and changelog fragments keep their original dates and content.
**Open**
- Exact-head checks, audit PASS and sequential merging of the 11 intended carriers, proof that `main` is 0 failure and 0 pending, then #4428 `enforce_admins` activation with read-back; #3497 merges absolutely last.

## 2026-12-26 01:30 EET: Descriptive files refreshed to main 49e8f2d3c07f (ledger total 186, Master decision 610)
**Changed**
- **Current state (2026-12-26 01:30 EET):** `main` is `49e8f2d3c07f` before this descriptive-files refresh. The product name is ALM — Asset Lifecycle Management (ALM); the repository description and topics already carry ALM. The ledger total is 186 = executed and uploaded 186 + remaining Coding 0, with 0 dropped and nothing deferred or awaiting a decision (Master decision 610, read back difference/duplication/loss 0/0/0). The intended open carriers for the newest scope are 11 only: 8 O&M (#4464, #4466, #4481, #4472, #4463, #4462, #4482, #4476), 1 ALM rename (#4483) and 2 Programs (#4487 core/security, #4484 dashboard/Portfolio/escalation); all are open, unmerged and blocked awaiting exact-head checks — uploaded is not merged, green or operationally accepted. Duplicate carriers were folded into these survivors and closed with zero-loss proof, including Programs duplicate #4486 folded into #4487. Wave 1 merges include #4442, #4456 and #4455; #4417 remains open. `main` is not proven green: at this read its 29 head checks are 14 success, 4 failure (RLS coverage (heavy), Structurizr/C4 model and drift check, Knip + jscpd + Spectral (shrink-only ratchet gate), Merge gate (exact-head, ancestors, migrations, hot files)), 2 skipped and 9 pending. Branch protection measured live: exactly the 8 required checks, `strict=false`, `enforce_admins=false`; #4428 activates `enforce_admins` only after `main` is proven 0 failure and 0 pending, with read-back and direct-push refusal proof; #3497 merges absolutely last. The canonical Master record remains the source of truth for item ownership and status.
- The eight descriptive repository files (`README.md`, `ARCHITECTURE.md`, `pmis/HANDOVER.md`, `pmis/docs/STATUS.md`, this changelog, `CONTRIBUTING.md`, `.github/BRANCH_PROTECTION.md` and `pmis/docs/README.md`) were updated directly on `main` with this delta only, in English, with no pull request; dated historical entries below keep their original dates and content.
**Open**
- Exact-head checks, audit PASS and sequential merging of the 11 intended carriers, proof that `main` is 0 failure and 0 pending, then #4428 `enforce_admins` activation with read-back; #3497 merges absolutely last.

## 2026-12-25 15:13 EET: Descriptive files refreshed to main 79504871c8c3 (ledger total 173, Master decisions 588-591)
**Changed**
- Ledger total 173 with 0 dropped (Master decisions 588-591). Migration numbers 999993/999994 stay with #2836; #4449 renumbered to 999996 (head `4cf1adb1cdc7`, open and unmerged) and #4452 renumbered to 999997 (head `92585241fb3f`, open and unmerged). Open heads: #4440 `196de9f50fe1`, #4439 `ad396c6c5394`, #4417 `0f7e6038d0f7`. #3103 is closed and not merged. The last complete Drive code copy is `My_Repo-2026-12-25-14-14.tar.gz`, uploaded on 2026-12-25 at 14:14 EET, 368408507 bytes, 9534 refs, `main` snapshot `65ffa1652afa`, https://drive.google.com/file/d/1faDyATU02TWaocWS5kjk7PagwqRzRfvI/view?usp=drivesdk.
- The eight descriptive repository files (`README.md`, `ARCHITECTURE.md`, `pmis/HANDOVER.md`, `pmis/docs/STATUS.md`, this changelog, `CONTRIBUTING.md`, `.github/BRANCH_PROTECTION.md` and `pmis/docs/README.md`) were updated directly on `main` with this delta only, in English, with no pull request; dated historical entries below keep their original dates and content.
**Open**
- `main` `79504871c8c3` is red and not declared green: 19 head check runs reported so far = 2 success, 2 failure (Knip + jscpd + Spectral (shrink-only ratchet gate) and Structurizr/C4 model and drift check), 2 skipped, 13 pending (measured 2026-12-25 15:13 EET); repair carrier #4453 is open with no baseline raised and no gate weakened; `enforce_admins=false` until `main` is proven green (0 failure, 0 pending), when #4428 (items 15/28) activates it with read-back; #3497 merges absolutely last.

## 2026-12-25 15:06 EET: Ledger total 173 (Master decision 591); descriptive files refreshed to main 69ec9ff328cd
**Changed**
- **Current state (2026-12-25 15:06 EET):** `main` is `69ec9ff328cd` (the descriptive-files refresh committed directly on `main` at 15:01 EET on top of `65ffa1652afa`) after merge #4303 (Jira single carrier, merged 2026-12-25 14:12:53 EET), preceded the same day by #4405 (governance roles seed, merged 12:47:49 EET) and #4441 (main quality-gates repair). Since the 2026-12-24 17:32 EET snapshot, merged pull requests also include #4380, #4427, #4058, #4330, #1812, #4406, #4426, #4423, #4431, #4268 (AI/Ask governance: hard `can_execute=false`, single Ask engine, `portfolio_id`) and #4272 (ERP union). The agreed ledger total is 173 with 0 dropped (Master decision 591): items 150-156 are the governed AI actions system carried by open #4442; items 157-161 are the five review gap fixes in their own carriers (#4413, #4440, #4408, #4417 and merge preparation), audit PASS is confirmed for 0 of the 5; items 162-169 are executed and uploaded in open carriers #4444-#4452 (gap items 164-169 implemented and uploaded, unmerged) (change-control loop #4444/#4447, project founding/orchestration chain #4450/#4451, payment milestone linked to contract/PO/IPC #4451/#4452, meeting actions to tasks and the handover chain #4449/#4446, and critical NCR/Snag to Corrective Work Order to QA_ASSURANCE escalation #4445/#4448), with duplicate carriers resolved by folding unique diffs into the survivor and closing only on 100% no-loss proof; items 170-173 are recorded in the canonical Master record under decision 591 and are not claimed merged, green or operationally accepted here. Decisions recorded 2026-12-25 14:47 EET: migration numbers 999993 and 999994 stay with #2836 (grid_power/optical_fiber forward fixes), so #4449 and #4452 renumber their migrations, SQL mirrors and reservations before merging; items explicitly declared DEFERRED in the Master remain deferred to their stage, neither dropped nor reserved; merging continues one carrier at a time in the recorded sequence, on exact-head 8/8 required checks and audit PASS; #4428 (`enforce_admins` activation, items 15/28) runs only after `main` is proven green (0 failure, 0 pending), followed by protection read-back and direct-push refusal proof; and #3497 (the `pmis/` to `sham/` rename) merges absolutely last. `main` head checks measured live on 2026-12-25: 19 runs reported so far = 4 success, 2 failure, 2 skipped, 11 pending; the failures so far are Installer scripts (syntax and shellcheck) and Merge gate, so `main` is red and is not declared green; the open repair carrier is #4453, with no baseline raised and no gate weakened. Branch protection measured live on 2026-12-25: exactly the 8 required contexts, `strict=false`, conversation resolution required, force-push and branch deletion forbidden, and `enforce_admins=false`. Other open carriers include #4440 (capability registry), #4439 (register fold 45/45 and Settings doors), #4412 -> #4413 -> #4415 (contractor/vendor portal stack), #4408 (mobile role companion), #4417 (support centre and updater), #4404 (Project Board), #4425 (automation engine priority and Cross-Control), #4429 (six-digit migration numbers), #4443 (CI sharding) and #2836 (generic grid_power/optical_fiber registers). Checking, merging and operational acceptance continue separately in parallel; uploaded is not merged, green-main or operationally accepted. The last complete Drive code copy is `My_Repo-2026-12-25-14-14.tar.gz`, uploaded on 2026-12-25 at 14:14 EET. The canonical Master record remains the source of truth for item ownership and status.
- The descriptive repository files (`README.md`, `ARCHITECTURE.md`, `pmis/HANDOVER.md`, `pmis/docs/STATUS.md`, this changelog, `CONTRIBUTING.md`, `.github/BRANCH_PROTECTION.md` and `pmis/docs/README.md`) were updated directly on `main` to this state, in English, with no pull request; dated historical entries below keep their original dates and content.
**Open**
- `main` is red (2 failed, 11 pending head checks reported so far at 15:06 EET) until repair carrier #4453 and the recorded merge sequence prove 0 failure and 0 pending; audit PASS is confirmed 0/5 for items 157-161; gap items 164-169 are implemented and uploaded, unmerged; #4449/#4452 renumber off 999993/999994 (held by #2836) before merging; `enforce_admins=false` until `main` is proven green, when #4428 (items 15/28) activates it with read-back; #3497 merges absolutely last.

## 2026-12-25 14:56 EET: Ledger total 165 (items 162-169, Master decision 587); #4405 and #4303 merged, descriptive files refreshed to main 65ffa1652afa
**Changed**
- **Current state (2026-12-25 14:56 EET):** `main` is `65ffa1652afa` after merge #4303 (Jira single carrier, merged 2026-12-25 14:12:53 EET), preceded the same day by #4405 (governance roles seed, merged 12:47:49 EET) and #4441 (main quality-gates repair). Since the 2026-12-24 17:32 EET snapshot, merged pull requests also include #4380, #4427, #4058, #4330, #1812, #4406, #4426, #4423, #4431, #4268 (AI/Ask governance: hard `can_execute=false`, single Ask engine, `portfolio_id`) and #4272 (ERP union). The agreed ledger total is 165 with 0 dropped (Master decision 587): items 150-156 are the governed AI actions system carried by open #4442; items 157-161 are the five review gap fixes in their own carriers (#4413, #4440, #4408, #4417 and merge preparation), not yet proven PASS; items 162-169 are the eight newest agreed items, executed and uploaded in open carriers #4444-#4452 (change-control loop #4444/#4447, project founding/orchestration chain #4450/#4451, payment milestone linked to contract/PO/IPC #4451/#4452, meeting actions to tasks and the handover chain #4449/#4446, and critical NCR/Snag to Corrective Work Order to QA_ASSURANCE escalation #4445/#4448), with duplicate carriers resolved by folding unique diffs into the survivor and closing only on 100% no-loss proof. Decisions recorded 2026-12-25 14:47 EET: migration numbers 999993 and 999994 stay with #2836 (grid_power/optical_fiber forward fixes), so #4449 and #4452 renumber their migrations, SQL mirrors and reservations before merging; items explicitly declared DEFERRED in the Master remain deferred to their stage, neither dropped nor reserved; merging continues one carrier at a time in the recorded sequence, on exact-head 8/8 required checks and audit PASS; #4428 (`enforce_admins` activation, items 15/28) runs only after `main` is proven green (0 failure, 0 pending), followed by protection read-back and direct-push refusal proof; and #3497 (the `pmis/` to `sham/` rename) merges absolutely last. `main` head checks measured live on 2026-12-25: 23 runs = 14 success, 4 failure, 3 skipped, 2 pending (Web and API); the failures are Knip/jscpd/Spectral, Structurizr/C4 drift, Dependency graph and Merge gate, so `main` is red and is not declared green; the open repair carrier is #4453, with no baseline raised and no gate weakened. Branch protection measured live on 2026-12-25: exactly the 8 required contexts, `strict=false`, conversation resolution required, force-push and branch deletion forbidden, and `enforce_admins=false`. Other open carriers include #4440 (capability registry), #4439 (register fold 45/45 and Settings doors), #4412 -> #4413 -> #4415 (contractor/vendor portal stack), #4408 (mobile role companion), #4417 (support centre and updater), #4404 (Project Board), #4425 (automation engine priority and Cross-Control), #4429 (six-digit migration numbers), #4443 (CI sharding) and #2836 (generic grid_power/optical_fiber registers). Checking, merging and operational acceptance continue separately in parallel; uploaded is not merged, green-main or operationally accepted. The last proven complete Drive code copy is the 2026-12-24 17:37 EET copy; no newer Drive copy is claimed in this update. The canonical Master record remains the source of truth for item ownership and status.
- The descriptive repository files (`README.md`, `ARCHITECTURE.md`, `pmis/HANDOVER.md`, `pmis/docs/STATUS.md`, this changelog, `CONTRIBUTING.md`, `.github/BRANCH_PROTECTION.md` and `pmis/docs/README.md`) were updated directly on `main` to this state, in English, with no pull request; dated historical entries, plans and archive snapshots keep their original dates and content, and no baseline was raised and no gate weakened.
**Open**
- `main` is red (4 failed, 2 pending head checks) until repair carrier #4453 and the recorded merge sequence prove 0 failure and 0 pending; #4449/#4452 renumber off 999993/999994 (held by #2836) before merging, #4428 `enforce_admins` activation follows only that green proof, and #3497 merges absolutely last.

## 2026-12-25: Ledger total 157 (AI actions 150-156, gap fixes 157-161); #4441 merged, descriptive files refreshed to main 3c56e2ce451e
**Changed**
- **Current state (2026-12-25):** `main` is `3c56e2ce451e` after merge #4441 (main quality-gates repair, merged on 16/16 checks including the required 8/8 on its exact head). Since the 2026-12-24 17:32 EET snapshot, merged pull requests include #4380, #4427, #4058, #4330, #1812, #4406, #4426, #4423, #4431, #4268 (AI/Ask governance: hard `can_execute=false`, single Ask engine, `portfolio_id`), #4272 (ERP union) and #4441. The agreed ledger total is 157 with 0 dropped (Master decisions 582-583): items 150-156 are the governed AI actions system (confirm-to-run and low-risk auto, kill switch off by default, execution only through the independent proposal executor) carried by open #4442; items 157-161 are the five review gap fixes (contractor portal isolation in #4413, capability-registry gate on every Ask door in #4440, server-decided mobile role in #4408, unique-diff fold and host link in #4417, and merge preparation), executed and uploaded in their own carriers with negative tests, not yet proven PASS. Checking, merging and operational acceptance continue separately in parallel; uploaded is not merged, green-main or operationally accepted. `main` head checks measured live on 2026-12-25: 22 runs = 18 success, 0 failure, 1 skipped, 3 pending (Web, API and the mobile iOS build); `main` is not declared green until 0 failure and 0 pending are proven. Branch protection measured live on 2026-12-25: exactly the 8 required contexts, `strict=false`, conversation resolution required, force-push and branch deletion forbidden, and `enforce_admins=false`; `enforce_admins=true` is enabled once only after `main` is proven green, then read back with direct-push refusal proven (items 15/28, carrier #4428). Open carriers include #4442 (governed AI actions), #4440 (capability registry), #4439 (register fold 45/45 and Settings doors), #4412 -> #4413 -> #4415 (contractor/vendor portal stack), #4408 (mobile role companion), #4417 (support centre and updater), #4404 (Project Board), #4405 (governance roles), #4425 (automation engine priority and Cross-Control), #4428 (enforce_admins activation) and #4429 (six-digit migration numbers). Merging continues one carrier at a time on exact-head 8/8 required checks and audit PASS, duplicates close only after the survivor merges and unique diffs are moved with 100% no-loss proof, and #3497 (the `pmis/` to `sham/` rename) merges absolutely last. The canonical Master record remains the source of truth for item ownership and status.
- The descriptive repository files (`README.md`, `ARCHITECTURE.md`, `pmis/HANDOVER.md`, `pmis/docs/STATUS.md`, this changelog, `CONTRIBUTING.md`, `.github/BRANCH_PROTECTION.md` and `pmis/docs/README.md`) were refreshed in full to this state; dated historical entries keep their dates and content.
**Open**
- Items 157-161 are not yet proven PASS; `main` is not declared green until its head checks prove 0 failure and 0 pending, and `enforce_admins=true` follows only after that proof.

## 2026-12-25: Coding executed and uploaded (ledger total 145); descriptive files refreshed to main ed327165baab
**Changed**
- **Current state (2026-12-25):** `main` is `ed327165baab` after merge #4431 (architecture gates inventory recount after #4426/#4423). Since the 2026-12-24 17:32 EET snapshot, 16 pull requests have merged on `main`: #4401 (Authority & Tolerance Matrix), #4396 (Relationship & Trigger Impact View), #4395 (E2E business simulation), #4402 (PMO Command Center and proposal-only Assistant templates), #4399 (architecture snapshot recount), #4397 (Event Coverage Registry), #4403 (link-trigger proposal loop), #4380 (automation reliability OPS-01..05), #4427 (main quality-gates repair), #4058 (SSO/SCIM completion: Entra OIDC, SAML, SCIM test/verify, single logout), #4330 (Push activation and mail API providers Resend/SendGrid/Mailgun), #1812 (Slack unification), #4406 (register centralization items 52-68: field assignments, isolation, lifecycle, de-mix), #4426 (UI/UX unification items 140-149), #4423 (What-If scenarios: save, compare, approve, apply) and #4431. The agreed ledger total is 145 and its Coding is executed and uploaded; checking, merging and operational acceptance continue separately in parallel, and uploaded is not merged, green-main or operationally accepted. `main` is red on its head check runs (29 runs: 25 success, 1 skipped, 3 failure): `SonarQube Community (temporary in-job server, ratchet gate)`, `Structurizr/C4 model and drift check` and `Knip + jscpd + Spectral (shrink-only ratchet gate)`; none of the 3 failures is one of the 8 required branch-protection contexts, and each red gate is a repair item to fix without weakening the gate or raising its baseline. Branch protection measured live on 2026-12-25: exactly the 8 required contexts, `strict=false`, required approving reviews 0, conversation resolution required, force-push and branch deletion forbidden, and `enforce_admins=false`; `enforce_admins=true` is enabled only after `main` is proven green (items 15/28 activation, open carrier #4428). Open pull requests measured live on 2026-12-25: 2486, with 0 drafts; open carriers include #4404 (Project Board), #4405 (governance roles), #4268 (AI/Ask governance), #4303 (Jira single carrier), #4272 (ERP union), #4408 (mobile companion), #4425 (automation engine priority and Cross-Control), #4424 (diagram regeneration), #4428 (enforce_admins activation) and #4429 (six-digit migration numbers in the reservation and merge gates). Merging continues one carrier at a time on exact-head 8/8 required checks and audit, duplicates close only on 100% proof, and #3497 (the `pmis/` to `sham/` rename) merges absolutely last. The canonical Master record remains the source of truth for item ownership and status.
- The descriptive repository files (`README.md`, `ARCHITECTURE.md`, `pmis/HANDOVER.md`, `pmis/docs/STATUS.md`, this changelog, `CONTRIBUTING.md`, `.github/BRANCH_PROTECTION.md` and `pmis/docs/README.md`) were updated directly on `main` to this state, in English, with no pull request. Dated plans, specs, changelog fragments, ADRs and archive snapshots keep their original dates and content; generated architecture diagrams and the generated relations-map appendix were not hand-edited and stay with their generator and CI regeneration.
**Open**
- `main` is red on 3 non-required gates (SonarQube ratchet, Structurizr/C4 drift, Knip + jscpd + Spectral ratchet); each is repaired without weakening the gate or raising its baseline. `enforce_admins=true` activation (items 15/28) waits for a proven-green `main`.

## 2026-12-24 17:32 EET: Register centralization uploaded; descriptive files and Drive copy refreshed
**Changed**
- **Current state (2026-12-24 17:32 EET):** `main` is `15df5b43fa2e` after merges #4398 (settings-key matrix and rollback, 15:04 EET), #4302 (SharePoint/OneDrive, 16:25 EET), #4400 (Zero-Code Starters, 16:41 EET) and #4394 (the six automation items, 16:54 EET). Open ready carriers include #4395 (E2E Business Simulation), #4396 (Relationship & Trigger Impact View), #4397 (Event Coverage Registry), #4399 (architecture/diagrams repair), #4401 (Authority & Tolerance Matrix), #4402 (PMO Command Center/Assistant), #4403 (link-trigger proposal loop), #4404 (Project Board, 10 items), #4405 (governance roles and Project Assurance) and #4406 (register centralization items 52-68, 17 of 17 uploaded; exact-head checks and merge still pending). Master is updated through decision 549, with items 52-68 registered and read back 0/0/0. Uploaded is not merged, green-main or operationally accepted; merging continues one carrier at a time on exact-head 8/8 checks and audit, duplicates close only on 100% proof, #3497 merges absolutely last, and `enforce_admins=true` is enabled only after `main` is proven green with a narrow diagram-bot bypass or generation PR/Merge Queue route. The canonical Master record remains the source of truth for item ownership and status.
- The descriptive repository files (`README.md`, `ARCHITECTURE.md`, `pmis/HANDOVER.md`, `pmis/docs/STATUS.md` and this changelog) were updated directly on `main` to this state; dated plans, specs, changelog fragments and archive snapshots keep their original dates and content, and open carriers keep their own dated fragments until they merge.

## 2026-12-24: Main-red repairs and connector activation merged; six automation items and 11-item list registered
**Changed**
- **Current state (2026-12-24):** Merged on `main` `d50d95fb9783`: #4391 (db grants), #4390 and #4392 (main-red repairs) and #4320 (connector activation framework). Open: #4393 (Spectral warnings, merges first), #4394 (the six automation items: dynamic `RETRYABLE_CODES` with retry test and `job_runs` heartbeat, `approval_link_base` derived from `APP_PUBLIC_URL`, connector `last_seen_at`, activation-readiness screen with Activate all, automation-suite dispatch completion, `lastNightlyKey` moved to the database). The 11-item review list is registered in Master decisions 532-537; of it, the 4 new-coding items are the priority (Event Coverage Registry, Relationship & Trigger Impact View, settings-key matrix audit, E2E Business Simulation), executed complete with full features and settings and verified item by item before review. Merge order after #4393/#4394: #4380, #4268, #4303, #4272, #4302, #1812, #4330, #4066, #4058, duplicates closed only on 100% proof, #3497 absolutely last. `enforce_admins=true` is re-enabled once `main` is green, with a narrow bypass for the diagram bot (#4389). Live tests, ASVS 3, load and penetration testing run at the end of the work, after merging completes and the version is frozen, not now. The canonical Master record remains the source of truth for item ownership and status.
- The descriptive repository files (`README.md`, `ARCHITECTURE.md`, `pmis/HANDOVER.md`, `pmis/docs/STATUS.md` and this changelog) were updated directly on `main` to this state; dated plans, specs, changelog fragments and archive snapshots keep their original dates and content, and open carriers keep their own dated fragments until they merge.

## 2026-12-23: Coding complete and uploaded, 34 of 34
**Changed**
- Coding is complete and uploaded for **34 of 34** coding items, with 0 remaining by the coding/uploaded criterion. Checking, merging and operational acceptance continue separately in parallel; coding-complete and uploaded is not merged and is not operationally accepted.
- The descriptive repository files (`README.md`, `ARCHITECTURE.md`, `pmis/HANDOVER.md`, `pmis/docs/STATUS.md` and this changelog) were updated directly on `main` to this state, with the architecture counts recounted from `main` `b3c5b6349e3bc55088306d1835cd6f81359a6ec9`; no feature was removed and no entry was duplicated.

## 2026-12-22: SonarQube gate restored and register perspectives merged
**Changed**
- The 68 SonarQube issues (9 bugs + 59 code smells) that failed the SonarQube ratchet gate on `main` were fixed without changing any rule or raising any baseline and merged in #4083, with the gate green on its exact head. The register two-perspectives carrier #4068 merged the same day (main `43d31161ba63`).
- Duplicate carrier #3265 was closed documented as an empty shell (0 files, 0 lines against `main`); #2306 remains the sole carrier of the company-contacts notice and attachments work.
- Pull requests verified live at this entry: 4084 total, 1428 merged, 2311 open, 345 closed unmerged, 0 drafts. Checking, repair, merging and operational acceptance continue separately; nothing here is claimed operationally accepted.

## 2026-12-21: Security and architecture-audit scope executed and pushed
**Decisions**
- The former agreed scope 118 closed 118 executed and 0 remaining, closed by merge with #4060. The current agreed scope is 54: 8 security items plus 46 architecture-audit items, 54 executed and pushed in their carriers and 0 remaining by the coding/pushed criterion. Executed and pushed is not merged and not operationally accepted; checking, repair, merging and operational acceptance continue separately, by priority, on exact heads.
- The Steering Committee is a separate layer above the PMO and decides only above its delegation. All registers live in the PMO layer as the single source of truth and appear inside each project filtered to that project's data and permissions; Site Hub, its lists and Dismantle are perspectives on the same source, never a second register, and Site Hub standard lists are defined from scratch inside the system with no Excel seed.
- One SSO stack (#4058) replaces the competing implementations; the unique items were moved into it and the competitors closed after line-by-line containment proof. Calendar ownership is #3884, with #3847 closed as fully duplicated in it.
- The `pmis/` to `sham/` rename (#3497) is coded and pushed and merges absolutely last, after every carrier still editing inside `pmis/`, rebuilt over the final `main` if `main` moves first.
**Security**
- Secure payment settings, password policy, session security, account recovery and lock, security headers with empty-default CORS, a unified security/audit log and a production-mode guard are executed and pushed in their carriers with complete settings; signed system-generated Excel templates and webhook timestamp/nonce replay protection likewise. None of this is claimed merged or operationally accepted here.

## 2026-12-11: PMO foundation (9643–9646)
**Added**
- Unified Project Management Office foundation: the projects table with sites linked to the project, a single portfolio model with membership at enforced levels (executive/office/delivery) and an actual membership filter determining what each user sees, the strategic layer above the portfolio with strategic fit and a single rebalancing and termination path, a shared metrics dictionary with a reference date and calculation time, benefit-to-objective linking with a documented measurement source, contractor existence and freshness checks, an alerts bar, an export dialog, settings interfaces for export, customisation and reports, a single settings page linking the seven scattered settings pages without moving any code, and site lists for each region with a back link to /pmo, a recorded rounding-deviation limit and a live matching check. The projects board shows any number of projects with no fixed limit, and readings are calculated directly from the data with no hand-written number.
**Security**
- Readings are restricted by portfolio membership in SQL; writes require the `admin.settings` permission, a reason and If-Match where the row is versioned, and are audited. No deletion of anything; no live activation of any channel; no key or secret in the code.

## 2026-12-04 (field trips test dates)
Test-only fix: the field trips row points test depended on a fixed date window (1-3 December 2026) that expired with time, so every CI failed after midnight; the window is now in December 2027. No change to any behaviour.
The field trips plan points test no longer depends on a fixed date that turns red with time. Test-only change.

## 2026-12-03: One-click grant of view (N-045G)
**Added**
- On the permission requests board, a "Grant view" button (shown for a request that specifies a unit): it adds view on that unit to the single active profile the permission requester already holds, through the same profile-editing path used in "Approve" (verification step, reason, audit), then records the decision with that profile. If the requester does not hold exactly one active profile, the dialog asks to use "Approve" and choose the profile. The same button appears on the suggested profile in the "Units that cannot be opened" alert.
- The profile is shared: everyone who holds it receives the view, and the dialog states that before execution.
**Security**
- No change to permission evaluation and no new tables, columns or keys; no migration and no change to the contract.

## 2026-12-03: CI timeout sixty minutes

### Changed
- `timeout-minutes` was raised from 45 to 60 for the API and Web jobs in `.github/workflows/ci.yml`. CI configuration only, with no effect on the product.

## 2026-12-02 (www authenticate)
- Every 401 response now carries the WWW-Authenticate: Bearer challenge header (RFC 9110), so API clients and the business intelligence feed know they must send a bearer token, and the contract documents it.

## 2026-12-02 (Settings): Scheduling

**Added**
- A new page in Settings, Data, "Scheduling" (admin only): the hour of each nightly job, namely the daily job (default 02:00), storage cleanup (03:00), malware rescan (04:00) and log integrity check (03:00).
- A "Run now" button for each job, with a stated reason. It is recorded in the audit log, and the run appears in Logs, Job runs.
- The default hours are the previous hours, so nothing changes until a value is saved. Timer schedules change immediately on saving.
- Intervals remain in code, and job enablement keys remain in Logs, Job runs.
- No new table, permission key or role.

## 2026-12-02: Unifying the names of SQL copies matching migrations
**Changed**
- Renamed `db/sql/1154_dependent_register_links.sql` to `1155_dependent_register_links.sql`, `db/sql/1166_level_engine_overview.sql` to `1167_level_engine_overview.sql` and `db/sql/759_expiry_radar_screen.sql` to `760_expiry_radar_screen.sql` so the name matches the migration number. Updated the header line in files 1155 and 1167 and their migrations (comment only, the executable text did not change); the 0760 pair carries no mirror line, so it was limited to renaming, and every pair is still byte-for-byte identical (cmp). Added a merge-time check step to `docs/ops/deploy-and-migrations.md`.

## 2026-12-02 (Settings): File and export limits

**Added**
- A new page in Settings, Data, "File and export limits" (admin only): maximum company file size (default 25 MB), maximum number of items in a media export (1000), connection minutes (5), and maximum number of rows in financial controls (200).
- The defaults are the previous values, so nothing changes until a value is saved. Every change requires a reason and is recorded in the audit log.
- Import limits from the server environment appear read-only. Security limits remain in Settings, Security, Limits.
- No new table, permission key or role.

## 2026-12-02: Earned value on budget items
**Added**
- Earned value: site items in the budget show progress, earned value, cost performance index and estimate at completion. Contract 0.15.594, with no migration.

## 2026-12-01 (Organisation): Moving the workbook generator from the repository root to project tools (C-05, item 1)
**Organisation**
- The `build/` folder (the Python files that created the first Site Master workbook) was moved to `pmis/tools/workbook-generator/` so the repository root remains for top-level documents and the `pmis/` folder only. The files import each other by name, so they are moved as a single unit.
- The two references in the rebuild decisions document were updated.
- No change to anything that runs: no file outside the folder imports it.
**Open**
- None.

## Warranty and defects period: default months by contractor and scope (GR-4)

### Decisions
- Decision 4: the months are by scope type and contractor from Settings. The period starts at PAC and ends at FAC. The scope is a scope flag from Settings > Workflow, and the contractor is a company from the contractors register.

### Added
- In Settings > Registers > Contractors: a table of default warranty months (contractor, scope, months) with reason and audit line.
- When creating a new warranty record, the months field is prefilled from the table after choosing the site and contractor, and it can be changed. Priority: contractor and scope, then scope, then contractor, then nothing.

### Changed
- The table is empty by default and fills nothing. No change to permissions.

## 2026-12-01 (Added): Warehouse item expiry date and an alert before it (migration 1367)
**Added**
- A warehouse item now has an optional "Expiry date" field, shown in the item form and in the items list in Arabic and English, recorded in the audit log and retrievable from the item record.
- The expiry radar sends an in-app notification to holders of the warehouse matrix row thirty days, fourteen days and seven days in advance, once per item, date and stage. Inactive items, elapsed dates and items with no date notify no one.
- The notification is for alerting only, and changes no stock, item or date. No new table, no new endpoint and no change to permissions.
**Open**
- Automatic creation of a note (Snag) from a failed test or a non-conformance report (NCR) is options in the specification document only, and has not been implemented pending the owner's decision.

## 2026-12-01 (LS-2 B7): Weekly status update teams are a list from Settings

**Changed**
- The weekly status update team became a list in Settings > Registers > Lists instead of the two fixed values in code (civil works and TE): teams are managed from the screen (adding a new team without a system update), and the label, order and colour are editable.
- A disabled team keeps its updates, which remain readable and filterable.
- No change to health states (on track, at risk, stalled) or to permissions.

## Status badges: one component for all lists (WH-25)

### Added
- A single status badge component that takes its colour from the status type (open, waiting, finished, late, locked).
- Suggesting a type from the status name (such as "Approved" is finished). It appears as a suggestion only and is not applied automatically.

### Changed
- Register and archive views use the new component. Colours and texts are as they are. No change to permissions or the database.

## 2026-12-01 (A11Y): Scroll regions in SLA settings
**Fix**
- The SLA tasks table and the SLA rules table became a keyboard-accessible scroll region with a name, so the accessibility check passes on the phone in Arabic in dark mode. No change to behaviour.

## 2026-12-01 (Added): Comparing two sites side by side (migration 1494)
**Added**
- A new "Compare" tab on the site page showing a second site you choose beside the current site: status, current stage, tasks (applicable, approved, open, late and worst delay) and the number of days in each stage with the difference.
- Read-only: no new table and no change to permissions. The user is shown only the sites covered by their regions.

## 2026-12-01 (L7): Early warning before saving in the requests form
**Added**
- While writing a purchase or dismantling order, the form shows the conflicts it will face later (team and scope, contract, expired licence). It is a warning only and does not prevent saving.

## 2026-12-01 (Added): Linking a supplier return to the supplier party and prefilling the return draft (migration 1517)
**Added**
- In the supplier return (RMA) form, an optional "Supplier party" field chosen from the list of active supplier parties; the supplier text is filled with its name if empty and remains editable.
- When the item is chosen, the form is prefilled from the last "Return to supplier" issue from quarantine for this item (quantity and movement) and from the supplier of the last return of the item, without writing anything before saving.
- A new optional column, with no change to permissions and no new table.

## 2026-12-01 (Repository): Deleting the agent definitions folder

**Change**
- The hidden folder at the repository root that held the agent definitions, the security review command, and the Playwright script and its configuration was deleted, because it is specific to development tools and is not used by the code or CI checks.
- The `playwright` entry was deleted from the tools configuration file, and the search-tool entries remained.
- Four lines in HANDOVER and README_AR that pointed to the folder were corrected.

## 2026-12-01 (Improvement): Reducing the number of triggers on registration records to the prescribed limit (migration 1369)
**Improvement**
- The number of triggers running when saving a record was 52, and became 49 as in the prescribed limit, without raising the limit: three triggers were merged into the adjacent triggers with the same name, same event, same condition and same execution order.
- Merged: automatic column numbering, vehicle-issue and advance notifications for a field trip, and the Optical Fiber data readiness notification when approving a procurement record.
- No change to the behaviour of any of them, and no new table and no change to permissions.
**Open**
- None.

## 2026-12-01 (Added): Pinning registers and sites follows you on every device
**Added**
- The sites and registers you pin were saved in this browser only; now they are saved in your profile, so they appear on every device you sign in from.
- The browser keeps the name and path of what you saw and the "changed since last opening" point as they are; a pin this browser has not seen appears by name from reading the site directly.
- Old local pins move to the profile once at the first opening. The maximum is 20 pins, as it is.
- Works in Arabic and English and right-to-left. No new table and no new permission.
**Open**
- Unpinning from all devices with one button has not been implemented.

## 2026-12-01 (Added): Pinning dashboard cards
**Added**
- A star on every dashboard card pins it in your own list, so it stays with you on every device.
- A "Pinned cards" bar on the dashboard page shows what you pinned, and from it you order the cards and unpin them.
- The bar is a card like the rest of the cards: its order and hiding are from the dashboard settings for each tab. The maximum is 20 pins, as it is.
- Works in Arabic and English and right-to-left. No new table and no new permission.
**Open**
- Pinning reports outside the dashboard has not been implemented; there is no general reports screen yet.

## 2026-12-01 (Added): Escalation of unread notifications for reporting only (migration 1008)
**Decisions**
- Escalation is for reporting only inside the app, with pending approvals first. The default target is the person's manager, or holders of a specified role.
**Added**
- A card in Settings > Alerts: a list of steps (notification type, hours, manager or role, number of steps). The list is empty by default, i.e. disabled. Saving requires a reason and is recorded in the audit.
- Escalation reaches only an active person whose role includes the record's region and unit, by the same rule as service level agreement escalation.
- No record, assignment or permission changes, and no email is sent.

## 2026-12-01 (Added): Personal choice of digest frequency (migration 1007)
**Added**
- An option in "My notifications" for each person: the daily and weekly digest (as it is now), or daily only, or weekly only, or no digests.
- The default keeps the current behaviour as it is. Mandatory notifications and the approval digest are unaffected.
- The person saves it for themselves, with no new endpoint and no change to permissions.

## 2026-12-01 (L2): Suggested links for empty fields
**Added**
- When a link field is left empty in the record form, the form suggests up to three closest records (exact number, then contains, then same site, then newest) and fills the field with one click. Nothing is saved before the user presses.

## 2026-12-01 (Added): Personal labels on tasks and document slots (migration 1446)
**Added**
- Personal coloured labels, which were for sites and register records only, now work on tasks and on document slots too. In the task panel and in every document slot there is a "Labels" button to choose your labels or create a new label.
- The "My labels" page gathers tasks and documents under each label, and the task link opens its panel.
- The label is personal: no one else sees it and it changes no one's permission. No new table, no new endpoint and no change to permissions or row policies.

## 2026-12-01 (S-4): The idempotency keys table behind protected functions, and retention duration became a setting
**Security**
- The `idempotency_keys` table has row security, and the application role has no direct permission on it: reading and writing only through five protected functions (`idem_begin`, `idem_get`, `idem_finish`, `idem_release` and `idem_sweep`).
- A new limit in Settings > Security > Limits: `idempotency.retention_hours` (default 24 hours, from 1 to 168) with a hover explanation in Arabic and English. Data reset keeps the table.
**Changed**
- The Idempotency-Key key is now accepted in: task comments, register record comments, checklist items, note (snag) creation, and quarantine issue from the warehouse. Repeating the request with the same key after the response is lost or the application restarts returns the first response and does not write twice. Without the key nothing changes.

## Free texts became lists in Settings (FINAL-S3)

### Added
- The "Applied to" field in the lessons learned register and the "Reason for leaving quarantine" field in the warehouse became two lists edited from Settings > Lists. Another value can still be written with a warning, and previously written values remain options.
- The "Leaving quarantine" field in the warehouse is a list with three initial types (repair, write-off, return to supplier); the document text in the record remains as written, and stock rules and interface types do not change.

## 2026-12-01 (Improvement): The field-mode queue accepts other types of actions
**Improvement**
- The queue of actions executed offline is no longer specific to notes (Snags): other types can be added in sequence, and they are ordered and paused according to the group the action belongs to.
- No change to the API or the database, and actions saved on devices work as they did.

## 2026-12-01 (Added): New sources for the expiry radar and options for each source (migration 1450)
**Added**
- In Settings > Alerts > Expiry: for each source an enable switch, a choice of who receives the notification (matrix holders, the person responsible for the record, or both), and notification repetition every number of days (zero means no repetition).
- More than one date field can be monitored for a single record, and the "And after the date too (days)" option sends one notification after the date passes (zero means no notification).
- New sources off by default: contractor contract end, vehicle insurance, vehicle licence, inspection date, lease termination notice date.
- The notification reaches only whoever already has permission to access the record, and if there is no one, then matrix holders, then system admins. No permission is created.
- The notification is for alerting only, and changes no record or date. No new table, no new endpoint and no change to permissions.

## 2026-12-01 (Organisation): Ordering the documentation folders (C-02 phase 2)
**Organisation**
- The P9 interface review file was moved from the stray folder at the repository root to `pmis/docs/plans/ui-review/` beside the rest of the review notes.
- The database gaps file and the document drafts workbook were moved to `pmis/docs/archive/` because they are finished material kept for the record. Changelog fragments were not moved because the assembly tool reads them.
- The documentation index now has a "Where the new document is placed" table specifying the place of each type, including the place of new feature specifications.
- No change to anything that runs: documents only.
**Open**
- None.

## 2026-12-01 (DI-15): Written column names for register import
**Added**
- In Settings, Import: a "Column names" card to add a column name a file writes and the column it means in the register (migration 1621). Import reads the file's original names first, then these names, so what the file was read by does not change.
- The same permission as the rest of the import names, with reason and audit log. A name is not deleted, only disabled.
**Security**
- No new permission key; the name grants no right.

## 2026-12-01 (Added): Derived dates and template tokens (migration 1461)
**Added**
- A new "Derived dates" section in Admin > Settings > Screens > Interface, all its switches disabled by default: warranty expiry date (start + months), next equipment due date (last calibration + duration in months), and template tokens (today, today + number of days, me).
- The calculated value appears in the form and remains editable; what the user writes themselves is never replaced, and the server calculates nothing and does not write over a saved date.
- No new table, no new endpoint and no change to permissions.

## 2026-12-01 (Organisation): Moving project data reset scripts to `pmis/tools/data-reset/` (C-05, item 2)
**Organisation**
- `reset-project-data.sh`, `reset-project-data-quarantine.sh` and `reset-project-data.sql` were moved from `pmis/infra/scripts/` to `pmis/tools/data-reset/`. All live references were updated: the `tests/ops/reset-project-data.test.mjs` test, the `docs/ops/data-reset.md` document, the interface comment in `openapi.yaml` and `schema.d.ts`, the `single_admin` text in the two translation files, and the `data-reset-files.ts` comment.
- The `via` value in the audit log when run from the server became `tools/data-reset/reset-project-data.sh` (text in the log details only).
- The reference to the old path remained inside the comments of migrations 0146, 0149, 0151, 0152, 0154 and 0370 and the `db/sql` mirrors because applied migrations are not edited.
**Open**
- None.

## Flow shape in the delivery path
Illuminated nodes in the same stage colours as in the map, and lines with moving dots. A stage pulses when late sites exceed 20% of applicable sites. The shape respects reduced motion, and the default shapes and site links remain as they are.

## Flow metrics data
Calculating weekly productivity of sites and tasks, stage cycle time, and the duration from RFI to On-Air from the existing dated facts, excluding and counting missing or reversed dates. Settings for the period, tab display and the second series. Execution of the three functions is restricted to the service account with the existing settings and audit guards.

## 2026-12-01 (Changed): Dashboard calculation reads the "partial credit" setting once (migration 1360)
**Changed**
- The `dash_overview` calculation used to call `progress_partial_credit()` once per task (42832 calls on 1000 sites, about 300 milliseconds of 1.3 seconds), and now reads it once per query.
- The results are exactly the same, with no change to numbers, permissions or settings. A test was added comparing the result before and after the change, with the setting off and on.
- The goal is to bring the time of `GET /dashboard` and export below the limit (2 seconds). The limit itself did not change.

## Indicators dashboard: default card width and titles from Settings (DB-R)

### Added
- In Settings > Indicators dashboard: for each card a width button (half / full), right and left arrows for the half card, and a title field, as a default value for everyone who has no personal layout.
- The personal layout takes precedence over the default, and reset returns the user to it.

### Changed
- A saved tab with no width or titles works as it did. No change to permissions.

## 2026-12-01 (Added): "Compare with" specification for the rest of the dashboard places (DB-P10b)
**Added**
- Specification only, with no change to code: it specifies how tables, lists, the map, and finance and operations cards take the same "Compare with" period (week or month).
- Tables and lists read from the same previous response with no new request. Finance and operations cards need an optional `ref_date` parameter in `GET /dashboard/ops` that rebuilds the values from copies of approved records.
- The same "All cards" option, and it remains off by default. The limits of each place are stated in the specification.

## 2026-12-01 (Organisation): Gathering check scripts in `pmis/tools/checks/` (C-05, item 3)
**Organisation**
- The three check scripts `check-licenses.sh`, `check-mirrors.sh` and `check-neutral-docs.sh` were moved to `pmis/tools/checks/`, and all places that call them were updated: CI jobs (`ci.yml` and `security.yml`), the pull request template, CONTRIBUTING, and the db, infra and ops documents. The licence and neutral documents scripts calculate the project root from their new location.
- No change to what these scripts check.
**Open**
- None.

## 2026-12-01 (Added): Additional types in the personal calendar feed (migration 1444)
**Added**
- In Admin > Settings > Screens > Interface, a new "Calendar feed" section with six switches, all disabled by default: end of the defects liability period, tools calibration appointment, meetings, field trips, vehicle inspection and insurance appointment, preventive maintenance appointment.
- When a type is enabled, the personal calendar feed (ICS) carries a line with its date, and only for records belonging to the feed owner. The change is saved with a reason and recorded in the settings log.
- No new table, no new endpoint and no change to permissions or row policies.

## 2026-12-01 (Added): Automatically creating a note (Snag) from a failed result by the "System" party (migration 1368)
**Added**
- In the alert rule of type "failed result", an optional "Create a note automatically" option (note type, severity, scope). It works for each rule separately from Settings, and is disabled by default.
- When enabled, only one note is created for each rule and record, and the entry level is reported as in a manual note.
- The audit log shows the actor "System" and the reason "automatic, the rule" with the rule code.
- "System" is a single internal user record, disabled, deleted and filtered: no sign-in, no credentials, no role, no group, no delegation and no permission, and it does not appear in any user list, selection, search or count.
- No new table, no new endpoint and no change to permission or sign-in logic.
**Open**
- None.

## Assignment templates (N-046, part two)

- Saving the current assignment set (roles, level, team, regions, units, profile, and duration) as a named template inside the assignment window, applying it with one press, and deleting it when needed.
- Templates are saved as saved views private to the user (with no new table or migration), and dates are relative in days so the template does not carry an expired date.
- Applying the template fills the window only; the assignment order itself and its checks work as usual.

## 2026-12-01 (Added): Alerts bar on the project status manual items page
**Added**
- The same alerts bar (expiries, failed tasks, link integrity) also appears at the top of the project status manual items page.
- The same component and the same source, with no change to permissions.

## 2026-11-30 (Changed): Index on warehouse_serials.item_id (migration 1350)
**Changed**
- The `item_id` column in `warehouse_serials` is a foreign key to `warehouse_items` and had no index, so every search for serial numbers of a single item (item balance, deletion check, the "has serial numbers" test in 0026) reads the whole table. We added `CREATE INDEX IF NOT EXISTS warehouse_serials_item_id_idx`.
- Addition only, with no data or permission change.
- Operational warning: building the index blocks writing to the `warehouse_serials` table throughout execution, the blocking duration is not known in advance, and the execution timeout was not changed. The mirror `pmis/db/sql/1350_warehouse_serials_item_idx.sql` has the same number under the new mirrors rule (separate request).
- Open: we did not check the rest of the foreign keys (the review said 167 of 249 without an index); they need measurement on real data before adding indexes on them.

## 2026-11-30 (DB-H4): Material flow in the warehouse

**Added**
- A new tab on the warehouse screen showing for each item: contractual quantities, ordered by purchase order, received, issued, returned and installed, with a warning where a step exceeds the one before it.
- The display is read-only and no action is prevented.

## Design quality system: unified read-failure state, instant update with rollback (pinning views), and checks for sizes and Arabic direction

## 2026-11-30 (Security): Dashboard share links, reading the table with the same token only (migration 1120)
**Security**
- The share links table (dashboard_share_links) contains the tokens of all links, and the application role could read it all. It became protected by a row-level policy: the application role reads a single row only if it gives its token exactly, and without the token it sees no row.
- Nothing changed for the user: creating, cancelling and opening a link work as they did, and the my links list gives the same answer (it does not contain the token). The list now passes through a gateway in the database instead of reading the table directly.

## 2026-11-30 (A11Y): Scroll regions in Settings
**Fix**
- The version tables in Settings (SLA rules, schedule rules, company weights and the notifications matrix) became a keyboard-accessible scroll region with a name, so the accessibility check passes on the phone in Arabic in dark mode.

## 2026-11-30 (Field visit requests): Request conditions became switches in Settings (migration 1077)

**Added**
- A site that has no approved procurement or access request remains visible on the plan page and in the "Create plan" list, with a warning mark explaining the reason. The only thing prohibited is requesting a field visit for this site.
- In Settings > My work > Daily plan, two switches: "Procurement approved" and "Access request recorded", both enabled by default. If one of them is turned off, the request passes without this condition.

**Changed**
- No change to permissions or to who sees or approves anything. With both switches enabled, behaviour is as before.

## Register-read visibility guard (report only)

### Added
- The `tools/check-register-visibility.mjs` script lists every function that reads register records and how it limits what the user sees, with a baseline file and a report step in CI. It changes no permission or data, and does not fail the build except with `--strict`.

## Report builder: saved register views, running and scheduling

## 2026-11-30 (Security): Failure to send the new device code is no longer silent (migration 1512, with no change to the contract)
**Security**
- Owner approval 2026-11-30: when the service for sending the new device code fails, sign-in remains successful (no one is locked out of the system), an audit log is written (`new_device_mail_failed`), and an in-system alert reaches every active system admin. The alert is not repeated for the same account within an hour for whoever has not read it; the audit log is written every time.
**Added**
- A new database function `auth_device_mail_alert` (migration 1512 is additive and its mirror is `db/sql/1359_new_device_mail_alert.sql`), working inside the sign-in transaction and accepting only the user themselves. The notification type is the existing `assignment_request`, so there is no new type.
- A new document `docs/ops/new-device-mail-failure.md`.
**Changed**
- No change to permissions, roles or defaults; the setting remains off by default. No change to any other security setting.
**Tests**
- The `new-device.test.ts` test (with no mail server) now verifies the audit log, the system admin alert and its non-repetition.

## 2026-11-30 (Decisions): A single rule for the SQL mirror number, and automated checking of new mirrors only
**Decisions**
- Technical team decision (2026-11-30, independent review, P2/T4): from migration 1291 onwards, the mirror in `pmis/db/sql` has the same number and name as the migration, and matches it byte for byte. Old mirrors remain with their numbers (most of them one less, and 44 with the same number). No renaming.
**Added**
- `pmis/tools/check-mirrors.sh` and a step in the `contract` job in CI that fails if the mirror of a migration numbered 1291 or more is missing or differs from the migration. It does not check older migrations.
**Changed**
- Updating `pmis/db/README.md`, CONTRIBUTING.md item 3 and the pull request template.
**Open**
- Open pull requests that add a migration 1291+ with a "one less" mirror will need the mirror renamed before merging.

## 2026-11-30 (DB-SUP15): A clear message when the map is empty

**Changed**
- The sites map (in the dashboard and in sites in map view) now shows a reason message when there is no site that can be drawn, instead of an empty panel that looks broken.
- No change to data or permissions.

## 2026-11-30 (S-4): The idempotency key (Idempotency-Key) is saved in the database
**Security**
- The idempotency keys memory moved from service memory to the `idempotency_keys` table in PostgreSQL: repeating a request with the same key within 24 hours returns the first response even after the API restarts, and several copies share it. No Redis and no new service.
- The same rules: the same key with different content gives 422, a failed request is not saved, and a duplicate request while the first is executing waits for its response (up to two minutes, then 409). The maximum entries limit `idempotency.max_entries` remains in Settings > Security > Limits.
- A new migration 1405 (a small table). No change to permissions or to the rest of the security settings.

## 2026-11-30 (Security): Explicit owner and permission check in compressed file export and the blank template
**Change**
- The compressed export job and the zip file appear only to whoever started the job (or the admin); anyone else gets 404 as if the job does not exist.
- Downloading the blank template requires the document download permission; without it the answer is 403.
- A second layer in code above row protection in the database, with no change to roles or permissions.

## 2026-11-30: Dependent register links
**Added**
- Migration 1155 declares five links between the new registers (safety indicators with non-conformance, lease contracts with stakeholders, operations tickets with warranty, material matching with the bill of quantities, lessons learned with non-conformance), each link only if the target register exists.
**Decisions**
- Enforcement is closed, and is enabled from Settings > Register links after checking orphan records.

## 2026-11-30 (Dashboard): CW and TE tab activities
**Added**
- The CW tab calculates the project status percentage from activities A2 and A4 only, and the TE tab from A5, A6 and A7 only, with a weighted average by their weights. The PMO tab calculates all activities as it did.
- The two activity lists are editable from Settings, Dashboard, Dashboard tab activities (reason and audit log).
- Plan numbers (planned and progress index against plan) appear empty in these two tabs because they concern the full activity set.

## 2026-11-30: A single path card and a treemap inside region health
**Changed**
- The "Path" card became one with five styles: rings (the default on the system), path, flow, list (the default on the phone), and funnel. The separate "Path funnel" card was removed.
- The treemap became a style inside the "Region health" card instead of an independent card. The sites map remains an independent card.
- There is no "Grid" style among the styles.
- The basic style setting (A or B) is as it is. No change to permissions.
**Open**
- Any saved ordering mentioning the two removed cards is ignored automatically.

## 2026-11-30: Indicators for each specialisation in the dashboard
**Added**
- A new card in the dashboard: design, procurement, civil, installations, delivery, and power and fibre readiness. Each card opens the specified item (the sites register with the same filters, or the relevant register).
- The number "X of N sites" counts the sites that reached the last stage of the path, not the sum of weights.
- The card is shown, hidden or ordered from Settings > Dashboard. No change to permissions.

## 2026-11-30 (DB-P16): Indicators dashboard settings screen
**Added**
- Settings > Screens > Indicators dashboard begins with a card gathering display options: preview with the saved formatting, the state of each option, resetting all options to default (with reason), and restoring your choices saved in the browser.

## 2026-11-30 (DB-P15): Printing and export in the indicators dashboard
**Added**
- From Settings > Screens > Indicators dashboard, the filter can be written on the printed indicators dashboard and card, and a CSV button can be added to cards containing a table that exports what it currently shows, following the filter; both options are off by default.

## 2026-11-30 (DB-P12): Number formatting in the indicators dashboard
**Added**
- Every number in the indicators dashboard is now written in a single format (cards, tables and the financial summary), and from Settings > Screens > Indicators dashboard the thousands separator (enabled by default) and Indian numerals (off by default) can be set.

## 2026-11-30 (DB-P14): Indicators dashboard: keyboard and motion
**Added**
- From Settings > Screens > Indicators dashboard, the J and K keys can be enabled to move between indicators dashboard cards, and a static dashboard with no transitions, counters or chart motion while it is open can be enabled; reduced motion from the device or settings is always respected; both options are off by default.

## 2026-11-30 (DB-P13): Empty state in the indicators dashboard
**Added**
- From Settings > Screens > Indicators dashboard, "Not available" can be shown for an unavailable number so it is not read as zero, and a clear message with a clear-filters button can be shown when the filters leave no site; both options are off by default.

## 2026-11-30 (DB-P9): Default filter for the indicators dashboard
**Added**
- From Settings > Screens > Indicators dashboard, each person can be allowed to save their most-used filter (such as their region) as a default filter applied when opening the indicators dashboard without a filter, with a clear label while it is in effect and the ability to remove it; the option is off by default.

## 2026-11-30 (DB-P10): Comparison with a single period in the indicators dashboard
**Added**
- From Settings > Screens > Indicators dashboard, the change against the chosen "Compare with" period can be shown on all header cards (stages, operation, final closure, total sites and stopped gates) and the period remembered for each person; both options are off by default.

## 2026-11-30 (DB-D3): Team safety certificates in the alerts bar

**Added**
- The alerts bar in the dashboard now shows expired or soon-to-expire safety certificates for contractor teams, with the same duration used by the daily contractor alert.
- It appears only to whoever has permission to view the contractors register, and opens the register when pressed.
- No new settings and no change to permissions (contract 0.15.1239, migration 1239).

## 2026-11-30 (DB-D5): Loading skeleton for the dashboard

**Added**
- While the dashboard loads for the first time, grey blocks appear in place of the title, tabs, main numbers and cards instead of an empty page, and the page does not jump when the data arrives.
- Motion stops for whoever requests reduced motion, and no change to permissions.

## 2026-11-30 (DB-D1): Hub cards in the dashboard

**Added**
- A new `hub_cards` card in the dashboard cards catalogue: a card for each hub (open work, stock, non-conformance, test pass rate, safety, contractors, finance) from the numbers that already exist.
- It appears only after the system admin adds it to a tab from Settings, Screens, Dashboard. Each card appears only to whoever has permission for that part, and each card is a link that opens its hub with a tooltip.
- No new tables or routes (migration 1235 adds the card to the catalogue only).

## 2026-11-30 (DB-R, DB-N): Dashboard card width and the "no permission" line

**Added**
- Every user can make any card in their dashboard half width or full width from the "My dashboard" panel, with right/left arrows for the half-width card, with an optional section title above any card, and the "Reset" button returns everything to the default layout (migration 1290, contract 0.15.1290).
- A card the user does not have permission to see shows a single unified line "You do not have permission to access this." and the detailed reason appears on hover. The restricted finance card remains hidden unless it is within the user's saved layout.

**Changed**
- No change to permissions or to the data visible to any user; the change is in display only.

## 2026-11-30 (DB-D3): Alerts bar in the dashboard

**Added**
- A single bar at the top of the dashboard gathering what the system already monitors: records whose date has expired or expires soon (according to the alert durations in the expiry radar settings), failed job runs within 24 hours, and broken links between records.
- Only the system admin sees failed jobs and link integrity; the rest of the users see expiry within their regions only.
- Each item is a link that opens its source, with a tooltip on hover.
- A read-only route `GET /dashboard/alerts-strip` (contract 0.15.1070). No new tables or settings.

## 2026-11-30 (close fills links)
- Filling the linked record on final approval: when a record receives its final approval, a specified field from it is copied to the empty field in the record linked to it (such as delivery or invoice), and an existing value is not written over. Rules are set in Settings > Register rules > Fill the linked record (admin only, with reason and audit log), and each rule starts empty and can be hidden without deletion.

## GR-4: Warranty / DLP Tracker (migration 1137)

### Added
- the Warranty and Defects Liability Period tracker: a counter per site and per as-built serial, starting at PAC (preliminary acceptance) and ended by FAC; the start point is a list in Settings; alert before expiry; claims linked to supplier or contractor and snags.

### Rollout
- Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Start basis is a Settings list (default PAC). Months by scope type and contractor are rows of the register itself (months field) and the next follow-up adds the Settings table of default months. Follow-ups named on this row: auto-create the site counter when PAC is approved; as-built serial rows created from the as-built register. No permission change: no grant seeded, Matrix row empty. No security settings touched.

## 2026-11-29 (N-095): Training mode bar: temporary hiding and reminder
**Added**
- The training mode bar became clearer: a wide full-screen-width bar saying this is the actual system and that what is saved is real data, with a fixed "Training" badge in the top bar, and a link for the system admin to the off switch. No data separation and no change to permissions.

## Tab strips fit a phone screen

### Changed
- The site page sections bar (and templates, warehouse, template linking and register columns) scrolls inside its row at phone width instead of widening the page.

## 2026-11-29 (S-10): Secrets hygiene in the installer and documentation

**Added**
- At the end of installation, a list of the generated keys is printed (their names, not their values) to copy onto paper or a USB memory outside the server: DB_PASSWORD, FILE_ENC_KEY, LOG_HMAC_KEY, TOTP_ENC_KEY and PMIS_CONTEXT_KEY, and the backup encryption keys when running install-db-backup.sh.
- The `tools/install/check-secrets.sh` script checks the permissions and ownership of pmis.env, install.conf and the pgBackRest secrets file and the key format, and fails on any deviation.
- The `docs/ops/key-rotation.md` page: rotating LOG_HMAC_KEY step by step, a reference to the existing PMIS_CONTEXT_KEY and FILE_ENC_KEY procedures in RUNBOOK, and a statement that TOTP_ENC_KEY is not rotated (re-enrolling every user).

**Open**

## Screen gate (DS-8): axe, no sideways scroll and screenshots on the main screens

### Added
- An optional screens test checks accessibility (axe) and that the page does not exceed the screen width at 390 pixels, and saves screenshots in four forms (Arabic and English, light and dark).

## 2026-11-29 (Decision 5, item 2): "Scan" column type
**Added**
- A new type in Settings > Register columns: Scan. A text column that appears in the record form with a camera scan button beside it (barcode, QR or serial number), and the handheld scanner or typing continue to work. The value is plain text. Migration 0957 is additive, with no new table and no change to permissions.

## 2026-11-29 (S-13): RLS coverage guard in CI

**Security**
- A new CI job `rls-coverage` runs `tools/check-rls.mjs`: it fails on any migration that adds a table without row-level security and without a reasoned entry in `tools/rls-allowlist.txt`. A static check on migrations with no database, catching direct statements and dynamic enablement through _rls_apply and _rls_policies.

**Added**
- The `tools/rls-allowlist.txt` file documents 63 existing internal tables without RLS with the reason for each: append logs and their chains, internal identity tables, and general reference tables, all closed by permissions (REVOKE/GRANT), not by row policies.

**Open**
- Adding "RLS coverage" to the required checks list in branch protection after merging this request (a check that does not yet exist on main cannot be required).

## 2026-11-29: Deleting the redundant file contracts/openapi.yaml.orig
**Changed**
- Deleting the file `contracts/openapi.yaml.orig`, and the deletion was in #1413, and it is merge residue that no script or test reads. The actual contract is `contracts/openapi.yaml` and did not change.

## 2026-11-29 (RN-1): General names for regions (Region 1 to Region 7)
**Changed**
- The seven regions appear with the name "Region 1" to "Region 7" and in Arabic "Region 1" to "Region 7". Identifiers and codes are as they are, and a name the admin changed before remains. Migration 0948.
- The new names are added as alternative names for import and site creation, and the current alternative names remain and are edited from Settings > Template linking.
- The profile page reads region names from the server.

## 2026-11-29 (N-054): Pasting a cell range
**Added**
- Spreadsheet-like editing in the sites table: copying a cell range, pasting from Excel, and filling down; each cell is saved with the usual individual edit with the same validation. A switch in Settings > Screens > Tables (enabled by default). No change to permissions.

## 2026-11-29 (N-115): On-air board
**Added**
- The regions' On-Air arrival board: a card in the dashboard ordering regions by the sites they brought to On-Air this month, with the consecutive months streak. Read-only, and it can be hidden from Settings > Screens > Motion. No change to permissions or data.

## 2026-11-29 (S-6): Log hygiene and secrets redaction
**Security**
- A central `redact` unit redacts passwords, tokens and one-time codes from any structure that is logged, and the request error line now passes through it. Request logs originally carry neither the query text, the body nor the headers, and a new test fixes that and prevents any logging call that mentions a secret, and a lint rule prevents console in the source.

## 2026-11-29 (link triggers)
- Link triggers: when a condition is met on a record in one of the registers, a new issue of a record linked to it is proposed, and nothing is written on any approved record. The entry owner reviews the values before and after, then applies or ignores, and the responsibility matrix and approval chain apply as in any manual edit. Setting: Settings > Alerts > Link triggers (admin only), and each trigger is stopped until enabled.

## 2026-11-29 (S-4): Server hardening in the installer
**Security**
- The installer in non-interactive mode enables the ufw firewall by default (SSH and web only), and installs the unattended-upgrades automatic security updates and the fail2ban service on SSH, with HARDENING=off and UFW=off exits for servers managed another way.
- nginx does not show its version (server_tokens off), TLS is limited to modern ciphers with session tickets off and OCSP stapling for Let's Encrypt certificates, and request size per route (1MB for sign-in).
- The final summary recommends turning off SSH password sign-in after successful key sign-in.
- Also: `SSHD_ENFORCE_KEYS=on` optionally turns SSH password sign-in off, with lockout guards (key check, config backup, `sshd -t` before applying, one-file rollback). Off by default.

## 2026-11-29 (Install-7): Pre-update copy, rollback to the previous version, restore drill

- **Added:** Before the installer changes anything in an existing database, it takes a copy (`pg_dump`) in `/var/backups/gsdn-pmis/pre-update`, verifies it can be read, and keeps the last three. If the copy fails, the update stops with no change (`GSDN_SKIP_PRE_UPDATE_BACKUP=1` deliberately bypasses it).
- **Added:** `tools/install/rollback.sh` returns the API and interface to the previous version (saved beside the current one with the `.old` extension), and `--with-db` restores the database from the last pre-update copy and keeps the current database under a new name instead of deleting it. Running it twice returns the newest version.
- **Added:** `tools/install/restore-drill.sh` restores the last copy into a temporary database (`drill_*`), verifies it, then deletes it, without touching the current database.
- **Added:** `test-rollback.sh` within the installer job in CI.

## Changed
- The data hub and the financial hub show their items from a single shared definition (one card and one grid), with no change to behaviour, settings or permissions.

## Home fits a phone screen

### Changed
- The home page does not scroll horizontally at 390 pixels: scrollable table cards now contain everything inside them.

## 2026-11-29 (S-3): Request rate limits on heavy routes and in nginx
**Security**
- Three new operational limits in Settings > Security > Limits: `rate.export_per_minute` (10), `rate.import_per_minute` (10), `rate.search_per_minute` (60), per person per minute, and zero means no limit. Above the limit the system responds 429 with `Retry-After` and a warning is recorded in the system log before any heavy work starts, so a stolen session or a runaway program cannot flood export, import or search.
- The installer writes nginx limits per address: 30 requests per second for the general API, and 10 per minute for sign-in routes (`/api/v1/auth`, `/api/v1/email-in` and `/api/v1/public`).

## 2026-11-29 (DeployReady-P2): The /health health check includes migration level, storage and PDF engine, and a health gate in the installer and update.sh (no migration, contract 0.15.897)
**Added**
- `GET /health` (no session, words only) now also returns `migrations` (`ok`, `behind` or `unmanaged`), `storage` (`ok` or `failing`) and `pdf` (`ok` or `missing`, the engine is optional). `degraded` when writing to the file store is impossible or the database is behind the code.
- The installer records the schema level as a database setting (`gsdn.migration_level`) and adds no permission and no migration; the API compares it with the newest migration folder in the code.
- `tools/install/health-gate.sh`: waits for the API and fails if the database, migrations and storage are not `ok`. It runs after restarting the API in installation and in `update.sh`.

## 2026-11-29 (GR-7): Finance controls
**Added**
- A "Finance controls" card in the finance hub, calculated from current records with no new entry, warning and not preventing by default:
- Three-way matching for each order: order quantity (contract bill of quantities register items) against received (posted warehouse receipts for the order) and invoiced (the order's non-cancelled invoices), and orders exceeding the variance percentage are shown.
- Invoice duplication check: same supplier and same invoice number.
- Custody report for each person: number of open and late custodies and the balance (the balance appears by the same rule as the custody screen).
- The variance percentage is in Settings > Screens > Finance hub, and the grace days are the existing "Custody warning after (days)". The card can be hidden from the same screen.
- A "Prevent saving an invoice as paid when there is a matching warning" switch in Settings > Screens > Finance hub, stopped by default. When turned on, saving an invoice with "Paid" status is rejected as long as matching warns on its order, and saving is repeated after correcting quantities or amounts. It does not include bulk import.
- Approval limits by amount are not within this item.
**Security**
- Migration 1065 is additive (the settings section only). With no new permission; each part reads its register with the same visibility as its screen.

## 2026-11-29 (Decision 5, item 2): Formulas in register columns
**Added**
- The calculated column in Settings > Register columns now accepts an expression such as `(price*qty)-discount` instead of only two columns: + - * / and parentheses and min() and max() and round(). Numeric columns only from the same register, up to 40 parts. The old formula (two columns) works as it is. Migration 0954 is additive, with no new table and no change to permissions.

## Invoice age bands in the financial hub
- Open invoice age bands in the financial hub became a list of 2 to 6 day limits edited from Settings > Screens > Financial hub, instead of two fixed limits. The default value is 30 and 60, as it was. Saving is with reason, version and audit log like the rest of the settings.

## 2026-11-29 (UX-5): Phone layout

**Added**
- On the phone: a bottom tab bar (My work, Approvals, Inbox, Sites, and More), pull down to refresh the page, and + shortcuts within thumb reach; each is enabled from Settings > Screens > Interface and they are closed by default. Layout only and no change to permissions.

## 2026-11-29 (S-7): Unified download headers for every file
**Security**
- A single `downloadHeaders` function sets the content type, Content-Disposition (attachment by default), Cache-Control and nosniff for every download route (12 routes moved to it), and a new test prevents any new route forgetting it. We verified that upload content checking is already unified by magic bytes (sniff.ts) with an allowlist for each slot, so it did not change.

## 2026-11-29 (DI-6): Reader of free tables in Excel files
**Added**
- A read-only reader that finds tables in any sheet whatever its formatting: a title above the table, the header row is not the first, empty rows inside it, more than one table in the sheet. It excludes total rows and section rows and states the reason, and returns the headers, column types and rows.
- No migration and no change to the contract. Use later in the review queue and the files inbox.
**Security**
- It checks the file with the same package guard (no macros, no external links and no excessive compressed file) before reading, and writes nothing.

## 2026-11-29 (DI-3): Import: preparation and review queue
**Added**
- Site, contractor and person names that files write enter a queue with the best candidates and confidence score (migration 1629). The match comes pre-selected, and the rest waits for review. Nothing is accepted automatically.
- In Settings > Template linking > Review queue: accept all pre-selected with one click, or accept or reject what you chose, with a reason. Acceptance saves the name as a synonym for the record and records the decision only, and changes no field in a record.
- A name with a prior meaning for another record is marked as a conflict and does not change.
**Security**
- No new permission: the queue is for whoever has template editing for all regions, which is the same synonyms permission.

## 2026-11-29 (DI-2): Name matching engine with confidence score
**Added**
- The `data_match` function: calculates for each candidate a score from 0 to 100 (code 100, synonym 98, same name 95, similar up to 90) and classifies the answer: match, review or nothing. It only classifies and does not link a record (migration 0931).
- In Settings > Import: score limits (match from 90, review from 60, difference 10) editable with reason and audit, and a box to try names on the engine.
**Security**
- No new permission. Trying is with the same synonyms permission; and the engine itself is not granted to the application role.

## 2026-11-29 (DI-12): Approving valid rows only
**Added**
- On the import batch page: when there are rows with errors and others valid, an "Approve valid rows" button approves the valid ones only through the same current decision path (`POST /import-batches/{id}/decisions` with row scope) and the erroneous rows remain outside the decision to correct them in the file.
**Security**
- With no migration and no new permission; the same approver gates (second level) for each row.

## 2026-11-29 (DI-1): A unified synonyms table and a single name normaliser for receiving data
**Added**
- The `entity_aliases` table and the `alias_norm` function: a name another file writes for a site, contractor or person, and the record it means. Comparison is done without regard to letter case, diacritics, Arabic letter forms, Arabic numerals or punctuation marks (migration 0930).
- On the template linking screen, three new tabs: Site names, Contractor names and Person names, on the same `/import-aliases` interface and the same permission (template editing for all regions with reason and audit).
**Security**
- No new permission and no change to permissions. The synonym grants no right; it is disabled and not deleted.

## Dashboard fits a phone screen

### Changed
- Dashboard cards (risk matrix, decisions, data quality and transport) fit the screen width at 390 pixels with no horizontal page scrolling, and wide tables scroll inside their card.

## 2026-11-29 (DB-x): Indicators dashboard on the phone

**Changed**
- The risk matrix in the indicators dashboard no longer causes horizontal page scrolling on the phone.

## 2026-11-29 (Decision 5, item 2): Currency code for the currency column
**Added**
- The currency column in Settings > Register columns accepts an optional three-letter currency code (such as USD or LYD) for labelling only; values remain numbers and no conversion happens. Migration 0956 is additive, with no new table and no change to permissions.

## 2026-11-29 (S-2): Enabling the content security policy by default on new servers
**Security**
- The installer enables `Content-Security-Policy` (enforce mode) by default on the new server instead of only reporting, so what the policy does not allow is blocked. Upgrading keeps the mode saved in `install.conf`, and report-only and off modes remain available from the command line. We verified the built application under the enabled mode before the change and no violation appeared.

## G-1: Contract Quantities (BOQ) (migration 1130)

### Added
- the Contract Quantities (BOQ) register: the contracted quantity of each item per package, contractor and site type, the baseline that warehouse factors, progress weights, invoices and the dashboard progress and remaining cards read.

### Rollout
- Applies to: a new global register (contract_boq) with its template, Settings lists, Matrix row, nav entry, data-reset part and declared links to Contractors, Procurement and Warehouse. The consumers that read it (warehouse supplied/issued/remaining cards, as-built installed, invoices, dashboard progress) are named follow-ups: G-4 (cost baseline) reads the contract price and quantity from it; the warehouse and dashboard cards are wired in the follow-up PR on this row. Not applied: no existing register is changed and no permission is widened.

## 2026-11-29 (N-062): Comment threads
**Added**
- Comment threads: a reply under the comment (one level) and a comment linked to a single field in the task or record. The switch and the comment-owner notification rule are in Settings > Alerts > Comment threads (enabled by default). No change to permissions.

## 2026-11-29 (S-5): Supply chain in continuous integration
**Security**
- All GitHub actions in CI are pinned by commit fingerprint (SHA) instead of the tag, with weekly Dependabot updates remaining as they are.
- An `npm audit --omit=dev` check for production dependencies fails at high severity or above, alongside grype.
- A software components list (SBOM in SPDX format) with a SHA256 fingerprints file is uploaded as a build artifact on every push to main, because the deployment unit is the git copy installed by npm ci on the server.
- Also: the semgrep CI image is pinned by digest, and osv-scanner (pinned, checksum-verified) cross-checks npm audit against the OSV database on the production SBOMs.

## 2026-11-29 (N-027): A small file for each pull request instead of editing the top of CHANGELOG.md
**Added**
- The `docs/changelog-fragments` folder and the `tools/assemble-changelog.mjs` script, which prints the fragments newest first without writing any file. No change to current rules or to `CHANGELOG.md`.

## Accessibility: lists, grid cells and link contrast

### Changed
- My tasks list and the site tasks grid now correctly identify their elements for screen readers, and the link colour in light mode is slightly darker to reach contrast 4.5 to 1.

## 2026-11-29 (automation centre)
- Automation centre: a "when ... then" display of current alert rules with ready templates and a log of the last runs the system executed (an audit line with no user). The only action is notification, and no record, status or permission changes. Screen: Settings > Alerts > Automation (admin only).

## 2026-11-29 (Decision 5, item 2): "Auto-numbering" column type
**Added**
- A new type in Settings > Register columns: Auto-numbering. A new record receives a prefix + (the year when "starts again every year" is enabled) + the next number with a specified number of digits, and the first number can be specified. Read-only, it is not requested and no one writes it, and the value remains when copying the record to a new copy. Migration 0955 is additive, with no new table and no change to permissions.

## 2026-11-29 (DeployReady-P3): The installer builds the interface on the real API only (no migration, no change to the contract)
**Changed**
- `install-ubuntu.sh` used to build the interface with `VITE_USE_MOCKS=true` in a hybrid mode, so screens remained with trial data. It now builds `VITE_USE_MOCKS=false`: all screens are on `/api/v1`, `mockServiceWorker.js` is deleted from the build, and installation stops if mock code is found in the build.
- Trial mode is now explicit only: `GSDN_DEMO=1`, with a warning, and is not used in production.
## 2026-11-27 (DataHub-1): Data hub, structure and home page (migration 0400, contract 0.15.311)
**Added**
- Owner approval 2026-11-27 of the "Data hub" proposal (the name, a home page with five tools, sub-pages, settings in one place). This is the first batch of three: structure, home page and settings section; then the templates page; then upload, batches and export.
- The "Data entry" group in the menu became "Data hub": the hub, templates, master import and comparison, column linking, and under "For admins" data reset and the deleted items basket (links to current settings screens with no duplication and no change to permissions).
- The home page `/data-hub`: a quick download bar with two successive lists (template then action), batches needing action with a count badge, template changes, latest upload and export, data integrity, and the admin section. With no analytical charts (their place is the dashboard).
- New `GET /data-hub/summary`. "Your latest downloads" reads the existing audit log (`template_download`) through the `data_hub_my_downloads` gateway; no new logging.
- Settings in one place: Settings > Screens > Data hub (show/hide each tool, the badge, the default display for each page) inside `ui.features`, the `data_hub` section, and the gear button at the top of the hub opens it. Pure addition, no change to security settings.
- A shared `Combobox` component (type to filter, arrows, Enter, Escape, ARIA).
## 2026-11-27 (ExportAllRegisters): Downloading all site data registers (decision 48, no migration)
## 2026-11-29 (P8): محرّك PDF يطبع العربية بخط عربي فعلي

**إضافة**
- `tools/install/install-chromium.sh` يثبّت `fontconfig` وخطوط Noto دون تجاهل الفشل، ويتوقف بخطأ واضح إن لم يوجد خط عربي (`fc-list :lang=ar`).
- اختبار `apps/api/test/pdf-arabic.test.ts` بلا قاعدة بيانات (`vitest.pdf.mts`): يطبع صفحة عربية عبر `PdfService` ويتحقق من بداية `%PDF` ومن خط عربي مضمَّن ومن النص العربي المستخرج. يُتخطّى محلياً إن لم يوجد المحرّك.
- مهمة CI جديدة `pdf-engine`: تثبّت المحرّك بالسكربت نفسه وتشغّل الاختبار مع `REQUIRE_PDF_ENGINE=1` فيفشل إن غاب المحرّك أو الأداة.

## 2026-11-29 (DeployReady-P3): المثبّت يبني الواجهة على الـ API الحقيقي فقط (بلا هجرة، بلا تغيير في العقد)
**تعديل**
- `install-ubuntu.sh` كان يبني الواجهة بـ `VITE_USE_MOCKS=true` في وضع هجين فتبقى شاشات ببيانات تجريبية. صار يبني `VITE_USE_MOCKS=false`: كل الشاشات على `/api/v1`، ويُحذف `mockServiceWorker.js` من المبنى، ويتوقف التثبيت إن وُجد كود المحاكاة في المبنى.
- الوضع التجريبي صار صريحا فقط: `GSDN_DEMO=1`، مع تحذير، ولا يُستعمل في الإنتاج.
## 2026-11-27 (DataHub-1): مركز البيانات، الهيكل والصفحة الرئيسية (الهجرة 0400، العقد 0.15.311)
- موافقة المالك 2026-11-27 على مقترح «مركز البيانات» (الاسم، صفحة رئيسية بخمس أدوات، الصفحات الفرعية، الإعدادات في مكان واحد). هذه أول دفعة من ثلاث: الهيكل والصفحة الرئيسية وقسم الإعدادات؛ ثم صفحة القوالب؛ ثم الرفع والدفعات والتصدير.
- مجموعة «إدخال البيانات» في القائمة صارت «مركز البيانات»: المركز، القوالب، استيراد الماستر والمقارنة، ربط الأعمدة، وتحت «للمسؤولين» إعادة ضبط البيانات وسلة المحذوفات (روابط إلى شاشات الإعدادات الحالية بلا تكرار وبلا تغيير في الصلاحيات).
- الصفحة الرئيسية `/data-hub`: شريط تنزيل سريع بقائمتين متتاليتين (القالب ثم الإجراء)، دفعات تحتاج إجراء بشارة عدد، تغييرات القوالب، آخر الرفع والتصدير، سلامة البيانات، وقسم الإدارة. بلا رسوم تحليلية (مكانها لوحة المعلومات).
- `GET /data-hub/summary` جديد. «آخر تنزيلاتك» تقرأ سجل التدقيق الموجود (`template_download`) عبر الباب `data_hub_my_downloads`؛ لا تسجيل جديد.
- الإعدادات في مكان واحد: الإعدادات > الشاشات > مركز البيانات (إظهار/إخفاء كل أداة، الشارة، العرض الافتراضي لكل صفحة) داخل `ui.features` قسم `data_hub`، وزر الترس في أعلى المركز يفتحها. إضافة بحتة، لا تغيير في إعدادات الأمان.
- مكوّن `Combobox` مشترك (كتابة للتصفية، أسهم، Enter، Escape، ARIA).
## 2026-11-27 (ExportAllRegisters): تنزيل كل سجلات بيانات المواقع (قرار 48، بلا هجرة)

**Added.** The five registers that were outside export (Car Dispatcher, Financial Advances, Incidents, Lessons Learned and Invoices) became parts in the master format export, each register in a sheet with its name, whether in full or partial export or "Export current view". Each sheet takes the register template columns and the first row for the header.

**Decisions (the safest option).** (1) The permission is the export permission for the register's own unit and the same regions; no new permission was granted and no role changed, so only the system admin exports them until the owner grants it, and the financial registers (Financial Advances and Invoices) remain behind the finance permission. (2) Settings and configuration are not exported. (3) Delivery-specific parts come with #360. (4) Voided records are excluded from full export as in the rest of the registers. (5) No migration and no change to tables; contract 0.15.310 (addition only) and the 422 `not_in_master` response was removed.

**Tests.** API tests (list, 403 rejection without permission, sheet and rows, region limits, view export) and interface and mock tests.

## 2026-11-27 (LayoutPanel): The unified "Layout" panel — view switcher, display options and style options in one panel (decision V1)

**Added.** A single "Layout" panel on every screen with views, with the same component (`LayoutPanel`): one button in the toolbar opens a panel gathering view styles (list/wide/grid/board/timeline/map in the master, and list/wide/board/timeline in registers), display options (density, font size, alignment, wrapping, pinning, layout, restore, and settings link) and current style options. The panel shows only current style options: display options for table styles, and board grouping and its lanes during board style. Register board grouping and its lanes and site board lanes moved from the board bar to the panel with the same identifiers.

**Changed.** The old ViewMenu component was deleted and the panel replaced it. Storage is unchanged with no migration: style is saved per user on the server and enters saved views, display options are saved with column preferences per user and screen and enter saved views, and defaults are from Settings > Screens > Tables. Screens included: the master with all its lists and all registers and entries (21 registers). Excluded: the My Work switcher (later decision V7), archive, approvals, daily plan and site page screens (later batch), and the timeline column picker remains inside the component.

## 2026-11-27 (decision 37): Repository health, documents only (no migration and no change to contract or code)
**Decisions.** (1) The approval model as built is two levels L1 and L2 (owner decision 2026-11-01, migrations 0032, 0035, 0050 and 0054, contract 0.6.1); documented in `owner-answers-2026-11-04.md` and `HANDOVER.md` with no change to the product. (2) The repository remains public now by owner decision, and the step of converting to private is an optional note in `docs/ops/repo-settings.md`. (3) No change to permissions, security or code. (4) The seven region names, the `gecol` key and the Grid Power register name are product values, not descriptive texts, so they remained in the specifications; and migrations, CHANGELOG, owner answer logs and the `docs/reference` and `docs/plans` folders are a historical record, so they remained as they are.
**Added.** `LICENSE` (all rights reserved, private), `SECURITY.md`, `CONTRIBUTING.md`, `.github/CODEOWNERS`, PR and issue templates, `.github/dependabot.yml`, `docs/ops/repo-settings.md` (ready text for repository description, topics, main branch protection, security settings and labels), and the `tools/check-neutral-docs.sh` script as a step inside the current Installer scripts job (the number of checks remains 8).
**Changed.** `HANDOVER.md` was updated to the actual state; the `security.yml` table in `infra/README.md`; timezone became a setting (`calc.timezone`) in `.env.example` and the API README; country, project and platform names were deleted from living documents.
## 2026-11-27 (AppearanceOrgDefault): Correcting the "Organisation default" label in the appearance form

- **Display correction:** In "My profile" > "Appearance", the "Organisation default" option for a dimension with no saved organisation value showed a raw translation key (such as `appearance.opt.motion.standard`) for dimensions whose built-in standard value is not literally `standard` (motion, icon thickness, menu style, accent colour). The label now states the built-in standard value of the dimension itself (such as "Full" for motion). With no change to contract, data or permissions; two new tests (EN/AR) in `profile.test.tsx`.

## 0.15.137 — Upload screen and batch review (P4 + P8)
**Added.** A modern upload window (drag and drop, steps: file ← check ← review) and a batch review page with a new design: number cards (checked, valid, duplicate, rejected, pending), a stages bar, search, filtering and ordering, and selecting rows for approval or return with the same L2 permissions. Migration `0365` is additive only: the `c_duplicate` column in `imp_batch_counts`. A new endpoint `GET /import-batches/{id}/error-report` downloads the rejected rows in the template layout with an `Errors` sheet with the reason, and every download is audited (`import_batch.error_report`). No change to the approval path. (Owner approval 2026-11-27 via WhatsApp)
**Open.** The "last row wins" option for a duplicate inside the file is not yet implemented (it needs a decision in the preparation functions in the database).

## 2026-11-27 (ChangeControlAffected): Change control names the affected order and task, and the issue chooses the stopped task (migration 0325, contract 0.15.225)

**Added.** In the change control register, two optional fields chosen from a list: "Affected procurement order" (an approved, active order at the same site that the user has the right to see) and "Affected task" (from the site tasks). In the issues register, the "Gate / stopped task" field became a list of the site's open tasks instead of free writing; the stored value remains the task code as text, so no report or export changes, and the old written value remains visible.

**"Change pending approval" mark.** It appears in the related records panel of the procurement order when an open change request names it; no new value is stored for it.

**Database.** Migration 0325 (additive only): the two fields, a trigger that checks the version in entry state only, and the new link line in `record_related`. No new table or permission. A new read route `GET /registers/change_control/order-options`.

---

---

## [Unreleased] — Security headers on all nginx routes in the installer (Security, SEC-5 from the security review, phase 1)

- **Security/Fix**: The installer set `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options` and `Referrer-Policy` at server level only. But nginx drops server-level headers inside any `location` that sets `add_header` itself, so `index.html` (the main document), `/assets/` and `mockServiceWorker.js` went out without HSTS or the rest of the headers. The four headers were restored in these three routes. The `/api/` route does not set `add_header`, so it inherits the headers as it did.
- A new automated check `tools/install/test-nginx-headers.sh` (a step in the installer job in CI) fails if any `location` that sets `add_header` loses one of the four headers. No change to the application, database or contract. To verify on a live server: `curl -sI https://<server>/ | grep -i strict-transport`, and likewise on `/assets/<file>`.
## [Unreleased] — Removing the trial password from snapshot scripts (Security, SEC-4 from the security review, phase 1)

- **Security/Fix**: The `apps/web/shot-dash-*.cjs` scripts carried the trial password and identifier inside the code. They now read `SHOT_IDENTIFIER` and `SHOT_PASSWORD` from the environment and stop with a clear message if they are absent, so there are no sign-in data in the repository and no risk of reusing them in a real deployment. No change to the application, database or contract.
- What remained deliberately: the trial passwords in `apps/web/src/mocks/db.ts`, `apps/web/e2e/helpers.ts` and `e2e/messages.spec.ts` because they are the mock layer and the browser tests that run on it only (no production seeds and no real accounts), and deleting them breaks the tests.

## [Unreleased] — List value colours, progress bars and relative dates in cells (feature 15 from the improvements package)

- **Saved views bar on the rest of the lists (migration 0366, review item 6):** The unified `SavedViews` bar is now on the warehouse lists (items, movements, stock, dispatch), library forms, incoming, and messages. No new component. Current filters are saved on each screen and reapplied, and sharing by roles and groups remains as on the rest of the screens. The region scope for shared views follows the warehouse unit and the documents unit. No new table and no change to permissions.
- **Added:** A list value in a register cell appears as a chip in its colour set in Settings > Lists (the colour already exists in Settings; what is new is its arrival at register fields and its display). Colour is not the only signal: the name is always inside the chip.
- **Added:** A "Percentage" field appears in the cell as a number with a progress bar (a single progressbar with its text value).
- **Added:** A near date (within 60 days) is read relatively in the cell ("in 3 days", "yesterday") with the absolute date beside it and in the tooltip; late is red and today is amber. Display only: the stored value and any validation do not change.
- **Contract 0.15.244 (no migration):** Register field options carry the optional `colour` for a list value. No change to permissions or visibility.
- Tests: `FieldValue.test.tsx` and a visual check EN/AR.

## 0.15.136 — Invoices register (Invoices)

A new register for supplier and contractor invoices from receipt to payment, linked to the procurement register it belongs to (migrations 0185 and 0380). Additive only, no deletion: cancellation is a status.
- Fields: invoice number, type, supplier/contractor, order, invoice date, receipt date, due date, amount, status, payment date, payment reference. Dates feed invoice ageing in the indicators dashboard.
- Settings lists: invoice status and invoice type (add, edit and hide). The usual two levels, the matrix row is empty at the start, and no permission is granted automatically.
- Template TPL-INVOICES, the data-reset part, and the related records loop between the invoice and the purchase order.

## 2026-11-27 (TestNames): Neutral names in tests
**Changed.** Replacing person names in two test files (`avatar.test.ts`, `interfaceSettings.test.tsx`), avatar preview data in `InterfaceSettings.tsx` and a comment in `Templates.tsx` with neutral synthetic names (Demo Person A/B), with owner approval 2026-11-27 (decision 26 from the identifying names audit). Tests and comment only; no change to behaviour, data or contract.

## 2026-11-27 (AlertRules): General alert rules — notifications only (0.15.242, migration 0342)

**Added.** Item 13 from the improvements research (2026-11-27): "if the condition is met, alert" rules managed by the system admin from Settings. The rule: a closed condition with closed parameters, a closed audience, and a title and text template in Arabic and English with placeholders. The two conditions in this version: "Missing weekly update" (regions with no status update for the current work week, completing the region health item) and "Dormant record" (records of a register that remained in a certain status for N days). Audience: system admins or whoever a specified unit reaches. A daily job runs the enabled rules: one internal notification for each recipient, with no repetition (rule/period/target), and in the recipient's language. The rule never changes a record, status or responsible person.
- Routes: `GET /settings/alert-rules` (the rules and closed choice lists), `POST` for creation, `PUT /settings/alert-rules/{id}` subject to If-Match and reason; audit `alert_rule_create`/`alert_rule_update`. Permission: system admin only, with no permission widening.
- The "performance indicator threshold" condition (kpi_threshold) was deferred to a later version documented in the migration header: indicator values are calculated in the application layer within the requester's permission scope, and the daily job has no actor, so correct evaluation needs a database-level evaluator.
- `NotificationKind` has `alert_rule` added to it (internal only). The settings screen is in the general tab, registered in screen settings.



## 2026-11-27 (SidebarPrefs): Personal sidebar (migration 0242, contract 0.15.231)
**Added**
- Owner approval 2026-11-27 of the improvements proposal (item 4). Each user customises their sidebar and it is saved in their profile (`users.ui_prefs`, the `sidebar` key) so it follows them on every device: showing and hiding screens (`hidden`), their order inside their heading (`order`), badge style (`badge_style`: full number / dot / no badge), and pinned shortcuts (`pins` up to 20, synchronising what was in `pmis.nav.favs` in the browser).
- The organisation layout (`ui.nav_layout`) remains the one deciding headings and the position of each screen, and the permission list from the server filters first: the personal overlay hides, orders inside the heading, changes badges and pins shortcuts only, and does not add a screen the user has no right to.
- The new "Sidebar" section in "My profile" in the same style as the appearance section: instant editing appears in the bar immediately, "Apply" saves through PATCH /me/profile (audited for each key in `profile_updated`), "Undo" restores the saved.
- The design lock (allow_user_choice = false) does not prevent sidebar customisation: it is not an appearance dimension. Validation in the database `ui_nav_check` (unknown key or a value outside the allowed = rejection).
- Pure addition; permissions and the shared layout do not change.

---

## 0.15.135 — Lessons Learned register (Lessons Learned)
**Added.** A new register for lessons learned from the project: from an incident, quality note, delay or any experience, with the recommendation and where it was applied. Migration `0184` is additive only and touches no existing register or data. (Owner approval 2026-11-26, C3)
- Fields: lesson date (mandatory, actual), title (mandatory), category (mandatory, from the `LessonCategory` list with eight values managed from Settings > Dropdown lists), source, what happened, lesson (mandatory), recommendation, applied to, closure date (actual), notes.
- Two fixed levels like all registers (L1 entry, L2 review and approval; decision 2026-11-01). The register row in the responsibility matrix is seeded empty: the supervisor chooses who reads, enters and approves from the matrix screen.
- The `lessons_learned` permission unit in the grid with no seeded grant — no permission widening.
- The side menu key in the catalogue, the upload/download form `TPL-LESSONS-LEARNED` (matching keys: site + date + title), and the register list within site registers and the main export (a separate sheet).
## 2026-11-27 (AppearanceProfiles): Personal appearance profiles (migration 0241, contract 0.15.230)
**Added**
- Owner approval 2026-11-27 of the improvements proposal (items 1-3). Each user has an appearance profile of seven dimensions, each dimension changed alone and applied to the whole application immediately: density (comfortable/standard/compact), font size (small/standard/large), corners (sharp/standard/rounded), motion (full/reduced), icon thickness (light/normal/thick), side menu style (default/icons only/hides to the edge), and accent colour (design colour or seven colours). Ready profiles: Classic, Comfortable, Night, Compact.
- The new "Appearance" section in "My profile" with a live preview before saving: each change appears immediately, "Apply" saves it in the account (audited for each dimension in `profile_updated`), "Undo" restores the saved. Storage is in `users.ui_prefs` (jsonb); what is visible to the user is `ui_effective_prefs` (their choices above organisation defaults).
- Organisation appearance defaults are in Settings > Identity and designs (inside `ui.identity`, the same `admin_set_ui_identity` gateway with a new argument); the admin chooses the value of each dimension or keeps the built-in standard, and the list and allowed values are from `ui_pref_options()`.
- When the design is locked (allow_user_choice = false), personal appearance is rejected with 403 `field_read_only` (`appearance_choice_locked`) and organisation defaults prevail, and the user's choice is saved as it is.
- Status colours and permissions do not change; pure addition.

---


---

## [Unreleased] — Download locks and interface protection for files the browser builds (Security, S1b, migration 0293, contract 0.15.193)
**Added.** A `security.download_locks` setting with three switches stopped by default: templates, uploaded files, generated documents. Only the system admin turns them on from Settings > Security > Lock switches with a reason and re-requesting the password, and every change is written in the audit log (`download_locks_update`). Enforcement is in the server: it responds 403 `download_locked` on the relevant download routes (template download, uploaded file download, generated document download, the original file for master data import).
**Added.** Files the browser builds (CSV, XLSX, printing) are now disabled on screens when the export lock is enabled, with a note explaining the reason. This is protection in the interface only and cannot be enforced from the server, and the lock switches screen says that explicitly.
**Security.** No new table, no data deletion and no widening of any permission. The default is as it was: nothing locked.

## [Unreleased] — Email code at a new device (Security, S3, migration 0292, contract 0.15.192)

- **Security/Added**: A guarded setting `security.new_device_code` (off by default) in Settings > Security > New device code. When turned on, password-only sign-in from a new browser needs a 6-digit code that arrives at the account email (validity 5 to 30 minutes, five wrong attempts end the attempt, the limit is 10 codes per hour for each user).
- It does not apply to: two-step verification accounts, system admins (unless the admin includes them), emergency accounts, and accounts without email. If sending the email is impossible, sign-in completes instead of the account being locked, and it cannot be enabled originally while email is not enabled. The admin has a rescue path: allowing a person one sign-in without the code, or stopping the feature. Open sessions are unaffected.
- Implementation is in the database: a one-time pass that `auth_session_create` verifies; the interface only issues the pass. Tables are closed to `pmis_app`. Every change requires a reason and higher-step verification and is recorded in the audit, and sign-in events reuse existing event names with a detail field. No deletion of any data. Arabic and English (RTL) are supported. Passkeys (S4) later.

---

## 0.15.134 — Incidents & Security register (Incidents & Security)
**Added.** A single new register for incidents of their types: safety incidents, near misses, and security events at sites (theft, vandalism/trespass, damaged equipment). Migration `0183` is additive only and touches no existing register or data. (Owner approval 2026-11-26)
- Fields: incident date (mandatory, actual), type (mandatory, from the `IncidentType` list), severity (mandatory, from the `IncidentSeverity` list), cause (from the `IncidentCause` list), description, number of injured, affected materials/equipment, root cause, corrective action, closure date (actual), notes.
- Two fixed levels like all registers (L1 entry, L2 review and approval; decision 2026-11-01). The register row in the responsibility matrix is seeded empty like the precedent of new registers (0076): the supervisor chooses who reads, enters and approves from the matrix screen.
- The three lists (`IncidentType` with five values, `IncidentSeverity` with four, `IncidentCause` with five, among them "bad weather") are managed from Settings > Dropdown lists: add, rename, order, hide; codes are fixed. The cause field also records a day with no execution because of weather (owner request 2026-11-27).
- The `incidents` permission unit in the grid with no seeded grant (it starts with system supervisors, and the supervisor distributes it from Roles and responsibilities) — no permission widening.
- The side menu key in the catalogue, the upload/download form `TPL-INCIDENTS` (matching keys: site + date + type), and the register list within site registers and the main export (a separate sheet, not part of the unified master file).
## 2026-11-27 (RelatedRecords): "Related records" panel in the record form (migration 0324, contract 0.15.224)

**Added.** Read-only. In the form of any saved record, a panel appears showing the records the record points to (procurement order, risk, closure receipt) and the records that point to it (warehouse receipts, dismantling, issues, quality, vehicles, advances), with a link opening each record. They are read from existing link fields; no new value is stored.

**Permissions.** No change. A group appears only to whoever has the right to view the other register in the record's territory (responsibility matrix), and the panel does not appear if there are no links.

**Database.** Migration 0324 (additive only): the `record_related` and `related_item` functions. The list of related fields is in the function; adding a new link later is one line. No table and no data.

- **Flaky test fix:** The procurement card test in the dashboard waited only one second for the first page render, so it sometimes failed under CI pressure. The timeout became 8 seconds. Test only.
- **Flaky test fix:** Dashboard card tests (permits, readiness, contractors card, quality, S-curve) waited only one second for the first page render, so one of them sometimes failed under CI pressure. The timeout became 8 seconds. Test only.
- **Fix (migration 0361):** The "Objectives" card returned to the dashboard cards catalogue in Settings. Migration 0300 redefined the function from old text, so it dropped it after 0260. The same repetition-safe addition, and nothing else changes.

---

## [Unreleased] — Recurring preventive maintenance schedules (item 9)

- **Added**: A new screen in Settings > Screens > "Preventive maintenance": each schedule specifies a register, a site, field values, repetition (every N weeks or months) and the next due date. Schedules are saved in the `settings` table under the `pm.schedules` key (with no new table), and every saving is with reason, version (If-Match) and audit log, and needs `admin.settings` editing.
- **Drafts only**: Nothing is created by a timer. When the due date arrives, a "Maintenance due" bar and a "Create draft" button appear on the register screen; whoever has the creation right in that register presses it and a single draft is saved (entry status) **in their name** through the same creation path for the register, so their permissions and region and field rules apply as they are, then it passes through the usual review and approval. After that the due date advances (one draft per press, with no accumulation).
- Contract 0.15.161: `GET`/`PUT /settings/pm-schedules` and `POST /pm-schedules/{schedule_id}/generate`. Migration 0261 (additive: functions only, no deletion or editing). No widening of any permission. Arabic and reverse (RTL) are supported. The screen is registered in Settings and linked from each register screen.

---

## [Unreleased] — Temporary support access (Security, S2, migration 0291, contract 0.15.191)

- **Security/Added**: A guarded setting `security.support_access` (off by default) in Settings > Security > Support access. When turned on, the admin grants a single person limited editing rights (templates, fields, documents, warehouse items) for a specified number of hours (maximum 72, default 24), and they end automatically and can be withdrawn immediately, individually or "Withdraw all".
- The grant is an ordinary delegation with a reason starting with `[support-access] `: no new table, no widening of any existing permission, and no read right. No re-delegation. The limit is 30 grants per admin per hour and 10 per minute. Every change requires a reason and higher-step verification and is recorded in the audit.
- Plan B (read-only viewer) is deferred for the owner's decision. No deletion of any data. Arabic and English (RTL) are supported.
## [Unreleased] — Rotating week plan with rollover (item 10)

- **Added:** A "Week" tab in the day plan (My work ← Daily plan, `?tab=week`): the seven days of the week side by side, a row for each site and its status each day (planned / within target / below target), a counter for each day, and navigation between weeks.
- **Added:** A "Rollover" button for each day showing below-target sites not present in the next work day plan and adding them to it with the existing add-site call. Daily plan permissions are as they are (L1 for the region, and the unlocked day), so there is no widening of permissions.
- Interface only: no migration and no change to the contract; calculation is from `GET /daily-plans` for each day.

- **A3 — Expiry radar (migration 0360):** A daily job writes an in-app notification to the holders of the register's matrix cell (levels 1, 2 and 3 by region) before expiry of: `valid_to` in Permits & HSE, `lease_expiry_date` in Acquisition, and `billing_conversion_date` in Grid Power. The notification is once for each record, date and step (30 / 14 / 7 days). Deadlines are in the `expiry.radar` setting (default 30/14/7) and are edited later from Settings (item E6). No new table, no change to permissions, and permissions are from the matrix only. No email unless the admin adds the `expiry_radar` type to `mail.notification_kinds`.
- **Email policy (migration 0364):** A general switch for notification email, an "internal only" or "internal and external" mode with the internal domains list, and a switch and mode for each notification type (Settings ← Alerts ← Email). The default is as it is today: enabled, internal only. External addresses require external mode and turning off the security lock "Prevent public sharing". Security alerts do not stop. `expiry_radar`, `approval_digest` and `weekly_digest` were added to the types catalogue. Every change is audited. No new table.
- **Derived values between registers (migration 0363, contract 0.15.260):** Rules in the `derive.rules` setting (Settings > Registers > "Derived values between registers") specify the value a register shows from another register: the source record's company or a field from it, by linking through a field in the target record or by the same site. The two previously programmed rules (Grid Power and Optical Fiber contractor from Procurement) became the first two rules with no change in behaviour. Only the specified value (`RegisterRecord.derived`) appears to whoever has the right to see the target record even without permission on the source register, the source record never appears, and it is calculated on reading and not stored. The first reading for each person for each rule every 10 minutes is recorded in the audit (`derive_disclosed`), and editing rules is with reason and If-Match and audited. No new table and no change to the permission core or any grant or role. An unbuilt proposal: a "fill on approval" mode for each rule, and linking Site Master columns by the same rules.
- **A9 — Daily digest of what awaits your approval (migration 0362):** A daily job writes one notification per day in the app for each person with the number of tasks and register records waiting at their level (review or approval) according to the matrix cell, with the number that exceeded the waiting duration (default 3 days). The level a specific person received is calculated for them alone. No notification for whoever has nothing waiting. The `approvals.digest` setting (`stale_days` and for each register its limit later within item E5). No new table, and no change to permissions. No email unless the admin adds the `approval_digest` type to `mail.notification_kinds`.

---

## 2026-11-27 (MatrixSimulate): "Who approves?" simulation in the responsibility matrix (0.15.152, migration 0252)

**Added.** An admin-only screen in Settings > Workflow > "Who approves?", read-only: the admin chooses a site and a stage task or a register and sees who will hold level L1 and level L2 now: the decisive cell (task cell before stage cell, and region cell before default), its rule, the active persons and how they reach the level (by name, role or group), and if no one holds it, who can act through the admin path (system admins and delegates). The route is `GET /matrix/simulate` and the function is `matrix_simulate` (its owner is pmis_definer, for the admin or whoever has permission on `matrix`).

**Security.** No writing, no notification and no widening of any permission; the function is STABLE and restricted to the admin. No change to the permission mechanism.

## 2026-11-27 (MatrixCoverage): Responsibility matrix coverage screen (0.15.94)
## [Unreleased] — Free analytics on any view (item 8)

- **Added**: An "Analytics of this view" button in the toolbar of each register (list, wide table, board, map): it counts visible rows by approval status or any list or yes/no field, and aggregates any numeric field (sum, average, smallest and largest).
- It reads only the rows loaded on the screen: no new request, no new permission and no hidden field. If the view has more rows than loaded, the panel says how many rows were calculated.
- Arabic, reverse (RTL) and reduced motion are supported. No migration and no change to the contract. It is not an indicators dashboard card or a setting, so there is no registration in Settings.


---

## [Unreleased] — "+ Filter" filter on additional screens (trial)

- The advanced conditions filter (`UnifiedFilter`) was added to: users, assignments, warehouse movements, audit log, security log. It narrows the list only, and does not change who sees what: each screen checks the same permission as its list.
- In the audit and security logs, the filter is applied to the output of the log functions (scope and IP hiding inside the functions as they are), and to the latest 20000 visible records, and a note to that effect appears. CSV export does not apply the tree.
- No migration and no change to the contract.

## [Unreleased] — L4: Time in each status report

- The workload page (Workload) has a new "Time in each status" section: the median and P85 of work days for each stage (for tasks) or for each register (for Registers records) and by region, for completed stays only. It uses the existing report `GET /reports/state-durations` with the same permissions, and calculates only the regions the user has the right to read.
- Interface only: no migration and no change to the contract or permissions.
- **Flaky test fix:** The "Load" test (X5) pressed the re-support button before `useMe` arrived, so it sometimes failed in CI. It now waits for the button to appear. Test only.
- **L5 — Integrity check as a job at a long chain:** The two verification buttons in the audit log and security log already exist. What is new: when the chain exceeds the limit allowed for a single request (`integrity_too_large`), a card appears showing "Start the check as a job" and opening the integrity checks screen instead of only an error message. Interface only, with no migration.
- **Fix:** The symbolic link `apps/api/node_modules`, which entered the repository by mistake with #281, was removed, and `node_modules` was added to `.gitignore`. No effect on the application.

---

## 2026-11-27 (UiPanel): Side notifications panel behind the bell (item 8)
**Added**
- A new `panel` section inside the guarded `ui.features` setting (Settings > Screens > Interface): the way the bell opens (a small window as it was, or a panel sliding from the line-end edge), panel width (narrow, medium, wide), and showing tabs (all, unread, priority).
- The side panel: reverses its direction in Arabic (RTL), closes with Esc or by clicking outside it, traps focus, and respects reduced motion; it reuses the priority list from the `inbox` section.
**Decisions**
- The default keeps the current behaviour (the small window), so nothing changes before the supervisor edits the setting.
- Migration 0282 is additive only: it replaces `ui_features_seed()` and `ui_features_validate()` with the 0281 text with a `panel` branch; no table, no permission widening and nothing public. Contract 0.15.251. The bell was extracted from `Shell.tsx` to `NotificationPanel.tsx`.

---

## 2026-11-27 (UiInbox): Inbox tabs and adjustable priority (item 6)
**Added**
- Tabs on the incoming page: All, Priority, Mentions, Tasks, Approvals, System, and the number of loaded items in each tab. The tab is saved in the link (`?tab=`).
- A new `inbox` section inside the guarded `ui.features` setting (Settings > Screens > Interface): showing or hiding tabs, the tab opened first, and which notification types count as priority (the default list is the previous built-in list, so nothing changes before editing).
**Decisions**
- It builds on the existing incoming priority (#305) and does not duplicate it: priority is still derived from the type and not stored.
- Migration 0281 is additive only: it replaces `ui_features_seed()` and `ui_features_validate()`; no table, no new function and no permission widening. Contract 0.15.250 with no new route.
## 2026-11-27 (Goals): Goals with automatic progress in the dashboard

**Added.** A goal counting the sites that reach a milestone task (such as MS6 / On-Air) in a region or in all regions during the current month, quarter or year. Progress is calculated from approved tasks by the same rule as the On-Air counter (active non-cancelled site, actual date within the period, distinct count) and is not entered manually. Contract 0.15.160, migration 0187 (`db/sql/186`).
- `GET`/`PUT /settings/goals` and `GET /goals/progress`; goals are in the `settings` table under the `dashboard.goals` key (with no new table), writing through `admin_save_goals` (admin.settings editing for all regions, reason, If-Match, audit log). Progress is calculated with the caller's permission, so they see the rows region rules allow, with no widening of any permission.
- Settings: Screens, Goals (a new section). The goals card is registered in the dashboard cards catalogue (Settings, Screens, Dashboard) and appears at the end of the dashboard until ordered. Fixed goals (sites per batch, monthly On-Air) remain and feed the counter.
- Links from each side: the card to Settings and to the sites list (with region filter), and Settings to the dashboard and to dashboard settings. Arabic/RTL, dark mode, no motion.
- Tests: `goals.test.ts` (API), `GoalsSettings.test.ts`, `goals.spec.ts` (e2e, EN and AR).

---

## 2026-11-27 (UiFeatures): "Interface features" setting + generated avatars + "New" badge (migration 0280, contract 0.15.185)
**Added**
- A single guarded `ui.features` setting in Settings > Screens > Interface, read by every signed-in user and written by the system admin or an `admin.settings` delegate for all regions, with reason, If-Match and audit log (before and after). Each section is a closed object with field errors; coming sections (inbox, lists, hub, mobile) are added by later migrations without changing the gateway.
- Generated avatars (style: gradient, geometric, solid colour, none; shape: circle or rounded square; colours: varied or accent colour only; showing them beside persons in lists). They are drawn with initials (Arabic and Latin) and no image is stored. They appear in the top bar and beside the name in `PersonTag`. Live preview before saving.
- A "New" badge beside a feature that came beside the older way, for a number of days the admin specifies (1 to 90, default 14) from the feature launch date, with turning it off completely.
**Decisions**
- No new permission and no widening: reading is for every signed-in user (screens need it for drawing), writing only through the guarded gateway.
- The migration is additive only; no new table; no deletion.

## Saved views as tabs (feature 3 from the improvements package)

- **Changed:** Saved views now appear as a tabs bar (default view first, then my views, then shared with me) on all screens that use them. Arrows, Home and End move between tabs and are reversed in RTL. On a narrow screen the dropdown list remains. Saving, sharing, moving and disabling are as they are, with no change to permissions, database or contract.
- The "View" menu (size, alignment, density...) is already connected on all seven table screens, so it was not duplicated.

---

## Cross-site timeline for display only (feature 7 from the improvements package)

- **Added:** A "Timeline" layout in the view menu on the sites page (`?layout=timeline`): a row for each site, a mark for each chosen date column (up to 8), a bar from the first date to the last, and a line for today. The site name is a link to its page.
- The same list filters and the same visibility: data is from the existing master rows endpoint (`/site-master/master/rows`), so no new endpoint and no new permission. For display only: the date changes through its task. The first 100 sites are drawn and the percentage is stated under the drawing.
- No migration and no change to the contract. Tests: `timeline.test.ts` and `sites-timeline.spec.ts` (EN and AR).

---

## Row menu with right click and J and K shortcuts (feature 4 from the improvements package)

- **Added:** Right-clicking any row in tables (`.gx-row`) opens a menu: Open, Open in a new tab (if the row has a link), Select/Deselect (if the row has a checkbox), Copy row. The menu uses only the row's existing elements, so permissions do not change. Shift with right click keeps the browser menu.
- J and K move focus between rows, and Enter or Space opens the row as it did. They do not work while typing or with a dialog window open.
- Registered in the shortcuts list (?). A menu with arrows, Home, End and Escape, following page direction (RTL), and respecting reduced motion. No migration and no change to the contract.
- Tests: `RowActions.test.tsx` and `row-actions.spec.ts` (EN and AR).

---

## Incoming priority (feature 6 from the improvements package)

- **Added:** Snoozing to a date and read/unread already exist in incoming, so the set was completed with priority: what needs action from you (a mention with your name, a waiting approval, a returned or rejected task, a stagnant task or one with no responsible person, absence) appears first with a "Priority" badge, and a "Priority only" button keeps it alone (in the link `priority=1`).
- Priority is derived from the notification type and not stored: no migration, no change to the contract and no new permission.
- Tests: `inboxPriority.test.ts` and `inbox-priority.spec.ts` (EN and AR).


---

## Pinning records, recent, and the "changed since last visit" dot (feature 5 from the improvements package)

- **Added:** A "Pin" button on the site page. The side menu shows "Pinned records" (up to 8) and "Recent records" (last 6, with a clear button) beside the existing favourites and recent pages.
- A dot on the record in the side menu if it changed since your last opening: status, stage, number of late, waiting approval, data gaps or locks. It is read from the same site route the page uses, so no new permission; and a site you have no right to see is not marked.
- Saved locally in the browser like favourites. No migration and no change to the contract. Records supported now: sites (existing pages and favourites remained as they are).
- Tests: `recordMemory.test.ts` and `pins-recents.spec.ts` (EN and AR).

---

## [Unreleased] — L3: Numbering sequences screen in Settings

- Settings > Documents > Numbering: a list of numbering sequences (DN, RN, PL, OPEN, ADJ and forms) with their pattern, next value and preview of the next number. The system admin (or settings delegate) edits the pattern, reset, next value, region code and enablement, with a mandatory reason. It used the existing route `PATCH /number-sequences/{key}` with its permissions, version and audit, and the database rejects a value that repeats an issued number. A non-admin sees the list only. No deletion or creation from here.
- Interface only: no migration and no change to the contract or permissions.

## [Unreleased] — L2: Region WL supplier from the warehouse gaps tab

- In Warehouse > Gaps, the system admin (or delegate) now specifies the WL supplier for each region (Cambium or Intracom) from the same tab, with a mandatory reason. It used the existing route `PUT /warehouse/region-vendors/{id}` with the same permissions, version and audit, and the list updates immediately. A non-admin sees the list as it was.
- Interface only: no migration and no change to the contract or permissions.
## [Unreleased] — L1: Dismantle tab on the site page

- The "Dismantle" tab (Dismantle) on the site page now shows the dismantle register records for this site (status, RFD date, work start and end, supervising engineer) with a link to the register. The same register list and the same permissions (filter `site_id`), and whoever has no permission sees a message to that effect.
- Interface only: no migration and no change to the contract or permissions.
## 2026-11-27 (SiteCodePickers): Choosing sites instead of writing their codes

**Improvement.** In the RF & Design register, "Far-end site" (MW Far-end Site) and "Backup site" (Backup Site) are now chosen by searching the sites register instead of writing (with N/A where allowed), and in the risks register "Affected site identifiers" became a multi-choice list. The stored value is the same (site code, or codes separated by a comma), so old data, reports and export do not change.

**Database.** Migration 0323 (additive only): a row trigger verifying that every site code exists (`unknown_site`) and that the backup site is not the site itself (`self_link`), and it prevents only when the value changes, so an old record is not blocked because of editing another field. No change to the contract.

**What did not change and why.** "Site owner identifier" (Site Owner ID) is not a reference to a site but the site number at the tower owner (written to the owner_site_id column), so it remains text. "Cluster identifier" (Cluster ID) has no list route in the API yet, so it remains text and is a later proposal.

---

## 2026-11-27 (IssueRiskLink): Linking the issue to the risk that materialised

**Added.** In the issues register, an optional "Materialised risk" field chosen from the list of risks you see with view permission on the risks register (responsibility matrix). On the risk page, a "Issues resulting from this risk" section with their statuses and dates, showing only issues in your permission regions on the issues register. The risk is not linked to a single site, so site matching is not required.

**Database.** Migration 0322 (additive only): an optional field and a row trigger (not rechecked if the value does not change) and two readers. No table and no new permissions. Contract 0.15.112.

---

---

## 2026-11-27 (WarehouseDocOrderLink): Issue note and return note name the procurement order

**Added.** The issue note (DN) and return note (RN) in the warehouse, for a CW or TE site, can now name the procurement order like the receipt note. Then the purchase request number, purchase/work order number and contractor are read from the order and not written. The same rules: an approved, active order you see with view permission on procurement (responsibility matrix) and at the same site. Stock adjustment (ADJ) alone does not name an order. The procurement order screen shows warehouse documents of all types linked to it. A document without an order remains valid.

**Database.** Migration 0320 (additive only): updating two existing functions with the same name. Contract 0.15.98.

---

## 2026-11-27 (DashOps6): "Quality: Snag and NCR" card in the dashboard (item 6 from the dashboard proposals, owner approval 2026-11-26)

**Added.** Read-only. The `GET /dashboard/ops` route (contract 0.15.203) gains a `quality` section: open Snags (statuses open, fix_uploaded and in_review) and the returned among them, and open NCRs (quality records of type ncr with no closure date) at active non-cancelled sites within scope, the average closure age for each in days, and the first-time acceptance rate (accepted Pass out of the total decided Pass or Fail; the system keeps no retest mark). No amounts. The section needs quality view permission, and without it answers available false. The `ops_quality` card is registered in the dashboard settings directory (migration 0304), so it is shown, hidden and ordered for each tab from Settings > Dashboard, and appears by default because no saved list names it. No table, no data, no grant and no permission change.

---

## 2026-11-27 (DashOps5): "Contractor and supplier performance" card in the dashboard (item 5 from the dashboard proposals, owner approval 2026-11-26)

**Added.** Read-only. The `GET /dashboard/ops` route (contract 0.15.202) gains a `contractor_scorecard` section: aggregating the contractor performance report `GET /reports/contractor-performance` so the card never differs from the performance screen — number of parties by level, note (Snag) completion rate on time, average delay days on late parties, rejection rate (quality test failures / NCR), note and quality totals, and the worst five parties with their worst numbers. With no amounts at all. The section needs contractors view permission and answers `available: false` without it. Migration `0303` is additive only: the card code `ops_contractors` is added to the dashboard settings index by editing the stored function text only, so the rest of the cards are unaffected. No table, no data and no permission change.

---

## 2026-11-27 (DashOps4): "Power and fibre readiness" card in the dashboard (item 4 from the dashboard proposals, owner approval 2026-11-26)

**Added.** Read-only. The `GET /dashboard/ops` route (contract 0.15.201) gains a `gecol_hlc` section in two parts. Grid Power: active non-cancelled sites within Grid Power scope, electrified (power_on_date), waiting aged since the Grid Power request date in bands 0-7, 8-14, 15-30 and more than 30 days, sites within scope with no Grid Power record, and civilly ready and not electrified (CW PAC approval, i.e. task B13, without power). Optical Fiber: the same idea on Optical Fiber scope, in service at in_service_date, aged since the Optical Fiber record request date or the PR date of the linked procurement order, with installed and not in service. Each part needs view permission for its register and answers `available: false` without it. A documentation correction in the same contract: the `pr_wait` and `po_wait` fields from the procurement section are documented nullable as the route actually answers whoever does not have procurement view. Migration `0302` is additive only: the card code `ops_gecol_hlc` is added to the dashboard settings index with re-stating cards 0189, 0190 and 0191 with no change. No table, no data and no permission change.

---

## 2026-11-27 (DashOps3): "Permits and safety" card in the dashboard (item 3 from the dashboard proposals, owner approval 2026-11-26)

**Added.** Read-only. The `GET /dashboard/ops` route (contract 0.15.200) gains a `permits_hse` section on permit records for active non-cancelled sites: status distribution, permits waiting approval (Applied status), sites with no permit record, dated approved permits expiring within 14 calendar days and expired, unlifted work stop orders, and safety checks for open work permits (type starts PTW and status Applied or Approved) — a check is fulfilled only if Done or N/A, and the section shows the number of deficient permits and gaps for each check. The incidents side of item 3 comes with the incidents register (#263). Permissions are as they are: the section needs `dashboard.view` and `permits_hse.view`, and whoever has no right is answered with `available: false`. The interface card `OpsPermitsCard` links to the permits and safety register. Migration `0301` is additive only: the card code `ops_permits_hse` is added to the dashboard settings index by editing the stored function text only, so the rest of the cards are unaffected, so the card appears by default and is managed from Settings > Dashboard. No table, no data and no permission change.

---

## 2026-11-27 (PartyContractDatesDerived): Contract end date from a single source

**Improvement.** Contract dates (start and end) for the contractor have their sole source in its contracts table; the company columns `contract_start` and `contract_end` remain a mirror updated automatically at every contract change: earliest start and furthest end among active contracts (an open contract with no end leaves the end empty). A company with no active contract keeps its old value and is not erased. No new field and no change to interface, contract or permissions.

**Database.** Migration 0212 (additive only): a function, a trigger and an initial mirror update. The contractor performance screen reads from contracts first, as it did.

---

## 2026-11-27 (MatrixCoverage): Responsibility matrix coverage screen (0.15.96)

**Added.** An admin-only screen in Settings > Workflow > "Matrix coverage", read-only: for each stage or register row, and for each region and each level (L1 and L2), it shows the cell that decides (region cell before default as the approval engine finds it), the number of assignees and the number of who can actually execute. The two states: `empty` (no cell or no assignee) and `no_active_holder` (assigned but no one active can). With a summary, "Gaps only" filtering and filtering by region and unit, and links to the matrix screen. `GET /matrix/coverage` (needs `admin.matrix`). No migration, no writing and no permission widening.


---

## 2026-11-27 (DismantleClosingRnLink): Closing a dismantle part with the warehouse return receipt

**Added.** In the dismantle register, the signed, received return receipt (RN) from the warehouse can now be chosen to close the part (a list of the site receipts and part type: CW or TE). When chosen, the receipt reference is read from the document number and not written manually, and the existing closing rule is verified by the link. The written reference continues to work for whoever does not link (old records or a receipt outside the system). Receipts appear to whoever has view permission on the warehouse in the receipt region (responsibility matrix), and the receipt must be from the same site and same part type.

**Database.** Migration 0321 (additive only): a new optional field, a row trigger and a list reader. No table and no new permissions. Contract 0.15.110.

---

## 2026-11-27 (Motion): Unified motion system and reduced motion option

**Added.** A single file `styles/motion.css` for motion durations and curves (fast, basic, slow) and named effects (appear, rise, window, hover lift, progress fill, loading shimmer) following page direction (RTL). A single reduced motion rule: the operating system setting or the user's choice stops every transition and motion. No migration, no change to the contract and no permission widening; the choice is saved in the browser like theme and language.
- Settings: Screens, Motion (a new section): automatic or reduced, with preview, replay and a link to table settings (display).
- Applied to dialog windows, pop-up messages, dashboard cards, the milestone line, progress bars, and loading skeletons; charts (ECharts) and the sites map also respect the choice.
- Tests: `motion.test.ts`, `motion.spec.ts` (e2e, EN and AR, and system setting).




---

## 2026-11-27 (DashOps2): "Progress curve" card in the dashboard (item 2 from the dashboard proposals, owner approval 2026-11-26)

**Added.** Read-only. The "Progress curve" card shows planned against actual from the saved weekly snapshots of project status (frozen values at their dates from `GET /project-status/snapshots`, existing since 0.7.2 — no new route and no recalculation), weekly velocity (average of the last four real periods, attributed to the week), the date at which the actual curve reaches 100% at this velocity (no forecast when the curve is flat or declining), and the plan index (actual/planned) as saved. The card has no new data at all: it completed an existing foundation unused in the interface. Migration `0300` is additive only: the card code `ops_scurve` is added to the dashboard settings index, so it appears by default and is managed (show/hide/order for each tab) from Settings > Dashboard. No change to the contract (no change to routes or shapes) or to permissions.

---

## 2026-11-26 (DashOps1): "Procurement and materials" card in the dashboard (item 1 from the dashboard proposals, owner approval 2026-11-26)

**Added.** Read-only. A new route `GET /dashboard/ops` (contract 0.15.98) with a `procurement` section: open orders (order status is not among the closing statuses in contractor rules, the same rule as the contractor performance screen), ages of purchase requests without a purchase order and ages of open purchase orders in calendar days in bands 0-7, 8-14, 15-30 and more than 30, and material status from `warehouse_site_qty` on active non-cancelled sites: receipt percentage (dispatched against requested), number of deficient sites, largest deficient items with the site contractor (party of the site's latest open order; unattributed in its absence), and deficiency per contractor. No prices appear (no price is stored on the procurement record; the financial summary is a separate restricted card). Permissions are as they are: the section needs `dashboard.view` and `procurement.view`, materials need `warehouse.view`, and what the reader has no right to see answers `available: false`. Migration `0197` is additive only: the card code `ops_procurement` is added to the dashboard settings index, so the card appears by default and is managed (show/hide/order for each tab) from Settings > Dashboard. No table, no data and no permission change.## 2026-11-26 (ProcHlcReady): Approving Procurement with Optical Fiber scope notifies those who enter Optical Fiber execution data (migration 0174)

---

## Dashboard: clearer display (6 improvements)

- Issues card: a single switcher (responsible / classification / cause) instead of three successive charts.
- An "and N others" line under charts truncated at 8 rows.
- A data basis line in performance, path, streams, health, agreement, issues and delay cards (live / snapshot / calculated up to a date).
- Regions table: a small bar for each status share of the region's total sites.
- Unified number formatting (thousands separator, Latin numerals) in the edited cards.
- Arabic axis labels are not truncated at 100 pixels.
- No change to server, permissions or database.
## 2026-11-26 (HistoryFieldDiff): "History" tab shows before/after for each field (contract 0.15.94, no migration)

**Added.** In the history tab for a register entry and for a task, a "Field changes" list: for each save the user, time and source, and for each changed field the value before and after. The source is the existing audit table (`audit_field_changes`) through `GET /audit-log/field-history`, in which `field` became optional. It appears only to whoever has the right to read the audit log (the same rule as the field history icon), and the value of a field hidden from the user by a field rule does not appear, nor financial advance amounts for whoever does not see them. Read-only and no new permission.
## 2026-11-26 (SearchTasksWarehouse): Global search includes tasks and warehouse items (contract 0.15.93, no migration)

**Added.** Two new groups in global search (Ctrl+K): "Tasks" and "Warehouse items". Tasks: search by code and name (Arabic/English) and site number, appearing only for sites the user has the right to see (the same sites register permission and the same regions, and row security remains effective), and the result opens the task inside the site page. Warehouse items: by code and name, needing view permission on the warehouse (like the items list). Read-only, no new permission, and a group the user does not read is omitted with no error. No migration: matching is by the same normalisation function `search_norm`.

## 2026-11-27 (SecurityLockKeys): Lock switches for the admin, preventing public sharing and disabling export (migration 0290, contract 0.15.190)
**Added**
- Slice S1 from the security section (owner decision 2026-11-27): Settings > Security > "Lock switches". Two switches turned on by the system admin alone (no delegate): "Prevent public sharing" and "Disable export". Both are **off by default**.
- `GET` and `PUT /settings/security-locks`: everyone reads, changing is with reason, an additional verification step (step-up) and `If-Match`, and is recorded in the audit log `security_locks_update` with values before and after. Turning off is as easy as turning on, so the admin cannot be locked in.
- Disabling export is enforced in the server: every route that outputs data as a file (starting Master export and downloading it, documents ZIP, library archive, Master import report, announcements results CSV, My work calendar, dashboard and daily plan export, registers export and activity report) responds 403 `action_forbidden` with `errors[0].code = export_locked`. Blank templates and uploaded documents are not export, so they remain open. A static test fails if an export route is added without `@ExportAction()`.
- Preventing public sharing: there is no public link in the system today. The switch and the `SecurityLocksService.assertSharingAllowed()` service are ready for any later feature that creates a public link, and it must call it before creation.
**Decisions (the safest option)**
- An additive migration: a guarded setting (`settings_guarded_keys`) and four functions, with no table (no change to `data_reset_plan`). No widening of any permission, no change to sign-in and sessions, no data deletion.

## 2026-11-26 (ProcHlcReady): Approving Procurement with Optical Fiber scope notifies those who enter Optical Fiber execution data (migration 0174)
**Added**
- When a Procurement record with Optical Fiber scope is approved (and the site is known), an internal notification "Procurement approved: Optical Fiber execution data can be entered" reaches the entry-level holders of the Optical Fiber register row in the site region, with a link to the Procurement record. Holders are from the responsibility matrix (`reg_entry_holders`), no new permission.
**Decisions (the safest option)**
- It reuses the existing notification type `register_assigned` (user preferences and notification policy apply as in every register notification). No new type and no change to the contract.
- No notification if the site has a current Optical Fiber record, or approval is direct historical, or during initial loading, and the approver themselves is not notified.
- An additive migration: a function and trigger only, with no table (no change to `data_reset_plan`), and no change to permissions.
- Grid Power has no scope in Procurement (Q56): its flow is a separate decision. The site's appearance in the Optical Fiber register already happens through the derived link `procurement_record_id`.
---

## 2026-11-27 (IssueQualityOrderLink): Linking the issues register and quality register to the procurement order

**Added.** The issues and quality registers can now name the relevant approved, active procurement order (an optional field chosen from a list). Then the contractor is read from the order itself and not written manually, so "Contractor performance" sees these issues and quality checks (the contractor column in them had no path from the screen). Orders appear to whoever has view permission on the register itself and on procurement in the order region together (responsibility matrix), and the order must be at the same site.

**Database.** Migration 0195 (additive only): an optional field for each register and a row trigger. No table and no new permissions. Contract 0.15.95.

**Open.** Defect notes (snags) are not a register among the order registers, so their contractor is specified from the task path and was not changed here. Choosing the contractor manually in the absence of an order is a later proposal.

---

## 2026-11-27 (OrderPickersDispatchAdvances): Choosing the procurement order in vehicle booking and financial custodies

**Added.** The "Task (procurement register)" field in the vehicle booking and financial custodies registers was text written manually although the system fills it automatically when creating the task. Manual entry now has a choice list from approved, active procurement orders (the same warehouse list). Orders appear to whoever has view permission on the register itself and on procurement in the order region together (responsibility matrix), with no widening of permissions at all.

**Note.** Showing bookings and custodies on the procurement order (task section, its readiness and the open custodies warning after closure) already exists in migration 0076, so it was not duplicated. No migration and no new table. Contract 0.15.92.
## 2026-11-27 (RegisterTriage): Entry triage for the issues and change control registers (accept / reject / merge duplicate / defer)

**Added.** The "Issues" and "Change control" registers now pass through a single entry triage before the usual path: every new record (and every new issue) enters the "Waiting triage" queue. The second-level owner (approver) in the register row of the permissions matrix decides a single decision: **Accept** (the record continues its path), **Defer** (it remains in the queue with an optional note), **Reject** (mandatory note and verification with an additional step; the record is cancelled), **Merge as duplicate** (the remaining record is named, with a note and additional verification; the record is cancelled and linked to the remaining one and the merge is recorded in its comments path). The system admin decides only when there is no level owner at all, exactly as in approval. The record creator receives a notification of the decision. In the interface: an "Entry triage" card in the record drawer with the four decision buttons, a triage status badge in the records list, and a "Triage status" filter. The decision appears in the record path (History) with its four new actions.

**Database.** Migration 0340 (additive only): the `triage_enabled` column in register definitions (enabled for the two registers only), five optional `triage_*` columns in `register_records` with a partial index for the queue, a trigger making every new entry "Waiting triage", and the `reg_triage_act` function (SECURITY DEFINER with no permission widening) checking permission, version and additional verification, auditing (`register_record_triage`) and notifying. The mirror `db/sql/339_register_triage.sql` is identical.

**Contract 0.15.240.** `POST /registers/{register_key}/records/{record_id}/triage`, `RegisterDefinition.triage_enabled`, `RegisterRecord.triage`, the `triage` filter in the records list, four new actions in `RegisterRecordStep.action`, and the notification type `triage_decision`. No change to grants, roles or defaults.
---

## 2026-11-27 (SiteDuplicateWarnings): Site duplication warning at creation (0.15.157, migration 0257)

**Added.** An exactly matching site code was already rejected (0.14.0). Warnings that do not prevent saving were now added: a site code that almost matches another (without regard to uppercase letters, hyphens and spaces), an English or Arabic name matching a site or a waiting draft, and coordinates less than 100 metres away. They appear on the "New site" screen after saving and beside every open draft (and the second level sees them at approval). A match in the same region names the site; in another region it says only that it exists, without code or name. They work in all creation ways because the `site_new_clean` function was wrapped by a new function (the old became `site_new_clean_core`). An additive migration only, with no permission widening.
## 2026-11-27 (BackupMissingAlert): Alerting the admin when a successful backup is absent within 24 hours (0.15.130, migration 0240)

**Added.** If no backup succeeded within the last 24 hours (the logs data reset reads: source `backup`, event `backup_ok`), a new security alert `backup_missing` is raised through the existing security alerts channel (bell and email for admins according to alert settings) with a line in the system log (source `backup_check`). The daily `backup_check` job runs every 6 hours and is raised only once per day. The default severity is "High" and can be changed from alert rules like the rest of the rules. An additive migration only (the rule constraint and the `backup_missing_check` function), with no permission widening and no security change.

---

## 2026-11-27 (MasterExportSchedule): Scheduled master export (0.15.151, migration 0251)

**Added.** In Settings > Data > "Scheduled export": each user specifies for themselves a recurring master export (daily, weekly on a specified day, or monthly on a day from 1 to 28) for the full master or chosen parts (up to 5 schedules for each user). **No background job works in a person's name:** when the schedule time arrives, export starts when its owner opens the export page in the application the next time, with their own session and permissions at that moment, through the same manual export route, then the file appears in their exports list. This sentence is written explicitly on the screen. If starting is impossible (a permission was lost, for example), the reason is recorded in the schedule and the next time is awaited. Each user sees their schedules alone, and creation, editing and deletion are recorded in the audit log.

**Security.** No permission widening and no new identity for jobs. The migration is additive only: a protected setting key `master_export.schedules` and five functions (`export_schedule_*`) working on the caller's items alone.

**Test.** `test/export-schedules.test.ts` (API) and `exportSchedules.test.tsx` (interface).
## 2026-11-27 (RecycleBin): Recycle bin for void records (Void) (0.15.150, migration 0250)

**Added.** In Settings > Registers > "Recycle bin" (system admin only), a list of voided register records within the retention duration (default 90 days, from 30 to 730 and edited with reason), with who voided, void reason and last restoration deadline, and filtering by register and text search. The "Restore" button returns the record as a draft (level 1) to pass through workflow again, with reason, an additional verification step and version (If-Match). Restoration is prevented if a newer open copy exists or another record for the site in a "one record per site" register (Grid Power and Optical Fiber), and the reason appears in the line. No record is deleted, and history and audit remain (`register_record_void` then `register_record_restore`, and duration editing `recycle_bin_retention_update`).

**Security.** No permission widening: reading, restoration and duration editing are for the system admin only and enforced inside SQL functions (`recycle_bin_json`, `admin_restore_register_record` and `admin_set_recycle_retention`), and the `recycle_bin.settings` key is protected like the rest of the settings keys. The migration is additive only (a setting key and three functions).

**Test.** `test/recycle-bin.test.ts` (API) and `recycleBin.test.tsx` (interface).

---

## 2026-11-27 (ColumnDefaults): A default value for each column in registers (0.15.154, migration 0254)

**Added.** In Settings > Registers > Columns, a new "Default value" column and a button to specify it (for simple columns: text, number, currency, percentage, date, yes/no, list, multi-list, email, phone, link). The new record form prefills this value and shows a "Prefilled" label until the user edits it. The route is `PUT /registers/{key}/fields/{code}/default` and the function is `admin_reg_field_default_set` (system admin or `fields.edit` delegate, mandatory reason, audit `register_field_default`); the value is validated by the same register rules, and a list by its active values.

**Security.** The server does not fill the value itself: import and API calls do not change, no existing record is edited, and no new template issue is issued. No permission widening. An additive migration: the `default_value` column in `register_fields` and a single function owned by pmis_definer.

## 2026-11-27 (MySessions): "My sessions" page in the profile (0.15.153, no migration)

**Added.** In "My profile", a "My sessions" section: devices signed in with my account (browser, system, sign-in time, last activity and IP address), with a button to sign out of any other device and a button to sign out of all other devices. Routes: `GET /me/sessions`, `POST /me/sessions/{id}/revoke` and `POST /me/sessions/revoke-others`.

**Security.** The user's own sessions only (404 for another's session), and the current session is not ended from here (usual sign-out). No new permission and no widening: the operation only narrows access, so it does not require enhanced verification. It is recorded in the audit log and security log. No migration: current permissions on `user_sessions` suffice.

## 2026-11-26 (I18nMissingKeys): Missing translation keys and a CI check for them

**Fix.** Raw keys appeared in the interface because six keys used in `t()` do not exist in `en.json` and `ar.json`: `common.error`, `regcols.move_up`, `regcols.move_down`, `syslog.system`, and originally `board.more` and `locks.gaps` (with the missing Arabic plural forms `zero/two/few/many`). They were all added in Arabic and English. A test `src/i18n/missingKeys.test.ts` was added that fails in CI if a literal `t('a.b')` key without `defaultValue` is used in code and it does not exist in either file. No change to the contract or database.
## 2026-11-26 (ReactRouter7): Updating react-router-dom to 7.18.7 (two medium vulnerabilities)

**Security.** `react-router-dom` from 6.30.6 to 7.18.7 to close two medium vulnerabilities: open redirect through the backslash in `<Link>` and `useNavigate` (GHSA-wrjc-x8rr-h8h6), and constructor injection in `deserializeErrors()` at server-side hydration (GHSA-337j-9hxr-rhxg). The application uses `BrowserRouter` only and import from `react-router-dom` as it is, and the code edit is only two lines: `useTransitions={false}` on `BrowserRouter` (and on `MemoryRouter` in tests) because version 7 executes every navigation inside `React.startTransition` by default, and this delayed screen display in e2e tests; with `false`, version 6 behaviour remains. No change to the contract or database. (Owner approval 2026-11-26)
## 2026-11-26 (GitleaksHistory): Secrets check on the full git history in CI

**Security.** The "Secrets (gitleaks)" job in `.github/workflows/security.yml` used to check current tree files only (`--no-git`). A second step was added checking the whole git history (`fetch-depth: 0`) with the same configuration file `.gitleaks.toml` and hiding values (`--redact`), so the job fails if a secret is found in any old commit. The check was tried locally on 730 commits with no results. No change to code, contract or database. (Owner approval 2026-11-26)
## 2026-11-26 (Zod4): Updating zod to 4.6.7 in the server (memory consumption vulnerability)

**Security.** `zod` in `apps/api` from 3.25.76 to 4.6.7 to close GHSA-mrhx-c7xc-m3w5 (memory exhaustion when validating large constrained sets). Code edits are small and behaviour is preserved: `z.record(...)` now takes a key and a value (19 places); `z.string().uuid()` became `z.guid()` because zod 4 rejects identifiers not matching RFC while zod 3 accepted any eight-four-four-four-twelve; and error codes in `errors[]` remain as they were (`invalid_string`, `invalid_enum_value`, `invalid_literal`, `unknown_field`) after zod 4 renamed some of them. No change to the contract or database. (Owner approval 2026-11-26)

---

## 2026-11-26 (FkIdColumns): Foreign key constraints for identifier columns

**Added.** Six columns carried a company, team or defect note identifier with no `REFERENCES` constraint: `procurement_records.party_id`, `team_id`, `snags.responsible_party_id`, `issues.party_id`, `quality_inspections.party_id` and `snag_id`. A constraint was added for each after checking orphans: if no orphans exist, the constraint is validated (NOT VALID then VALIDATE), and if they exist, the constraint remains NOT VALID, so every new or edited record is checked without touching the old, and the number of orphans is declared. The `fk_orphan_report()` function repeats the check later.

**Database.** Migration 0182 (additive only): no deletion, no row editing, no permission change and no new tables. Deletion is RESTRICT for companies and teams (hidden, not deleted), and SET NULL for `quality_inspections.snag_id` because data reset deletes defects before inspections. No change to the contract.

---

## 2026-11-26 (WarehouseProcurementLink): Linking the warehouse receipt to the procurement order

**Added.** A warehouse receipt (PL or OPEN) can now name the approved, active procurement order it belongs to (an optional field chosen from a list). Then "Purchase request number", "Purchase / work order number" and "Contractor" are read from the order itself and not written manually (owner principle: registers feed each other and a value is not written twice). A receipt without an order remains correct. In the procurement register, an approved order shows a "Warehouse receipts on this order" section.

**Database.** Migration 0181 (additive only): four fields (one optional and three derived), a row trigger verifying the order and filling the derived, and two read functions subject to row security. No new table, no permission widening and no deletion.

**Contract 0.15.91.** `GET /registers/warehouse/order-options` and `GET /registers/procurement/{entity_id}/receipts`, and new codes `receipt_only` and `order_other_site`.

**Open.** Records prior to orders cancelled later keep their derived values (history). Linking DN/RN receipts to the order is not required now.

---

## 2026-11-26 (ProcScopeFlat16): Delivery scope list in procurement — 16 flat main values

**Added.** The "Delivery scope" list (`ProcScope`) in the procurement register became a flat main list of 16 values in the following order: Full civil works (CW), Tower Erection, Site Adaption, Grounding (new), CW Dismantle, TE Dismantle, TE Installation, STA, ST, Power Grid Power (Power (Grid Power), new), Optical Fiber, Survey, Acquisition Visit, Inspection, Maintenance, Emergency. Migration `0173` is additive only: codes did not change, and no value was deleted or hidden; CW was renamed to "Full Civil Work" and Optical Fiber to "Optical Fiber" with codes remaining as they are, and the sixteen values were reordered (sort_order 10–160). Adding the Grid Power value does not lift the existing rejection: creating a procurement record with Grid Power scope is still rejected `wrong_register` (it is lifted with P1). All values are editable from Settings > Lists (add, rename, order by dragging or arrows, hide/show). No change to the contract (data change only). (Owner design 2026-11-26)

---


## 0.15.90 — Contractors package (B1): Grid Power and Optical Fiber contractor from Procurement by site code (no migration)
**Changed**
- `RegisterRecord.procurement_contractor` (Grid Power and Optical Fiber records only): the company from Procurement by site code, read-only and not stored in the record. Optical Fiber: the company of the Procurement record linked to it; otherwise the company of the site's latest approved Procurement record that has a company. It appears in the "Contractor" slot (read-only).
**Correction to 0.15.88**
- In 0.15.88, the "Contractor" slot in Grid Power/Optical Fiber showed `external_party`, which is the approval party of the record itself (rule Q146: Grid Power is approved by its party and its active contract for Grid Power scope), not the execution company. Display was corrected and no server behaviour changed.
**Decisions (the safest option)**
- No automatic writing of the `external_party_id` column in Grid Power/Optical Fiber: that breaks the Grid Power approval rule (the party must hold an active contract for Grid Power scope). Filling the column remains by a separate decision.
- No migration and no permission change. The flow (site appearance in Grid Power/Optical Fiber when Procurement is approved and engineer notification), licence fields, and team list: later packages with migration 0174.

## 0.15.88 — Contractors package (A): "Contractor" list on Procurement, Grid Power and Optical Fiber (no migration)
**Added**
- `GET /registers/contractor-companies`: active companies with an active contract, with their contract scopes (read-only, requiring `view` on Procurement, Grid Power or Optical Fiber).
- The "Contractor" field in the record form is linked to the existing `external_party_id` column (the server already accepts it): a choice list in Procurement only, and read-only display in Grid Power and Optical Fiber (the company comes from Procurement). Checking the active contract by scope at submission remained as it is.
**Changed**
- The old Grid Power text field `contractor` was hidden from the form only; no deletion and no data change.
**Decisions (the safest option)**
- No migration and no change to permissions or defaults. Licence fields, team list, defect linking and the Procurement to Grid Power/Optical Fiber flow are in package (B) with a separate migration.
- Grid Power and Optical Fiber are read-only (Ahmed decision 21:58): the company comes from Procurement by site code. Automatic filling of the column in the server comes with package (B); until then Grid Power approval requires the company as it did before (no server change).

## 0.15.87 — Package 4A: Derived "stopped at" rows and classification map (migration 0171)
**Added**
- The `issue_task_map` table (task code ← issue classification + disabling cause) prepared from the task group (A1/A3 acquisition, B1/B2 supply, B3/D1 entry, B4 and after civil, C1/C2 Grid Power, C3/C4 fibre, D/F telecom, otherwise other), and every line is editable from Settings > Registers > "Issue classification by task" (with an audited gateway and mandatory reason, no deletion: hiding only).
- `GET /issues/stopped-rows`: derived rows (calculated, not stored). A site is "stopped" if it is not complete or cancelled, the On-Air stage (MS6) has not been approved, and it has a late open task (SLA colour red, the same "late" rule in My Work) or a rejected/suspended one; the row shows the **latest** such task in workflow order (stage then task order). The row closes automatically when the cause disappears.
- `GET/PUT /settings/issue-task-map`. Contract 0.15.87.
**Decisions** (the safest option, for review)
- The definition of "late" is the same My Work definition (SLA red), not a new date, and no change to any clock or number. A task with no map appears "Other / unclassified".
- An additive migration only, no change to permissions, roles or defaults, and nothing public. Writing to the table is withdrawn from `pmis_app`.
- Phase 4B (a single unified table in the issues register with a Remark note and hiding the source) is later, and was not implemented here.

## 2026-11-26 (ContractorPerformance): Contractor performance is calculated automatically (contract 0.15.89, migration 0180)

**Added.** A read-only report in contractor reports (`GET /reports/contractor-performance`) showing for each active contractor: delay days in issues, the rate of late and returned notes (Snags), quality result failure rate, number of procurement orders (open and all), and remaining contract days. Everything is calculated on reading from existing data; no one enters an evaluation and nothing is stored. The level (good, needs follow-up, weak) is the worst among known metrics; a metric whose records are fewer than the minimum does not colour the contractor.

**Added.** Thresholds are editable in Settings, Registers, Contractors (`GET/PUT /settings/contractor-performance`): minimum records (default 3), late notes (10% orange, 25% red), returned (20% and 40%), failure (10% and 20%), and contract end (60 days and 15 days). Editing is with reason and version (If-Match) and is recorded in the audit log under the name `contractor_performance_thresholds_update`.

**Decisions (choosing the safest, for owner confirmation):** The default threshold values are from me and the owner may change them; an inactive contractor does not appear; a cancelled note is not counted; a quality result is counted only if Pass or Fail (N/A and Pending are not counted); an open procurement order is one whose status is not among the closing statuses in contractor rules. Issues do not enter the rates but appear as delay days only, because their limit differs from project to project.

**Security:** No new table, no data and no change to permissions or roles; a single setting key `contractors.performance` protected from direct writing (like `kanban.wip_limits`); reading is for whoever has contractors view and the region rows they see; no deletion; nothing public. The table does not need classification in `data_reset_plan()` because it adds no table; the setting key is treated like the rest of the settings.

---

## 2026-11-26 (SlaExplicitChoice): SLA is an explicit choice for each task and all tasks appear in Settings > SLA (contract 0.15.85, migration 0170)

**Decisions (owner 2026-11-26, conveyed through Main).** When creating a task, SLA is an explicit choice: either specifying it or declaring that "this task has no SLA" (with a short reason), and it is not left empty. Every task appears in Settings > SLA and remains editable. Existing tasks with no rule appear "Undecided" and nothing is decided for them. Draft tasks appear in an "In draft" group. Warning at publishing only, with no prevention.

**Added.** Migration 0170 (additive only): the `task_sla_choices` table (its key is the task code, so it follows the task across copies without touching workflow copy functions; nothing is deleted: undo sets `is_none = false`), the `sla_task_overview()` function (read-only: every active task in the approved version and the open draft with its status `set`, `none` or `undecided`), and the audited gateway `admin_task_sla_none(task, flag, reason)` (requiring `sla_rules` edit permission; rejecting a task that has an active rule). `GET /settings/sla-tasks` and `PUT /settings/sla-tasks/{task_code}/no-sla`. Interface: a "Tasks and SLA status" panel at the top of Settings > SLA (an "Undecided" counter, filter and "No SLA"/"Undo" buttons), a mandatory choice in the add-task form (specifying SLA or "No SLA" with reason), and a warning line in publishing review for undecided draft tasks.

**Safety choices (recorded).** (1) No change to any SLA clock, rule or calculation: a task with no rule behaves as today. (2) No change to permissions, roles or default settings. (3) Existing tasks with no rule are "Undecided" and are not marked "No SLA" automatically. (4) Publishing is not prevented. (5) Enforcement is in the interface (add form); the server gateway records the choice and does not prevent creating a task through the API directly, so it appears "Undecided" and is warned. (6) Editing a draft task SLA is done in the workflow editor (a link from the row), and editing approved tasks is in the rules group below the panel, as it was.
**Open.** Editing draft task SLA inside the same Settings > SLA page (today by a link to the workflow editor).

## 2026-11-26 (DashIssueBreakdown): Breakdown of open issues by classification and cause in the dashboard

**Added.** The issues card in the dashboard shows under the responsible persons columns two read-only charts: open issues by classification (`IssueCategory` list) and by disabling cause (`BlockerReason` list), and each column shows the number of issues and number of sites together (the same two metrics as `by_owner`, Q36). Migration `0172` (additive only) redefines `dash_sec_issues` from its stored definition to add `by_category` and `by_reason`; contract `0.15.85`. Names follow Settings > Lists: renaming or hiding changes the name and does not drop the value, and what has no classification or cause appears in an "Unclassified" / "No cause" group. The card's appearance and scope are as they are.

**Decisions (choosing the safest, for owner confirmation):** Each chart shows the first 8 rows like the responsible persons chart; the number at the column end is "issues · sites"; row ordering is by most, then by code.

**Security:** Read-only; no table, no data and no change to permissions, roles or defaults; nothing public; no deletion. Outside the package: derived "stopped at" rows (package 4) and any clickable treemap card.

---

## 2026-11-26 (GecolHlcCounts): Read-only Grid Power / Optical Fiber counts screen (contract 0.15.84)

**Added.** `GET /reports/gecol-hlc-counts` and the Settings > Data > Grid Power / Optical Fiber counts screen (admin only). It shows the number of the latest issue of each record in Grid Power, Optical Fiber and procurement by status (and procurement by scope), how many Grid Power records have a PR number or request date, how many Optical Fiber records are linked to a procurement request or unlinked, and the number of sites with Grid Power or Optical Fiber scope. The goal: that the owner sees the numbers before any Grid Power/Optical Fiber data move. No migration.

**Decisions (choosing the safest):** Read-only with no button that changes data; access is `admin.settings` view for all regions (the same condition as administrative settings screens), no new permission; no data move in this package.

**Security:** No migration and no change to permissions or roles; SELECT queries only; nothing public.


---

## 2026-11-26 (UsersTestFlake): Fixing a flaky test in user tests

**Changed.** The `PATCH /users/{id} (status)` test sometimes failed with error 409 because it chose a random employee number between 1000 and 8999 that could collide with another user's number. It now chooses from 9000 to 9999 (not used by `makeUser`) with a table check. Test file only.

**Security:** No product code, no migration, no route and no permission change.

---

## 2026-11-26 (IssueOwnerRole): Issue owner can be a role

**Added.** Migration `0169` (additive only): an `IssueOwnerRole` list in Settings > Lists (a value for each active role at migration time, with `pending` status, capable of addition, editing, merging and hiding) and an optional `owner_role` field in the issues register. The submission condition (Q70) became: an internal person, a role, or an external party. The function was edited in place from its stored definition (condition and its message only).

**Decisions (choosing the safest, for owner confirmation):** The list is a copy of roles and does not follow the roles screen later; a role owner is merely a label for the PMO: no notification, permission or approval; old issues do not change.

**Security:** No change to permissions, roles or defaults; nothing public; no deletion. Outside the package: dashboard breakdown by owner or classification.

---

## 2026-11-26 (IssueLists): Issue classification and disabling cause lists, and new fields and automatic number for the issues register

**Added.** Migration `0168` (additive only): two lists in Settings > Lists, `IssueCategory` (10 values) and `BlockerReason` (11 values, the first of them "Uplink Site Not Ready"), with `pending` status and non-critical, and their values are capable of addition, editing, ordering and hiding from Settings. New fields in the issues register: `issue_category` and `blocker_reason` (optional, appearing in the list and filters) and `issue_no` (read-only). Every new issue takes an automatic number `ISS-0001` and so on from a sequence, and a new issue of the issue keeps its number. Old issues are not numbered and their data is not edited, and the free text `pending_issue` remains as it is.

**Decisions (choosing the safest, for owner confirmation):** The number format `ISS-0001` is a choice from me and not an owner decision; value codes are simple words (no underscore), and the full text is in the name; no linking with `RiskCat` in this package.

**Security:** No change to permissions, roles or defaults; nothing public; no deletion or rewriting of existing data. Outside this package: owner by role, dashboard breakdown, "stopped at" rows, and any data move.

---

## 2026-11-26 (Hints): Mouse-hover tooltips throughout the system

**Added.** Every button or link carrying a name only in `aria-label` (icon buttons: history, delete, up/down, rename...) shows its name as a tooltip on mouse hover or keyboard focus, on all screens without editing screen by screen (`AutoHints`). It does not replace any written `title` or `Tip` component. In Settings > Document types, the "Edit", "Publish" and "History" buttons now have a tooltip explaining the action (and disabled publishing says why), in Arabic and English. Next: explaining text buttons in the rest of Settings and grids.
**Security:** Interface only; no migration, no route and no permission change.

## 2026-11-26 (Display): Text alignment option includes header rows

**Changed.** The "Text alignment" option (start / centre) in the view menu was applied to data rows only. Wide table headers (groups row, columns row and what is above them) remained at the start. They now follow the same option in the Site Master wide table and every table using the view menu, and the # column and Site ID column remain in their place. The option itself was already merged in main.
**Security:** Formatting (CSS) only; no migration, no route and no permission change.

## 2026-11-26 (Settings): Editing column name, type and section directly in the Register columns table

**Added (interface only).** In Settings > Registers > Register columns: name, type and section are edited in the cell itself (Enter saves, Esc cancels) beside the pencil, and the pencil, full form and delete button are as they are. The reason (3 characters) is in a single field above the table and is recorded for each edit as it was; each edit issues a new template issue as in the form. The code is read-only (code renaming is not approved). A protected column: name and section only, with no type change. Type directly only for an unprotected column empty of values whose type is simple; otherwise from the form (showing conversion first).
**Security:** No change to permissions, the API or protection rules.

## 2026-11-26 (Settings): Editing the "Warehouse items" column name directly in the table

**Added (interface only).** In Settings > Columns > Warehouse items: the name is edited in the cell (Enter saves, Esc cancels) with a single reason field above the table; up, down, hide and add buttons are as they are. The same shared `InlineCell` component. The rest of the settings tables (contractor rules, team/scope matrix, Kanban WIP, notifications, rules) are already fields and grids edited directly with saving; Lists has quick editing in the row.
**Security:** No change to permissions or the API.

## 2026-11-26 (Settings): Editing cells directly in settings tables (SLA and calendar)

**Added (interface only).** A shared `InlineCell` component: press the cell, edit, Enter or leaving saves, Esc cancels. In Settings > SLA rules: Min, Max, unit, warning % and stop-when-waiting-for-customer cells are edited in the table and saved in the **draft** only (nothing is applied before Publish). In the calendar: date, name and type in the holiday row (saved and recorded with reason). Weights were already edited directly in the draft.
**Security:** No change to permissions, the API or publishing; the reason (3 characters) is required as it was.

## 2026-11-26 (Evidence): Evidence dot beside the date in Site Master

**Added.** A very small dot beside each task date in Site Master: red = a document must be uploaded (missing, rejected or expired), yellow = uploaded and waiting review or approval, green = all documents approved, no dot = no document required. The explanation is in the tooltip. A single read-only `docs` field in the grid cell (contract 0.15.83, additive only). Required documents are taken from mandatory document types (`is_mandatory`) as they are in Settings.
**Added (settings and registers).** In Settings > Document types: "Where the document applies" became a choice list (workflow tasks, registers, defect types) instead of writing, and the mandatory document and condition rule are as they are. The dot also appears in the registers grid beside the row number (the read-only `docs` field in the register record). The tooltip starts with the status in words: upload required / waiting approval / approved. These settings are separate from HTML templates.
**Security:** No change to permissions and no migration; read-only.

## 2026-11-26 (Digest): Weekly digest (in-app only)

**Added.** Migration 0166: the `weekly_digest_notify()` function writes one notification for each person every week (Sunday only, and the daily work calls it) containing the number of open tasks within their scope, how many of them exceeded the SLA maximum and how many are close to it.
**Security:** In-app notification only; no change to any task, permission or setting. It reaches only active users whose current assignment covers the sites unit, and only what falls within their regions is calculated. It is not sent by email unless the admin adds the `weekly_digest` type to the existing `mail.notification_kinds` setting.
**Open:** It needs owner data model review; after SMTP setup he decides whether it is sent by email.

## 2026-11-26 (Registers): The "Filters" and "Export" switches in register columns now work

**Added.** Migration 0167 (data only): all current columns are set to "In filters" and "In export" = true, so no column disappears from any filter or export; and the default value of in_filter became true. After that: the filters builder for register lists does not show a column whose switch is off, and register export (displayed and written columns) does not include a column whose export switch is off. An off switch removes the column from that place only and adds nothing.
**Security:** No change to permissions, deletion or protection; nothing is deleted.
**Open:** Column export remains restricted by the "In template" switch too (a column outside the template is not exported even if the export switch is enabled).

## 2026-11-26 (Settings): Direct "Hide" button in register columns

**Added.** In each "Register columns" row, an eye button: it hides the column from the list, filters, template and export with one click, and clicking again shows it. The column remains active and its data is fully preserved. Protected columns can also be hidden; and a column that is a template key remains in the template (the database says that) and a message appears.
**Security:** Interface only; no change to deletion or protection rules.
**Open:** The "Filters" and "Export" switches are saved but I find no code reading them: the filters screen shows every active column, so they have no effect today. Changing that needs a decision because the old default value of "Filters" is false.

## 2026-11-26 (UX): Task "Timeline" table in the same shape as Site Master

**Visual change.** The Timeline table inside the site (task as column) now has the same appearance as Site Master and register tables: a fixed coloured header, a fixed first column, alternating shaded rows with hover highlighting, the same card frame, the same status badges, unified date formatting, and a keyboard focus ring. Display options (text size, alignment, shading) work on it.
**Security:** Interface only; no API, database or permissions. Identifiers (row-stage-*, row-open-*, task-row) are as they are.
**Open:** Nothing.

---

## 2026-11-26 (UX): Selecting and copying text in settings tables

**Fix.** In "Register columns" and "Lists", the whole row was draggable, so dragging with the mouse moved the row instead of selecting text. Now only the handle (the ⋮⋮ icon) is draggable, and text is selectable and copyable. Ordering by dragging works as it did.
**Security:** Interface only; no change to protection: protected columns (such as delivery, pr_no, pr_date and scope) remain protected and deletion does not change.
**Open:** Column headers in general tables (TableKit) and site dashboard cards are still fully draggable; they were not changed because they are not settings tables.

---

## 2026-11-26 (History): Restoring a previous value for a field in registers

**Added.** The field change history (already existing for audit log readers) now has a "Restore" button beside each previous value inside an entry register record window, for text, numeric, date and yes/no fields only, and for whoever has edit right only. The button puts the old value in the open form as a draft and saves nothing; saving is done with the usual button with all its checks and permissions.
**Security:** Interface only; no migration, no new route and no permission change. Lists and objects are not shown restoration.
**Open:** Restoring task and site fields is not built (the site identity field passes through Change Control).

## 2026-11-26 (SLA): SLA escalation ladder (notification only)

**Added.** Migration 0165: the `sla_escalation_notify()` function is called from the daily job, and writes one internal notification for each (person, task) when an open task exceeds the SLA maximum and its rule specifies `escalation_role` (the field has existed since 0109 and was not used).
**Security:** Notification only; no change to any task, permission or date. It reaches only whoever holds the role now (not deleted, not break-glass) and whose assignment covers the task region and Sites unit. No repetition: a second run adds 0.
**Open:** It needs data model review before merging. Tests (`sla-escalation.test.ts`) run in CI only.

---

## 2026-11-26 (Library): "Templates" page in the library

**Added.** The library is now three pages: Forms (generate and print), Templates (create, edit and deprecate), Archive. The templates page uses the same screens and same server gateways as document settings > Form templates, with no permission change at all (system admin or all-regions delegate). Added to it: a list of all available placeholders with one-click copying and adding as a field link, preview with a real site before approval (draft or effective) in an isolated frame, a warning for an unknown placeholder in the uploaded template, and document type suggestion.
**Security:** Interface only; no migration, no new route and no change to the contract. Preview is the existing preview (it creates no document and consumes no number).
**Added (naming):** The library archive ZIP file names files `DocumentType_SiteNumber_Number_vN.ext` inside a folder for each document type (without the number if no document was generated). Stored names and the rest of downloads are unchanged.
**Open:** Single file download from the archive is still with the current naming (it needs a new parameter in the contract), and server PDF is not yet approved.

---

## 2026-11-26 (UX): Monthly calendar in My work and a guided tour

**Added.** (1) A collapsible monthly calendar on the My work page: my open tasks on the SLA due date or planned date (late in a different colour), navigation between months, and clicking opens the task drawer; for display only and from current data. (2) A guided tour of 5 steps opened from the shortcuts list (`?`) and does not open by itself. With no migration, API endpoints or new permissions.
**Open:** SLA escalation ladder, dependencies, version history and restoration, weekly digest, automation, report builder, photo gallery: they need database functions/tables and are reviewed with testing on PostgreSQL before building.

## 2026-11-26 (My Work): Calendar file (.ics) for my tasks

**Added.** `GET /me/tasks.ics` (contract 0.15.82) returns my open tasks (now and late) as an iCalendar file, an all-day event on the SLA due date or planned date. **Security:** It requires the session like any call, with the same permissions and region scope as `GET /me/tasks` (built above it); no public link and no token. A "Calendar file" button on the My work page. With no migration. Tests: iCalendar writer (escaping and folding) and 401 without a session.

## 2026-11-26 (Site Master): Activity tab

**Added.** The "Activity" tab on the site page shows the audit log for this site only, newest first. It uses the current audit log endpoint, so permission scope (B4) is decided by the server: whoever does not have audit log permission sees a "No permission" notice. With no tables and no new reading. Comments and @mentions already exist in task and register drawers.

## 2026-11-26 (Site Master): Stage timeline (display-only Gantt)

**Added.** On the site page, a collapsible section showing for each stage the baseline, planned and actual dates on a single axis. For display only: no dragging and no date editing; change passes through the current change and permissions path. From current site data with no new reading.

## 2026-11-26 (Workloads): Heat map of open task count

**Added.** On the workloads page, beside the open task count for each person, a density bar relative to the busiest in the list (5 levels in `data-heat`). Display only: from current data with no new reading and no change to reassignment or permissions.

## 2026-11-26 (Site Master): Site summary bar

**Added.** A summary bar at the top of the site page (Site Master): completed stages, current stage, late stages, next planned appointment, and the number of notes, issues and missing documents. It reads only what the current site endpoint returns for this user (no new reading and no new permissions). A unified activity flow has not yet been built.

## 2026-11-26 (UX and Site Master): Keyboard shortcuts

**Added.** `?` opens the shortcuts list, and `g` then a letter (d sites... etc.: dashboard, sites, My work, approvals, incoming, messages, workloads, status updates) to move. They are ignored while typing or with Ctrl/Alt/Meta. Navigation only: permissions are applied on each page. With no migration and no contract.

## 2026-11-26 (Dashboard): Large screen mode, copy link, quick add, verifying `next`

**Added.** (1) Screen mode (`/dashboard?tv=1`): the dashboard alone with no menu or top bar, larger size, data refresh every minute, exit with a button or Esc; the same data and permissions. (2) A "Copy link" button on the dashboard (an authenticated link only: whoever opens it signs in and their permissions apply). (3) A "+" button in the top bar for quick add (directing only to current pages according to permission) and an "Appearance" entry in the user menu. **Security:** `?next=` after sign-in is verified (internal routes only). With no migration and no contract or permission change.

## 2026-11-26 (Appearances): Two new designs "Obsidian" and "Sahara"

**Added.** At the owner's request (00:47 and 00:57): two new colour designs beside the current four (Current, Internal, Executive, Field). **Obsidian:** a near-black side bar with gold (a control-room touch, best in dark). **Sahara:** a warm sandy page with emerald and a deep green bar (comfortable for Arabic reading, best in light). Visual only: it does not touch status colours, light/dark mode or storage (`users.ui_brand` and the `ui.identity` setting). They appear as a fifth and sixth option in Settings > Identity and appearances and in My profile. AA contrast in light and dark is checked in `contrast.test.ts`, and EN/AR light/dark snapshots are in `design/screens/brands/`.
**Database:** Migration 0164 (widening the `users_ui_brand_check` constraint and the `ui_brands()` function; with no tables or permissions). **Contract:** 0.15.81. **Test:** The `block` function in `contrast.test.ts` was corrected to match the start of the line (it was capturing the dark block instead of light).

---

## 2026-11-26 (Visibility): Indicators dashboard tabs for each role, hiding messages and incoming, and landing on the dashboard

**Added.** At the owner's request (00:39 and 00:43): a role now has in Settings > Roles (system admin only, with a confirmation step, reason and audit log `role_dashboard_access_set`) two options: allowed tabs from the indicators dashboard (PMO, CW and TE, any set, and the default is all) and "Hide messages and inbox from the menu" (the default is visible). A tab outside the allowed is also rejected in the API (403 `action_forbidden`), not in the interface only. Whoever has several roles takes the union of their tabs, and hiding applies only if all their active roles hid it; the system admin and whoever has no active role are not restricted. Hiding is for the menu only: pages and the API are as they are. The sites map is not restricted by tab (it shows what `sites.view` already allows). Whoever has the dashboard alone as a viewable unit (without messages and incoming) lands on it after sign-in instead of "My work".
**Database:** Migration 0163 (two columns in `roles` and the `idm_role_set_dashboard_access`, `app_dashboard_tabs` and `app_nav_hidden` functions; with no new tables). **Contract:** 0.15.80. No change to any other permission, grant or default.

---

## 2026-11-26 (218): New sign-in page, "Remember me", and "Forgot password" by email

**Added.** At the owner's request (voice notes 00:10 and 00:34): the sign-in page with a new design (identity panel, icons, light/dark, RTL, Arabic/English switching, showing the password, Caps Lock warning, clearer busy and error states, footer and support), a "Remember me" option, and "Forgot password" by email. Contract 0.15.79, migration 0162, two new API endpoints: `POST /auth/local/password-reset/request` and `/confirm`.
**Security (security decisions):** The answer is always one (202) whether the account exists or not; the code is random 32 bytes and only its SHA-256 hash is stored, once, 30 minutes, and one link for each account every two minutes; the code is in the `#` part of the link, so it reaches no server log; limits: 10 requests/hour for each IP and 3 for each identifier (excess is silently ignored) and 20 confirmations/hour for each IP; the same password policy and not equal to the current one; after success all sessions end, a notification email arrives and no one is signed in (two-factor authentication remains required); the lock is not erased; the system admin, M365 accounts and break-glass are excluded (the admin path remains); audit log `password_reset_requested` and `password_reset_by_email`. "Remember me" saves the identifier only on the device for 30 days and does not touch the session or cookie.
**Open:** Email does not arrive unless `SMTP_*`, `APP_BASE_URL` and `JOBS_ENABLED` are set on the server.

## 2026-11-25 (212): The system display name becomes Workspace in visible texts only (phase 1)

**Changed.** At the owner's request: "Do the safe and leave what has risk". Only texts the user sees changed: interface texts (en/ar), the test email title `[Workspace] Test mail`, the recovery codes file name `gsdn-workspace-recovery-codes.txt`, the title of the two Master comparison file columns ("Workspace field" and "Workspace value"), the unapproved file rejection text, and customer guides in `docs/customer`.
**Did not change (deliberately):** `X-PMIS-*` headers, browser storage keys and the `pmis_session` cookie, `PMIS_*` variables, database roles and tables, folder and package names, old migrations, and the history of this log. The comparison file is for download only and import does not read it, so there is no effect on import.
## 2026-11-25 (211): Generated templates, short template number, view menu, and columns page (migration 0156) — in progress in request #214

### Additional columns for the warehouse items list (P6, migration 0159, contract 0.15.76) — a second pull request after #214
- The same existing engine: `field_definitions` for the warehouse item + a `custom` field + the validation trigger. No new table and no data writing endpoint.
- What was missing was who writes the definitions: the `admin_item_field_save` function (text, number, date, yes/no; mandatory reason, If-Match, audit). Hiding preserves values; a column containing values does not change its type.
- Settings > Columns > "Warehouse items": add, order and hide. The item form and its table show the columns. Column values are saved with the same `PATCH /warehouse/items/{id}` (`custom` field).
- As-Built items already have their columns in register column management. A dropdown as a column type: later.

### The admin edits the user's name and employee number (migration 0161, contract 0.15.78)
- `PATCH /users/{id}` accepts `display_name` and `employee_id` with a mandatory reason, If-Match and a password confirmation step, and is recorded in the audit (`user_identity`) with the old and new values.
- The employee number is 4 digits and unique (409 `duplicate`) and your own account number is not edited (403). A deleted user is not edited.
- Email and mobile do not change from here: they remain on the documented request path. The employee number is the key of the employees register.
- An "Edit name and number" button on the user page.

### Actual deletion of a warehouse item with no data on it (migration 0160, contract 0.15.77)
- Owner decision 2026-11-25: an item with no data on it is actually deleted or disabled, and one with data on it is disabled only.
- `DELETE /warehouse/items/{id}?reason=` for the admin (or `warehouse_items` delegate) with reason, If-Match and audit log (`warehouse_item_delete`). It is rejected with 409 `item_in_use` if a movement line exists (in any status), a serial number, a site quantity or an As-Built link. Need rules are deleted with the item.
- The `deletable` field in the item response; a "Delete" button appears beside "Disable" only for a deletable item. Disabling is as it is.
### Side menu: automatic hiding and hover sub-menus (owner request 2026-11-25 22:27 and 22:28, interface only, no change to the contract)
- Automatic hiding: the menu turns into a narrow bar (icons) and expands over the page on mouse hover or keyboard focus, and a pin button keeps it visible. The choice is saved in the browser in the same way as icons-only display and menu width (`pmis.nav.auto`). The default: pinned as it was. Saving on the server needs a contract change, and it is stated in "Remaining".
- Sub-menus: mouse hover or focus on "Site Master" opens its sub-menus beside it when the arrow is closed or in icons mode. Arrow, click and touch are as they are. The same menu links, no second menu. The same mechanism for every parent heading (registers...) when folded: hover opens its item links beside it (owner request 22:31).
- The indicators dashboard (Dashboard) became the first main item in the menu alone (`home` heading), and the rest of "Work" is as it is: My Work, Daily Plan, Inbox, Approvals, Workload, Status updates, Messages, Absence. The `/dashboard` route is as it is. The layout saved by the system admin does not change; whoever saves a new layout or restores the default adds the new heading.
- Numbers beside Approvals and My Work: from the same two lists (`counts.total` in `GET /approvals` and `GET /me/tasks?bucket=do_now`, one row), refreshed every minute like messages. No new API endpoint.
- Every parent heading now opens its page (like the Site Master row): the name opens `/menu/<id>`, which is a cards page with the same allowed menu screens (from the shared menu layout; nothing stored), the arrow opens/closes the menu, and hover shows the sub-menu at the side. Site Master is as it is. Counts on group pages: not added (there is no ready counter in the API for registers).
- Already existing and not duplicated: favourites (star and ordering for each user), recent pages, menu search and Ctrl+K, editing menu ordering by dragging and arrows (system admin, for everyone). Not implemented: hiding menu items for each user (it needs a saving place on the server).

### Settings: editing inside the page
- Edit forms in Settings (calendar, document types, lists, SLA rules, weight groups, Site Master and register columns, workflow structure) open inside the page at the row or section instead of a pop-up window. The same mandatory reason and the same saving, version, audit and re-verification routes. A new `InlinePanel` component.

### Warehouse: editing the pending movement in place
- The pending document (document date, note) is edited directly in the table through the same existing documents register edit route (the same permissions, If-Match and audit, with no new writing route). A posted or cancelled document is locked with the lock reason, and correction is by a reverse movement passing through approval. Quantities are not edited: the pending one is cancelled and a new one created. A "Reverse" button on the posted document (DN or RN with a site) creates the opposite document with the same items through the existing POST /warehouse/movements, and waits for the usual approval (serial numbers are not copied). Stock is calculated from movements only.

### Columns: impact line at addition
- When adding a column, an impact line appears: a new issue of the register template (if the column is in the template), old files are still uploaded with the new column empty in them, and current records are empty in it until filled. An API matching test: every active column is in the template and in the column management screen.

### Direct and batch editing in registers
- Undo for 8 seconds after editing a cell in the register (it returns the old value through the same edit route, and the server may reject it).
- Batch edit mode in the register wide table: edits wait in a draft (pending edits bar, list review, save all, discard all, warning on leaving, confirmation above 50 edits). Saving is partial: a record for each request with the same individual edit rules and with the record version the edit started from; a record changed by another remains in the draft as a conflict. The draft is saved for 7 days in the existing drafts store (`record.batch.<register>`), with no new writing route.

### Lists: quick edit in the row
- A quick edit button in each value: changing the name (EN/AR) and showing/hiding the value inside the row itself. The same 3-character reason, the same full edit request (PATCH) and the same server rules; hiding = disabling with stored values remaining.

### Batch editing in the Site Master table (all submenus/lanes)
- The same pending-edits bar: edits wait in a draft per menu (key `record.batch.sites-<menu>` in the drafts store), a Pending mark in the cell, review, save all, discard all, a warning on leaving.
- Saving is cell by cell through the same PATCH /tasks/{id} with the task version the edit started from; a task that changed remains as a conflict in the draft. No new write path.

### Sites board: dragging a card
- A site card can be dragged only to the next column (or the "Open action" button for keyboard and touch). Dropping changes nothing: it reads the stage tasks and opens the existing task action (submit/review/approve) in the drawer according to `allowed_actions` from the server, and you confirm with the usual button. More than one task: a selection list. No new write path, and no change to the API.

### Site page: pending changes
- A list of the site's open Change Control drafts (name, coordinates, region...): the status (draft / awaiting L2 / returned), the old and new values, and the L2 note on return. Read-only from the existing `change_control` register; no new endpoint and no write path.

### Decisions
- **Owner decisions 2026-11-25 (voice notes):** short template IDs; the view choice is a per-user preference saved on the server; drag editing and direct editing have the same permissions and approvals; hiding a column containing data = disabling it while the values remain; every project-data table appears on the columns page; one request #214 for all the work.
- The plan and status of every item: `docs/plans/2026-11-25-columns-and-direct-edit.md`.

### Added
- Migration 0156 (mirror `db/sql/155_template_ids_by_section.sql`): short template IDs by section with `previous_ids`; the old ID is rejected while naming the new one.
- The templates page is grouped (Master, sections, registers and logs), and prefill respects the site-list filters.
- A "View" menu (list, wide table, grid, board, map) instead of buttons, and its per-user preference is in the existing `/me/drafts` store without a new table.
- A "Freeze the first columns" option in Display per user and screen.
- The column's technical ID is read-only when editing, and is generated and folded when adding.
- The columns list in Settings shows the six Site Master lanes before the registers, with the same row actions and Workflow Studio rules.
- **Stages 2, 3, 4 and 5 of the compatibility naming (owner approval 16:52, contract 0.15.75, migration `0158_site_master_db_names`, its mirror `db/sql/157_site_master_db_names.sql`):** database names `site360_*` became `site_master_*` (the column `master_columns.site_master_sections` and its constraint, the two views `site_master_values` and `site_master_task_cells`, and all functions via `ALTER ... RENAME` so permissions and owner remain, and the bodies of the other functions are rewritten under the same name). Saved screen keys `site360-<menu>` became `site-master-<menu>` in `saved_views` (version snapshots and the audit log were not touched), and the API accepts the old key for one release and reads it as the new one. The board counter `site360_menus` is also sent as `site_master_menus` (the old one is deprecated for one release). The new audit event is `site_master.column_*` (old rows remain `site360.column_*`). A saved sidebar layout named "SITE 360" displays the current name Site Master. There is no old name for database objects because only the API calls them in the same release. The old settings routes `/admin/settings/site360` and `site360-columns` still redirect to Workflow > Columns. Tests: `site-master-db-names.test.ts` (names and permissions), old-key coverage in `saved-views-site-master-values.test.ts`, and `navLayout.test.tsx`.
- **Stage 1 of the compatibility naming (owner approval 16:52, contract 0.15.74):** the `/site-master/*` routes are the new routes (`sections`, `{menu}/rows`, `sites/{site_id}/sources` and `columns...`), and the old `/site360/*` routes keep working for one release (both on the same controller, and an API test compares the two responses), and the UI, mocks and tests moved to the new routes, and the OpenAPI schema names `Site360*` became `SiteMaster*` (names only, no change on the wire) and `schema.d.ts` was regenerated. Next stages: database names (a migration preserving permissions), saved-view keys, JSON field names, the saved sidebar title name.
- **Renaming the code to Site Master (owner approval 16:33 for this name only):** file, component, hook, type and constant names and translation keys (`siteMaster`, `siteMasterCols`), `data-testid`, query keys, comments and docs (`docs/plans`, `owner-answers-2026-11-04.md`, contract comments) in the web and the API. Nothing that breaks compatibility changed: the `/site360/*` routes, database table, function and column names `site360_*`, the `site360_sections` field, saved screen keys `site360-<menu>`, OpenAPI schema names in `contracts/openapi.yaml` and old migrations; they await owner approval with the compatibility plan.
- **Site Master naming (owner decision 16:32):** stored lane template names (`SITE 360: ...` and `Site 360: ...`) became `Site Master: ...` in migration `0157_site_master_names` (its mirror `db/sql/156_site_master_names.sql`), and the error message `Unknown SITE 360 menu` became `Unknown Site Master menu`. Names changed by the system admin remain as they are. Code IDs, routes, database names and the API were not changed (renaming the code is not approved yet). The old changelog keeps the old name because it is history.
- Columns page: reordering by drag and drop (and arrows for the keyboard), and adding a column before/after any column, for every register.
- Lists library: ordering values by dragging or by arrows; every value whose position changes is saved with its version and reason, so every change appears in the audit.

### Open
- The remaining items in the plan file above (settings organization, lists, direct and batch editing, the other project tables, board dragging).

## 2026-11-25 (210): Creating sites that are not in the system from the Master when applying a Master import (migration 0155, contract 0.15.73)

### Decisions
- **Owner request 2026-11-25:** after a project data reset, applying a Master import fails with the message "No typed task column of this file belongs to a site of Workspace" because the file's sites no longer exist. Added to the "Apply this run" dialog the option **"Create the sites that are not in the system from the Master"** (EN: "Create the sites that are not in Workspace from the Master"), so one Master upload creates the sites first and then enters their task dates and register rows. Question Q350 was answered.
- Creation goes through the same approved "New sites" row path, not a second path: the `site_new_clean` validation, the in-force workflow version with all its tasks, applicability by scenario, creating the new cluster in the site's region, the sole writer `site_create_apply`, and a `site_create` audit row (before: empty, after: the site) mentioning the Master run. No value is assumed: a missing region or delivery scenario rejects the row with the reason.
- The right: the system admin (not the delegate; marked as an admin override unless they hold both levels), or whoever holds L1 and L2 together for the matrix row `site_creation` in the row's region (self-approval B5 with the extra apply verification, marked). Anyone else is not offered the option and it appears disabled with the reason; and the database verifies this at request time, at every background step, and on every row.
- An existing site is never changed: an existing site ID (active, cancelled, deleted, or waiting in a draft) is skipped with the reason.
- The link and tower columns (L, and M:Q), configuration R and acquisition date T were not read at creation: they are not fields of the "New sites" template, and in the Master they are formulas over the RF & Design, As-Built and Acquisition sheets that feed the site when the registers are loaded.

### Added
- Migration 0155 (mirror `db/sql/154_master_create_sites.sql`): the new gate `mi_apply_run` with eight arguments (`p_create_sites`); and the seven-argument gate became a wrapper passing false, so no previous caller changes. The new functions `mcs_cell` and `mcs_identity` (mapping Master columns to new-site fields), `mcs_holds_both`, `mcs_rights`, `mcs_offer`, `mcs_stage`, `mcs_create_rows`, `mcs_result` and `mcs_finish`. And `mi_apply_step`, `mi_apply_fail`, `mi_run_applying_json`, `site_create_apply` and `imp_async_guard` were redefined from their latest definitions.
- Two columns without a new table: `import_batches.master_run_id` and the `mi_apply_jobs` columns (`create_sites`, `create_batch_id`, `create_total`, `create_done`), without a foreign key so a partial reset does not fail.
- The order: the sites are created first (a "New sites" batch for the run, its source `master_import`), the run rows are linked to them, then the task cells and register sheets are entered as before. A large file (the sites to be created together with the file's sites exceeding `imports.async_rows`) is applied in the background: the sites are created 25 per transaction with visible progress, then the file is applied.
- Contract 0.15.73: `MasterImportApplyRequest.create_sites`, `MasterImportRun.create_sites_offer`, and `MasterImportOutcome.create_sites` (created and skipped with reasons), and the stage and progress fields in `MasterImportApplyProgress`.
- UI: the option checkbox in the apply dialog with the number of missing sites and the explanation, disabled with the reason for the unauthorized; the result of created and skipped sites; a progress bar for the creation stage; and "not in the system" rows in the comparison report mention the option. Arabic and English; and MSW mocks updated.
- The 422 message for a file all of whose sites do not exist now mentions the number of missing sites and names the option.
- Documentation: `docs/spec/stories-templates-and-import.md` (TI-07b with the mapping and rejection table), `docs/ops/data-reset.md`, and the Q350 answer.

### Security
- All functions are SECURITY DEFINER with `search_path = pg_catalog, public, pg_temp`, owner `pmis_definer`, and PUBLIC revoked; `pmis_app` is granted only the new gate and `mcs_offer`. The new columns are not writable by `pmis_app` (`db/sql/app_grants.sql`).
- The run's "New sites" batch is processed only by applying: submitting it, deciding it, or discarding it is rejected 409 `batch_processing`.
- Security cases MCS-01 to MCS-13 (category `master-create-sites`), and RB-62 and HW-61 were updated for the new number of apply gates.

### Open
- The link and tower columns in the Master are not read at creation (they come from the RF & Design register); if the owner wants them read from the Master sheet itself, the "New sites" template fields must be expanded.

---

## 2026-11-25 (209): Option to run without a backup in project data reset from Settings (migration 0154, contract 0.15.72)

### Decisions
- **Owner decision 2026-11-25:** "I need an option to choose whether I need a backup or not; and if I do not need it I can clean and reset the data." The backup condition became a choice per request: "Require a recent backup (recommended)", which is the default and the pre-0154 behaviour, or "Run without a backup".
- Choosing "without a backup" requires typing the phrase `NO BACKUP` in addition to `RESET <database>`; and the request reason (at least 10 characters) is the reason for this choice, with no second reason field.
- The choice is part of what the approver approves, and does not change after the request; changing it means a new request. Requests open at migration remain "requiring a backup".
- No `allow_no_backup` setting was added (the option is available by owner decision; simplicity first). The operator script did not change: it remains `--yes-i-have-a-backup` and always takes a `pg_dump` before running.

### Added
- Migration 0154 (mirror `db/sql/153_data_reset_no_backup.sql`): the column `data_reset_requests.require_backup` (boolean, not null, default true), the pure function `data_reset_request_hash(closure, require_backup)`, and redefinition of `admin_data_reset_request` (two new arguments `p_require_backup` and `p_no_backup_confirm`), `data_reset_check_scope`, `admin_data_reset_approve`, `admin_data_reset_start`, `admin_data_reset_execute`, `data_reset_req_json`, `data_reset_state_json` and the row guard, from their latest definition (0152).
- Start skips only the backup check when `require_backup` is false; all other checks remain: two different system admins, extra verification, the typed phrase, expiry, no run in progress, scope hash, maintenance mode, and the plan coverage check.
- The choice is written in the audit rows for request, approval and start and in the `project_data_reset` row itself, in `result.require_backup`, and in the security log line on completion; and the admins' notification mentions "WITHOUT a backup".
- Contract 0.15.72: the optional fields `require_backup` and `no_backup_confirm` in request creation, `DataResetRequest.require_backup`, and `DataResetState.no_backup_phrase`. Backward compatible: absence of the field means requiring a backup.
- UI: two radio buttons in the request form (default "Require a backup"); the "without a backup" option shows the red warning "This reset is run without a backup: deleted data cannot be recovered" and the phrase field; the choice is shown read-only to the approver, in the run dialog and in the result; and the message of the run button disabled for a missing backup mentions the possibility of creating a new request without requiring it. Arabic and English, light and dark, RTL; and MSW mocks updated.
- `docs/ops/data-reset.md`: the section "The backup choice of a request".

### Security
- The choice is bound to the hash: `scope_hash` = the closure hash itself (as in 0152) when requiring a backup, and a different SHA-256 hash with a separate domain when not; so approving the other choice's hash is rejected 409 `scope_changed`, and it is recomputed at approval, start and execution.
- The row guard prevents changing `require_backup` even for the superuser; `pmis_app` has no right on the requests table (no new table), and does not execute the hash function; and the start gate accepts no argument to bypass the check. Security cases DR-27 to DR-31.
- All gates are SECURITY DEFINER with `search_path = pg_catalog, public, pg_temp`, owners as they were, PUBLIC revoked, and re-granted.

### Open
- No admin switch to disable the "without a backup" option; if the owner wants it later, a guarded setting read by the request gate.
- A run without a backup cannot be undone from a backup; only the files in quarantine remain.

## 2026-11-25 (208): The backup script writes its success line in the system log again (migration 0153)

**Security**
- Fix: after migration 0146, `db-backup.sh` succeeded in taking the backup and then printed "could not write the System Log row", so data zeroing from Settings remained blocked on "no successful backup within 24 hours" (owner report 2026-11-25). The cause: the guard preventing the API (`pmis_app`) from writing the `backup` source uses `pg_has_role`, which returns "yes" for the superuser `postgres` for every role, and the script runs as this user. Migration 0153 exempts only the superuser; the API is still prevented (a test in `tests/ops/reset-project-data.test.mjs` for both cases).

## 2026-11-24 (207): Project data reset is selectable: parts, dependencies and optional identity parts (migration 0152, contract 0.15.71)

### Decisions
- **Owner decision 2026-11-24:** the requesting system admin chooses what is reset in Settings > Data > Data reset, and the two approving system admins see this same scope and approve it exactly. "Everything (as today)" remains one click, and is the default for the operator script.
- **The parts** (fixed codes in `data_reset_parts()`): sites and their tasks, milestones and gates, documents and generated forms (the library), imports, upload batches and exports, notifications and inbox, the daily plan, project status and indicator snapshots, and each register on its own (procurement, Grid Power, Optical Fiber, permits and safety, warehouse, quality, issues, risks, change control, readiness and handover, as-built, meetings, frequencies and design, acquisition, dismantling, outputs, car bookings, financial custody).
- **Dependencies are calculated by the database** (`data_reset_closure`): every part linked to sites depends on them, so choosing sites takes with it all registers, documents, imports, the daily plan and indicators; and choosing procurement takes with it car bookings and financial custody. The UI shows what was added as a warning, and the server does not trust the client's list.
- **The contractors register and car-booking vehicles are reference data** remaining in every scope (with no part), as they were.
- **Three optional identity parts never enter "everything":** users (disabling all accounts, status `disabled`, except members of the system admins group, the emergency account, the requester, the approver and the executor; rows remain, sessions end, one audit row summarises the list, and reactivation is by the normal path), roles, groups and delegations (deleting role assignments and their regions, modules and files, delegations, and every group other than the system admins group with its members; a group named by the responsibility matrix or the employee-register visibility setting is emptied and not deleted; role definitions, permission profiles and their grants remain), employee register and absences (both are emptied; visibility settings remain because they name roles, groups and users none of which is deleted).
- Registers that feed remaining task dates (change control, permits): the calculation layer recalculates the milestones and gates of remaining sites when they are deleted, as happens on any change to them; checks accept only this (gate statuses, calculated milestone steps and `milestone_*` audit rows).

### Added
- Migration 0152 (mirror `db/sql/151_data_reset_scope.sql`): `data_reset_plan()` with a `part` column and an expression of each row's parts (`parts_expr`), and `data_reset_core(..., p_parts, p_keep_users)` counts per part and per table and deletes only the scope closure in the same order and checks every table as before; the old five-argument version remains "everything" for the operator script. The coverage check rejects an unclassified table and a register key with no part.
- The request stores the requested parts, the normalised closure (`scope`) and its SHA-256 hash (`scope_hash`); approval is bound to the hash (`approved_scope_hash` with a CHECK constraint), and start and execution verify it again.
- Contract 0.15.71: `GET /settings/data-reset/plan?parts=...` (a dry run for a scope: counts per part and per table), optional `parts` in request creation (no list = everything), optional `scope_hash` in approval, the schemas `DataResetPart`, `DataResetScope` and `DataResetPlan`, and the error code `scope_changed`.
- UI: the scope selector in Settings > Data > Data reset (grouped checkboxes, "everything", automatic addition of dependent parts with a visible note, counts per part from the dry run, a clear red warning for users, roles and the employee register); and the approver sees the scope read-only with counts and sends its hash. Arabic and English, light and dark, RTL; and MSW mocks updated.
- Operator script: the `--parts a,b` option (prints the scope and what dependencies added); without the option it resets everything as before.
- `docs/ops/data-reset.md`: the "Parts" section with the dependency map, identity parts and their guarantees, and the "Optional parts" section for identity tables.

### Security
- Identity writes go through `idm_data_reset_identity` (owner `pmis_identity_owner` like the other `idm_*` functions), work only inside a running reset (`data_reset_deleting`) and are executed only by the reset role; no protection trigger from 0009 was weakened. The system admins group and its members are not touched, so the last-admin guard remains valid and no system admin loses their permissions.
- The employee-register guard allows deletion only for the reset role inside the running transaction, following the pattern of the 0146 guards.
- No new table; `pmis_app` has no right on the request tables, and executes neither the core nor identity writes; it executes only the dry run, catalogue and closure. A request's scope never changes (row guard), and a changed scope is a new request.

### Open
- The contractors register has no part (reference data); if the owner wants it selectable, the fate of companies (`external_parties`) must also be decided.
- `mail_outbox` remains a log even with the notifications part.
- Open invitations remain with the roles part and may name deleted groups or assignments: they are cancelled and resent manually.
- Security cases NL-31 and SCR-27 (number of menu keys and notification types) fail in the security suite for reasons migration 0152 does not touch (no new menu key or notification type).

## 2026-11-24 (206): UI cleanup plan complete: navigation notes in owner-answers-2026-11-04.md and the status table (W6, documentation only)

**Changed**
- `owner-answers-2026-11-04.md`: a new paragraph on navigation after the cleanup: the "Library" menu (forms and archive) between data entry and administration, the "Daily plan" entry after "My work", the unified table standard on all site-data screens, Site Master view methods in every register, and the order of Settings tabs and "Documents" sections. This change alone is with owner approval (2026-11-24).
- `docs/plans/2026-11-23-next-ui-cleanup.md`: the status table points to the merged PRs (W1 #199, W2 #204, W3 #198, W4 #201, W5 #205, W7 #203, W8 #200), and W6 is complete.

**Open**
- Outputting library forms as PDF via Chromium (printing and downloading are HTML currently).
- Owner questions: the Arabic name for Site Master, the place of CW FAC, HOTO and TE FAC under handover and closure, and the delegate's reading of some Settings screens.

## 2026-11-24 (205): The new "Library" menu: forms and archive, document life cycle, and Settings > Documents sections (W5, migration 0151, contract 0.15.70)

### Decisions
- **A new main menu "Library / Library"** between "Data entry" and "Administration", containing "Forms / Forms" and "Archive / Archive". It appears to whoever sees site documents (`sites.documents` view). Previously saved menus automatically take the Library title after "Data entry".
- **Who generates a filled document for a site** (owner decision W5-1): the first-level (L1) holder for the document task, or whoever the permissions table grants "Documents: generate" for the region (the `library.forms` create grant, and likewise delegation), and the system admin always; and the task is open (open, entry, or returned). The second-level holder approves the signed copy uploaded with the task as today.
- **Document life cycle** (W5-5): "Due" when the triggering task opens, then "Generated", then "Signed and uploaded", then "Under review", then "Approved" (or "Rejected", and "Previous version" for old copies). It appears in the site documents tab and in the archive list.
- **Numbering** from the existing numbering service (`doc_sequences`, migration 0053): a sequence per form code, and the number is never reused even after voiding or data reset.
- **Data entry > Templates remained as it is** (name, route and content). It turned out it never displayed document forms in the first place, and a test verifies that.
- **The "Library" section in Settings > Documents became "Document types"** and the old route `documents/library` redirects to it; and "Form templates" and "Archive" were added beside "Mail".

### Added
- Contract 0.15.70 (0.15.69 reserved for W2): `GET /library/forms`, `POST /library/forms/{id}/preview` (filled preview without a number), `POST /library/forms/{id}/generate` (number, save, audit), `GET /library/generated/{id}/download` (purpose: download, print or view, every read audited), `POST /library/generated/{id}/void` (reason and extra verification), `GET /library/archive` (the cards), `GET /library/archive/rows` (the list with server counting, pasted-list search and the filter tree for the `library-archive` screen), `POST /library/archive/zip` (a compressed file by filter via the existing compression service), `GET`/`POST /library/form-templates` (multipart upload), `.../{id}/html`, `.../{id}/approve` and `.../{id}/retire`, `GET`/`PUT /settings/library-archive`.
- Migration `0151_library` (its mirror `db/sql/150_library.sql`): the tables `library_form_templates` (settings, KEEP) and `library_generated_docs` (project data, DELETE), the column `doc_sequences.form_code`, the protected key `library.archive`, the `lib_*` gates and `admin_set_library_archive`, the `library-archive` screen in `sv_screen_module`, and the two menu keys in `nav_item_catalogue`. And `data_reset_plan()` and `data_reset_core()` were redefined from the 0149 definition adding the two tables.
- Server: `apps/api/src/library/` (the service, the controller, the template engine `render.ts` in the same CW forms language, and `sanitize.ts` the allowlist). The archive filter screen in `filter-catalog.service.ts`, and "Library" in the permissions catalogue.
- UI: `pages/library/Forms.tsx` (the list, the generation dialog: site, preview in an isolated frame, generation, printing, download, uploading the signed copy), `pages/library/Archive.tsx` (cards by lane, the list with the full W8 bar: saved views, search, "+ Filter", count, columns, density, display, export current view, zip, #, preview, version history, open site documents; and the life cycle in the site documents tab), `pages/settings/FormTemplates.tsx` and `ArchiveSettings.tsx`, and Arabic and English translation.
- Tests: server `w5-library.test.ts` (10) and `w5-sanitize.test.ts` (23); database security `E12_library.sql` (19 cases); UI `library.test.tsx` (11) and the archive case in `tableStandard.test.tsx`; e2e `w5-library.spec.ts` (2: in Arabic and English).

### Changed
- `canViewModule` in the UI: a grant on a module includes its screens (`sites` includes `sites.documents`) as `app_has_permission` does on the server.
- The menu catalogue test (`nav-layout`) counts the two Library keys.

### Security
- **A real allowlist for HTML templates** instead of a blocklist: `sanitize.ts` reads the template into tokens then writes a new document from allowed tags and attributes only, with values decoded then re-escaped, so the browser does not read a tag this code did not write (no parsing difference: `<svg/onload>`, `java&#115;cript:`, `srcdoc`, `data:` links, `url()` and `@import` in CSS are all outside the list). A template is rejected on save if anything would be removed from it (422 `unsafe_html`), and every filled copy (preview and generation) passes through the same list again; and the database blocklist remains extra defence. The four CW forms pass as they are.
- Preview in a `sandbox` frame without `allow-scripts` or `allow-same-origin`, and printing from a frame without scripts; the served file carries a CSP without scripts or network and `nosniff`.
- Site data values are always escaped when filling (even in `{{{...}}}` except values built by the server).
- Every write through a SECURITY DEFINER gate (`search_path = pg_catalog, public, pg_temp`, owner `pmis_definer`, PUBLIC revoked), row security by region, and auditing of every generation, void, download, print, save and approval. `pmis_app` does not read the generated document file or its data (list columns only), and the file is attached once by its generator in the same request.

### Open
- Converting the filled copy to PDF via Chromium on the server (owner-answers-2026-11-04.md) was not built: printing and downloading are HTML currently.
- Warehouse CW forms (`/generated-forms`: DN, RN, PAC and FAC with warehouse lines) remain in the contract as they are and are not yet served; their templates can be uploaded in "Form templates" to fill site data only.
- When merging with main: `sv_screen_module` and `data_reset_plan()`/`data_reset_core()` were redefined from 0149; any migration merged before this that redefines them requires rebuilding from the latest definition.

## 2026-11-24 (204): Display options in registers and entries as in the Sites Master (W2): wide table, board and map, and saved views save the display method (contract 0.15.68, no migration)

### Decisions
- **Every register and entry in "Registers and entries" shows the same view switcher as in the Sites Master**, in the unified bar (W8) and in the same order: saved views, search, "+ Filter", count, map, board, wide table, then "New record", columns, density, display, export and more. The list remains the default view, and pressing the button again returns to it. The display method is in the link (`layout=wide|board|map`).
- **The wide table is one shared component** (`components/WideTable.tsx`) generalised from the Sites Master wide table instead of copying it: it takes the columns, rows and save adapter. The Sites Master table became a thin adapter over it without any change in its behaviour. In a register: a row per record, and all register fields the user sees from left to right in register order, under the form section they belong to (the first header row), with # and site number frozen, and the table and scrollbar left to right in both languages.
- **Direct editing in the wide table follows the register's own rights (owner decision W2)**: a cell is editable only when the register allows it today, by the same rule as the register grid: a directly editable field type (text, number, date, list), the field is not read-only for the user (field rule), the column and record are not locked except for the system admin, and `edit` is among the record's allowed actions (i.e. entry status for the L1 holder). Saving is through the same existing save path (`PATCH /registers/{key}/records/{id}` with If-Match for the record version), so no new write path. A read-only cell explains the reason in a tooltip (read-only for you, column locked, record locked, not editable in this status, edit it from inside the record, does not apply to this record), and a rejected save keeps the editor open and states the reason.
- **The board uses the register's status field (owner decision W2)**: the status field is the register's single-value field named `status`, `..._status` or `stage` (request status in procurement, permit status, fibre status, issue status, quality stage...), and the default is the first such field visible in the list. Columns are the list values in their order, then values occurring outside them, then "Unspecified". "Approval status" (entry, under review, under approval, approved, cancelled), which every register has, can be chosen; it is the default in a register with no status field (meetings, for example). Lanes: none, by region, by record type. The board is read-only like the Sites Master board: a card opens the record, and the record changes only through its form and actions. The board grid was generalised in `components/Board.tsx` and the Sites Master board uses it too.
- **The map only in a register whose records carry a site** (`site_scoped` in the register definition): it is the Sites Master map itself limited to the sites of the current filter's records, with "N records on M sites" and the number of records without a site. General registers (contractors, warehouse, risk register, meetings, car booking) have no map button, and the link `layout=map` opens the list.
- **The board and map read all filter records** (not only the first page) up to 2000 records, so their numbers match the server count; above that they say "Showing the first 2000 of N".
- **Saved views save the display method** in registers as in the Sites Master (#185): `layout`, board grouping `board_by` and its lane `lane`.
- No new setting and no new permission: every display method reads the same register list (`GET /registers/{key}/records`) with the user's rights, region scope and field rules, and editing goes through the existing register path.

### Added
- Contract 0.15.69 (0.15.62 to 0.15.68 for the work merged before it), documentation only: saved-view keys for the `register-<key>` screen (`layout`, `board_by` and `lane`) and that `site_scoped` decides map visibility. `apps/web/src/api/schema.d.ts` was regenerated.
- UI: `components/WideTable.tsx`, `components/Board.tsx` and `components/RegisterViews.tsx` (the register's wide table, board and map), `OuterScope.site_codes` in `lib/siteMap.ts`, `sectionIdOf` in `lib/registerForms.ts`, and `regviews` texts in Arabic and English.
- `lib/siteDataScreens.ts`: each of the eighteen registers is an independent screen with its map status, the three display methods on procurement, and the map in a general register is "not applicable". The guard test `tableStandard` passes over every register and fails if the board or wide-table button is missing, or the map appears in a register without a site or is missing from a register with a site, or a register is missing from the list.
- UI tests: `registerLayouts` (10: procurement with sites and coordinates, and meetings without coordinates, for each display method), and the `tableStandard` guard (36). The e2e test `w2-register-views.spec.ts` switches display methods in procurement in Arabic (dark) and English (light) and saves a view.

### Changed
- The Sites Master wide table (`SitesWideTable`) and sites board (`SitesBoard`) became adapters over the shared components, with the same behaviour and test IDs.
- The register footer displayed the raw key `registers.count_of` (a non-existent key); it was removed because the "Showing 50 of 120" footer (W8) serves the purpose. And the sites board error displayed the non-existent key `common.error`, so it became "An error occurred".

### Security
- No new write path: direct editing sends the same register `PATCH` with If-Match, and the server re-checks right, lock, status, field rules and version on every save; the UI only hides the editor where the server rejects it.
- Fields hidden from the user do not arrive in the catalogue at all, so they do not become a wide-table column or a board column.
- The map reveals no new site: it draws from the site map the user sees (`GET /dashboard/site-map`) only what matches their records' sites.

## 2026-11-24 (201): Unified table standard on all site-data screens (W8): row number, server count, pasted-list search, three-level header, site tasks list, and display menu (migration 0148, contract 0.15.68)

### Decisions
- **One table bar in a fixed order** on every screen displaying site data: saved views, search, "+ Filter", count, view switcher where applicable, columns, density, display menu, export. The screen list and their status are in `apps/web/src/lib/siteDataScreens.ts` and in the plan file, and a guard test fails if a site-data table appears without the bar or the count.
- **Pasted-list search on the server**: text of two or more codes (separated by spaces, lines, tabs, commas or semicolons, as Excel cells are copied) matches each code exactly against the site number or the owner's site number case-insensitively, one row per site; a single code remains a "contains" search. The limit is 1000 codes (422 `too_many_codes`). It is applied in `GET /sites`, `GET /site360/{menu}/rows`, `GET /registers/{key}/records`, `GET /approvals` and `GET /me/tasks`, so pagination, counting and export follow it, and it is saved in saved views. The search box preserves Excel paste separators (the single-line field deleted lines and glued codes together).
- **"Exists" means a site the user sees on the screen** (region scope and row security) whatever the other filters; a site in another region is stated "does not exist", so the answer does not reveal what the user has no right to see.
- **Counting from the server, not from loaded rows**: "total" is everything the user sees on the screen (the lane or view keeps its sites; a register: the latest version of each record; My work: the category; approvals: the user's whole inbox), and "matching" is what matches filter and search. The text: "469 sites", "120 of 469 sites" with a "Clear filters" link, "· 3 selected", and a footer "Showing 50 of 120". Registers use "record" (and "issue" in the issues register), and site tasks "12 of 45 tasks".
- **Column # is the first of the frozen columns** in every list, 1..n in the current order and filter and continuing through "Load more"; the selection checkbox remains before it as in the wide table.
- **A three-level header** in the wide table and in submenu lists: section, then group, then column name only (from Master column data), equal adjacent headers are merged, a column without a group spans rows 2 and 3, and "Group / Column" is not repeated.
- **The site tasks table opens as a list** like the Sites Master lists: a row per task under its milestone (a collapsible group with progress), with columns #, code, task, status, planned, actual, SLA (due date and status), ball with, documents (missing), last update; and the previous view (tasks as columns) became the second option "Timeline" and the user's choice is saved.
- **Display menu**: text size, text-cell alignment, row density (compact, normal, comfortable), long-text wrapping, alternating rows. Saved per user and per screen and saved by saved views; defaults in a new tab **Administration > Settings > Display** (owner rule: settings in the general settings), and its link appears only to whoever has the right. It needs no matrix row: the menu changes shape, not data.
- **Export**: screens with a server export source (Sites Master, site tasks, registers) export the matching set as before; "My work" and "Approvals" have no server source, so they export the view rows (the matching set from the server) as a CSV file in the browser with formula neutralisation.

### Added
- Contract 0.15.68 (was 0.15.64, renumbered when merging with main because 0.15.62 to 0.15.67 are used): the shared parameter `SiteSearch` (`q`), and the schemas `ListCounts`, `PastedSearch`, `TableDisplay` and `TableDisplaySetting`; `counts` and `search` in the five list responses, `filter` in `GET /approvals` and `GET /me/tasks` (the task board field list), `GET`/`PUT /settings/table-display`, and `SavedViewColumns.density` accepts `normal` and `SavedViewColumns.display`. `apps/web/src/api/schema.d.ts` was regenerated.
- Migration `0148_table_display_settings` (its mirror `db/sql/147_table_display_settings.sql`): `table_display_json()` for every registered user, and `admin_set_table_display(body, reason, version)` (system admin or `admin.settings` delegate, edit for all regions, reason, If-Match, a closed body with field errors `unknown_key` and `invalid`, an audit line `table_display_update` before and after), and the protected key `table.display` is written only through the function.
- Server: `apps/api/src/common/site-search.ts` (reading the text, a parameter-only SQL condition, the pasted-list result inside the user transaction), counting in the site lists, submenus, registers, "My work" and approvals, and the two `/settings/table-display` routes.
- UI: `components/TableStandard.tsx` (the bar, counter, shown footer, search box, the chip "Sites: 3 pasted, 2 exist" with the non-existent list and copying it, column #, section and group header, display menu, CSV export), `pages/settings/DisplaySettings.tsx`, `api/display.ts`, and `lib/siteDataScreens.ts`.
- Server tests: `w8-site-search.test.ts` (4), `w8-table-display.test.ts` (5), `w8-lists.test.ts` (3). UI tests: `w8Counts` (8), `w8Headers` (4), `w8Tasks` (4), `w8Display` (5), `w8Rollout` (4), and the `tableStandard` guard (14).

### Changed
- Sites Master, its submenus and the wide table: search in submenus became server-side instead of filtering loaded rows.
- "My work" became a table (the three categories are groups), and approvals and all registers carry the unified bar; the row number in registers became the frozen # column.
- Density became three levels; a choice the user has not set follows the default setting.

### Security
- The count and search result are read with the user's permissions (region scope B3, matrix, RLS), so the count does not reveal rows they do not see; and the "exists / does not exist" scope is the intersection of the screen module's regions (register, approvals) with the user's site-view regions (`siteScope`, security review 2026-11-24), so a user with a register in two regions and site view in one does not learn whether a site exists in the other; parameter-only SQL; a 1000-code limit; the display setting is protected by a trigger and written only through its audited function; CSV export neutralises formulas.

### Open
- The resulting Cluster ID codes in the owner's file (2026-11-23) have not been loaded yet: loading them is the owner's action (Master upload or direct edit by the system admin), and needs no code.
- The daily plan (W7) and archive lists (W5) have not been built yet: they use `TableToolbar` when built and each is added to the screen list and guard.

## 2026-11-24 (203): My work > Daily plan: today's achievement and the next working day's plan inside the system, with copy for mail and export (W7, migration 0149, contract 0.15.67)

### Decisions
- Owner decisions W7 (2026-11-23) applied as they are: a **My work > Daily plan** screen with two tabs **Achievement** and **Tomorrow's plan**; **one plan per region per day**; the user sees the regions their assignments cover, and the project manager and system admins see all regions.
- **Permissions from the responsibility matrix**: a new row "Daily plan" (`daily_plan`, not a register: register interfaces do not display it). Its seed: level one (edits rows and adds or deletes sites) for site engineers (CW) and (TE) and the CW and TE team leaders, and level two (locks the day) for the CW and TE team leaders. A person holds the row through the `daily_plan` module or the sites module. A locked day is read-only, and is opened only by admin override (system admin or `overrides.unlock` delegate for the region, reason and extra step, marked "admin override").
- **Automatic columns** are not written manually: from the Master, site number, tower owner, owner number, coordinates, region, site type and work scope (execution scenario and enabled scope flags); from that day's procurement assignment (field-work dates covering the day, otherwise the site's latest active order), supplier / contractor name and supervision engineer AAT SE (members of the "Supervisor" role, otherwise all members); "Access permission" from an approved CW permit valid that day (yes with expiry date), otherwise a B3 task approved by that day (yes), otherwise no; "Planned work" tasks whose planned date is that day and field work scheduled that day; "Completed work" tasks whose actual date is that day and field work that ended that day. Any automatic column may be changed manually (except site number, its name and region), every change is audited before/after, and the column returns to its automatic value with an empty value.
- **Reason is mandatory** when completed is less than planned (item count line by line) on a day up to today: saving the row without it is rejected, and level-two locking is rejected with the list of missing sites. Automatic locking locks and keeps rows marked. "Note" is free.
- **Tomorrow's plan** = the next working day by calendar (Friday and Saturday are holidays, and holidays from the calendar table).
- **Export and copy for mail** in the owner's table column order literally whatever the column settings, with the titles "Daily Progress <date>" and "Tomorrow Plan <date>". Copying puts an HTML table with a text alternative on the clipboard; no sending from the system.
- **Locking freezes the day**: every visible row is copied as it is, so the locked day does not change if tasks change later; reopening returns live values, and automatic locking does not lock a day opened by override.

### Added
- Migration `0149_daily_plan` (its mirror `db/sql/148_daily_plan.sql`):
  - The tables `daily_plans` (plan header: version, locking, reminder mark) and `daily_plan_rows` (manual values, reason, note, added and deleted sites, frozen copy), row security by region, and no right for `pmis_app` on them.
  - The matrix row `daily_plan` with its seeded cells, and the sidebar menu key `daily_plan` in `nav_item_catalogue`.
  - The gates: `daily_plan_json` (reading), `dp_save_row`, `dp_add_site`, `dp_remove_site`, `dp_lock`, `dp_unlock`, `dp_export_json`, `dp_settings_json`, `admin_set_daily_plan_settings`, and `dp_tick` (the job every 5 minutes: automatic locking after the set time, and reminding level-one holders in-app if the next working day's plan remains empty after the set hour, once per region per day, notification type `daily_plan_reminder`).
  - **Settings > My work > Daily plan** (protected key `daily_plan.settings`): visible columns and their order per tab, default region scope (my regions / all regions), automatic locking time (empty = no locking), reminder hour (empty = no reminder). System admin or `admin.settings` delegate for all regions, reason, If-Match, closed schema, before/after audit.
- Contract 0.15.67: the `daily-plan` tag, routes `GET /daily-plans`, `GET /daily-plans/export`, `POST`/`PATCH`/`DELETE /daily-plans/{date}/regions/{region_id}/sites[/{site_id}]`, `POST .../lock`, `POST .../unlock`, `GET`/`PUT /settings/daily-plan`, and error code `plan_locked` (409). `apps/web/src/api/schema.d.ts` was regenerated.
- Server: `DailyPlanController`, `DailyPlanSettingsController` and `DailyPlanService` (an Excel file with today and tomorrow tables in the owner's order), the `daily_plan` module in the permissions grid, and the `daily_plan` navigation key for whoever holds sites.
- UI: the `/my-work/daily-plan` page (saving views, "+ Filter" by region, contractor, supervision engineer and work scope, search, count, density, columns, export, copy for mail, add site, edit row, delete row, lock and unlock per region, settings link for whoever has the right), and the Settings "My work" tab with the "Daily plan" section, in Arabic and English, light and dark. The table is a simple HTML table for the shared W8 toolbar to wrap later.
- Tests: `apps/api/test/daily-plan.test.ts` (14), `apps/web/src/pages/dailyPlan.test.tsx` (9), `apps/web/e2e/dailyPlan.spec.ts` (in Arabic and English), and security cases `tests/db-security/cases/E11_daily_plan.sql` (26).

### Changed
- `sv_screen_module` and `sv_module_ok` (latest definition 0138): the `daily-plan` screen follows the `daily_plan` module, and site-view right suffices to save its views.
- Project data zeroing plan: `daily_plans` and `daily_plan_rows` are project data (delete), and the `daily_plan.settings` setting remains within `settings`.
- `UnifiedFilter`: a screen with no server fields (daily plan) shows only its extra filters instead of the button not appearing.
- The matrix and sidebar tests know the new row and entry.

### Security
- **Gate parity with the list (security review 2026-11-24):** reading requires, for each region, that the region be within session scope **and** the user hold `view` right on the `daily_plan` or `sites` module for that same region (`dp_right`: an active assignment covering region and module, or a delegation covering the region); other regions are excluded, and if nothing remains the request is rejected (403 `action_forbidden`). Export also requires `export` for each region. Every write gate requires view right on the region above the matrix level.
- Every new function is SECURITY DEFINER with a search path ending in `pg_temp`, owner `pmis_definer`, and PUBLIC right revoked; `pmis_app` has only the ten gates. Every gate takes the actor from `app_actor()` and verifies region scope, matrix level and version under row lock, and audits every write before/after. Export is audited.

### Open
- "Daily plan" is displayed as an independent entry under the "Work" group immediately after "My work" (the sidebar supports submenus only for the Sites Master).

---

## 2026-11-24 (198): Project data reset from Settings with approval of two system admins, and the backup condition (migration 0146, contract 0.15.62)

### Decisions
- **Owner decision 1 (two eyes):** a system admin (never a delegate) requests a project data reset with a reason (at least 10 characters), an extra step and the typed confirmation phrase `RESET <database name>`; and a **different** system admin approves with their extra step and reason; nobody approves their own request (403 `self_approval_forbidden`, another user and another session, and a CHECK constraint in the table). The request expires after 30 minutes by default (guarded setting), and any system admin can cancel it. With one active system admin the screen rejects the request (409 `single_admin`) and says the way is the operator script on the server; no override.
- **Who starts execution (technical decision):** approval executes nothing; execution is started only by **the requester or the approver** (not a third admin), with an extra step, typing the phrase a second time and If-Match, and the request approved and not expired.
- **Owner decision 2 (backup):** execution is rejected (409 `backup_missing`) unless the system log records a **successful** database backup within the last 24 hours (guarded setting). The exact rule: a row in `system_log` whose source is `backup`, level `info`, context `script` = `db-backup`, `event` = `backup_ok` and `type` = `full` or `diff`. Before this change `db-backup.sh` did not write to the system log on success (only a `job_runs` row, and `db-backup-check.sh` writes only problems), so it now writes this row after every successful backup. The screen shows the last backup time, its type and repository, and the latest backup-check error if newer.
- **One plan:** the table list (KEEP / DELETE / MIXED), deletion steps and checks moved to the database (`data_reset_plan()` and `data_reset_core()`), and the operator script and screen both call them; no two different copies. The three new tables are classified KEEP in the plan and in `docs/ops/data-reset.md`, and the script test now verifies the page mentions every table with the same plan decision.
- **Sessions (technical decision):** all sessions end except the session of whoever started execution (to follow progress and see the result and recovery steps); the operator script ends them all as before.
- **Maintenance mode (technical decision):** while the execution transaction is open the server answers 503 `maintenance` (with `Retry-After`) on every route except the two progress reads, `/auth/session` and `/health`, before the session guard and before any transaction. Execution waits for in-flight requests in its process to finish (15 seconds maximum). An execution whose process stopped holds no lock: after two minutes it is not counted, the screen shows it "stopped" and cancellation closes it as "failed" (nothing was deleted).
- **Quarantine location in Settings (technical decision):** `<STORAGE_DIR>/.pre-reset-<timestamp>` inside the storage, not beside it as in the operator script, because the server writes only the storage (`ReadWritePaths` in systemd, and the root is owned by root with 0755 permission), so the move remains a rename on the same filesystem, and no storage key can name it (a key does not start with a dot).
- **MinIO/S3:** execution is rejected with a clear message (409 `storage_not_supported`); a safe move for MinIO was not written (see "Open").

### Added
- Migration `0146_settings_data_reset` (its byte-for-byte identical mirror `db/sql/145_settings_data_reset.sql`):
  - The role `pmis_reset_owner` (NOLOGIN, BYPASSRLS) owns `data_reset_plan()`, `data_reset_core(execute, reason, detail, keep_session, request)`, `data_reset_delete_unkept` and `data_reset_deleting()`; it alone has SELECT on all plan tables and DELETE on DELETE and MIXED tables (and UPDATE on the rest only because `LOCK ... IN SHARE MODE` requires it), so no other SECURITY DEFINER function gains these rights. EXECUTE on the core is for `pmis_definer` only (Settings gates) and the superuser (the script).
  - The tables `data_reset_requests` (the request: who requested, who approved, who executed, the backup, result and error; one open request by unique index; no deletion, and a closed one does not change), `data_reset_request_files` (every file and its fate: moved, missing, rejected) and `data_reset_marker` (the running transaction mark).
  - The gates (owner `pmis_definer`, EXECUTE for `pmis_app`): `data_reset_state_json`, `data_reset_request_get`, `admin_data_reset_request`, `admin_data_reset_approve`, `admin_data_reset_cancel`, `admin_data_reset_start`, `admin_data_reset_execute`, `admin_data_reset_fail`, `admin_data_reset_files_claim`, `admin_data_reset_files_record`, `admin_set_data_reset_settings`, and `data_reset_maintenance`.
  - The guarded setting `data_reset.settings` (`request_expiry_minutes` from 5 to 240, default 30; `backup_max_age_hours` from 1 to 72, default 24), the notification type `data_reset_request` (other system admins are notified), and the security-log event `project_data_reset` (for each step: request, approve, cancel, start, completed, failed, files).
- Contract 0.15.62: `GET /settings/data-reset`, `PUT /settings/data-reset/settings`, `POST /settings/data-reset/requests`, `GET /settings/data-reset/requests/{request_id}`, `POST .../approve`, `POST .../cancel`, `POST .../run` (202), `POST .../retry-files`; schemas `DataResetState`, `DataResetRequest`, `DataResetSettings`, `DataResetBackup`, `DataResetPlanTable` and `DataResetFiles`; response `ServiceUnavailable`; error codes `single_admin`, `backup_missing`, `request_expired`, `reset_running`, `plan_incomplete`, `storage_not_supported`, `quarantine_unavailable` and `maintenance`. `apps/web/src/api/schema.d.ts` was regenerated.
- Server: `DataResetController` and `DataResetService` (execution in the background in a dedicated transaction in the executor's name and session after start approval, then moving files and recording every result), `MaintenanceService` (maintenance mode) and `data-reset-files.ts` (moving to quarantine by the rules of `reset-project-data-quarantine.sh`).
- UI: Settings > Data > **Data reset** (system admin only, hidden from others), in Arabic and English and light and dark modes: a large danger warning, what is deleted and what remains from the plan with counts, backup status, the request form (reason, typed phrase and extra step), the approval and cancellation screen for the other admin, progress (polling every two seconds with the `X-PMIS-Live` header), the result and recovery steps, and editing the two settings. The eight routes in `REAL_API_AUTH_USERS`, and MSW mocking in `handlers.dataReset.ts`.
- Tests: `apps/api/test/settings-data-reset.test.ts` with a dedicated database (`TEST_DATABASE_URL_DRST` in `test/global-setup.ts`) on the synthetic data of `tests/ops/reset-seed.sql`: 21 tests; `tests/db-security/cases/E10_settings_data_reset.sql`: 16 cases; `apps/web/src/pages/dataReset.test.tsx`: 6 tests; and the operator-script test 45 checks (including the page/plan match check).

### Changed
- `infra/scripts/reset-project-data.sql` became a one-transaction wrapper around `data_reset_core` with the same outputs (`PLAN|`, `FILE|`, `DONE|`); it no longer disables `document_files_guard` and does not use TRUNCATE: guards allow deletion only for the reset role while the mark carries the running transaction number. The transaction is READ COMMITTED after locks on all plan tables (EXCLUSIVE for project tables and SHARE for the rest), so no writer in any table until commit, and no row written just before start remains unseen. The script rejects execution while a Settings request is approved or being executed, and Settings rejects (409 `reset_running`) while the script runs (the same advisory lock).
- Redefinition from the latest definition: `doc_files_guard` (0038), `snag_photos_guard` (0056), `dash_owner_rows_frozen` (0059), `reg_backstop` (0019), `wf_backstop` (0015) (one line allowing a running reset), and `log_system_write` (0045) rejects the `backup` source from a `pmis_app` session. The `security_log_event_check` constraint includes `project_data_reset`.
- `infra/backup/db-backup.sh` writes the system-log row after a successful backup, and `test-db-backup.sh` verifies it.
- `docs/ops/data-reset.md`: the two execution methods, Settings step by step, the backup rule, maintenance, files, recovery after a reset from Settings, and the three new tables.

### Security
- The most dangerous function in the system: all gates are SECURITY DEFINER with `search_path = pg_catalog, public, pg_temp`, and EXECUTE revoked from PUBLIC; the database verifies the actor (system admin, no `on_behalf` delegation, a live session for them in the signed context, extra step), the two eyes, expiry, version (If-Match mandatory and `*` not accepted), backup, and lock. A replay request is rejected because status and version changed; and simultaneous start twice succeeds once (test).
- The database part is executed once: `admin_data_reset_execute` rejects a request that is not `running` or was committed, an executor other than the session holder, or a start older than two minutes. A failure after commit in moving files is recorded (`files_pending`) and only the move is retried (`retry-files`).
- `pmis_app` has no right on the three tables (`db/sql/app_grants.sql`), and writes neither the mark nor the `backup` source in the system log, so it cannot open the deletion guards or forge a backup.
- Files are moved and never deleted: no symlinks, real-path containment inside storage, regular files only, no overwriting a file; nothing outside storage is touched (test).
- Audit evidence: one `project_data_reset` line on the audit-log chain in the executor's name with the requester, approver and backup (counts only), an audit line for each step, a security event for each step, and every ended session in the security log; both chains verify after execution (test).

### Open
- Moving files for MinIO/S3 is not written (execution is rejected).
- The quarantine location is inside storage in Settings and beside it in the script; unifying them requires a writable quarantine root prepared by the installer.
- The server needs the updated `db-backup.sh` and a successful backup after it before the first execution from Settings.
- A compromised `pmis_app` can hold the advisory lock and keep the server in maintenance mode (denial of service, not deletion).

---

## 2026-11-24 (199): No screen stays on "Loading…": Settings > Notifications and Security and every tab and section (W4, UI only, no migration and no contract change)

### Changed
- Root cause (owner image 6): Settings screens displayed "Loading…" whenever their data was absent, and a failed read leaves the data absent forever. Before #188 to #194, the notifications and employee-field visibility routes answered 501 `not_available` in hybrid mode, so the screen hung; and today, with all routes served, the same screen hangs at 403 for whoever opens Settings without that screen's permission.
- Verification on the real server: a local NestJS UI on a new database with all migrations, and the web in hybrid mode (`VITE_USE_MOCKS=true` and `VITE_REAL_API=auth-users`). As system admin: notifications (25 types and the real policy), employee-field visibility and log retention duration work. As an `admin.settings` delegate (edit for all regions) who is not a system admin: field visibility, retention duration, dashboard, Grid Power request warnings, and team and scope matching were hanging.
- A shared `QueryFallback` component in `components/States.tsx`: "Loading…" only while the read is in progress; rejection (403) displays the usual "You do not have access permission" state, 501 `not_available` displays "Not available yet" with a hybrid-mode note, and any other error displays the error with "Retry". Used by: notifications, field visibility, retention duration, mail types, WIP limits, identity and themes, import, dashboard, Grid Power warnings, team and scope matching (with it the contractor reports table), historical loading, contractor rules, weights, and the SLA groups and weights editor.
- Contractor rules and weights displayed on rejection an empty form or "no versions" as if they were the saved data; they now say "You do not have access permission".
- The notification-types catalogue (`api/settings.ts`) and the permissions catalogue (`api/admin.ts`) shared the query key `['catalogue']`, so the notifications screen read the permissions catalogue after opening delegation or permission profiles. The first now has its own key `notification-catalogue`.
- Use of the non-existent key `common.error` was removed (it appeared as raw text in WIP, identity and import). New translation keys: `states.not_available`, `states.not_available_hint` and `states.load_failed` (in Arabic and English).
- The audit table (screen, status, cause, fix) for every sidebar item and every Settings tab and section is written in the plan `docs/plans/2026-11-23-next-ui-cleanup.md` (section W4), and W4 is "Done" in the status table. No missing route on the server.
- Tests: new `src/pages/settingsNoEndlessLoading.test.tsx`: displays every tab and section from `SETTINGS_TABS` with served data, then with every read answering 403, then 501 `not_available`, and fails if "Loading…", a busy indicator, or a lone "…" remains after queries settle; with notifications and security cases (no permission, not available) and the catalogue-key collision. On the previous code it fails on seven screens.

### Open
- An `admin.settings` delegate (edit for all regions) reads the notifications policy (200) but is rejected in log retention duration, dashboard, project weights, Grid Power warnings, and team and scope matching (403). The screens now say that clearly, but unifying the server reading rule is a decision for the technical lead.

---

## 2026-11-24 (200): Site page with one phase tab row instead of two overlapping rows (W1, UI only, no migration and no contract change)

### Decisions
- Owner decision 2026-11-23 (W1): the single tab row takes its phases from the site's published workflow version. The list is a merge of the streams and views for this version, as sent by `GET /sites/{id}`: streams first in their order, a view carrying a stream code (CW and TE) is the same phase, and any other view (O&M) comes after the phase of the view before it. The seed gives: All, Design and acquisition, Civil works, Installations, Operations and maintenance, Handover and closure, Dismantling. No list written in code.
- A stream phase filters by stream (`stream=`), so the stream summary, table and milestone line match. A view-only phase (O&M) filters by view (`view=`). Therefore CW FAC, HOTO and TE FAC appear under "Handover and closure" (their stream) and under "All", not under "Civil works" or "Installations".

### Changed
- The step 1 result is written in the plan `docs/plans/2026-11-23-next-ui-cleanup.md`: row A is the streams row `site-stream-tabs` in `pages/Site.tsx` (filters by the task phase group, migration 0015), and row B is `components/ViewTabs.tsx` (`site-view-tabs`, work views, migration 0023). Both follow the site workflow version, and neither has a screen in Studio.
- `pages/Site.tsx`: one row `site-phase-tabs` (the new component `components/SitePhaseTabs.tsx` and logic `lib/sitePhases.ts`) instead of the two rows. `ViewTabs.tsx` and the translation keys `sites.view_all` and `sites.views_label` were deleted, and the row title became "Phases" (`site.phases`).
- The stream summary (`site-stream-summary`: status, progress, overdue, milestone date) under the single row, shown for the selected phase when it is a stream.
- A phase to which no task applies for the site is disabled with a tooltip: a stream whose status is `na`, or a view with no non-N/A task, or dismantling while it has no stream in the API. Right and left arrows (reversed in RTL) move between enabled phases only.
- Old links remain: `stream=` opens that stream's phase, and `view=` opens that view's phase (`view=CW` opens Civil works), and `stream=` wins if both exist. The back link to the Sites Master carries both parameters as they are.
- Tests: new `src/pages/sitePhases.test.tsx` (order from settings, merging, disabled phase, old links, summary position, arrows, Arabic and English), and updating `siteRegister.test.tsx` and `e2e/streams.spec.ts` to `site-phase-tab-*`.

### Open
- No Settings screen to edit streams and views: they are seed data per version. If the owner wants to change phases or their order from Settings > Workflow, that is later work with a contract version.

---

## 2026-11-24 (202): Settings: deleting the Site360 tab and moving Master columns to "Workflow > Columns" (W3)

### Decisions
- Owner decision (2026-11-23, W3): everything remaining in the "Site360" tab in Settings moves to **Settings > Workflow > Columns** with the same permissions. The tab was deleted, and the user-visible name became "Sites Master" (in English Site Master). Code names and API routes (`/site360/...`) did not change.

### Added
- A new **Columns** section (`/admin/settings/workflow/columns`) in the Workflow tab: a list of all Master columns in their order whatever their source (site fields, scope flags, registers, formulas, tasks), with the Sites Master menus for each column, and status columns (FX:GE) fixed in every menu. Changing menus is by the same dialog (reason, extra step) through `PATCH /site360/columns/{ord}/sections` and with the same permission (`site360_col_can_admin` on the server). The section links to the workflow editor for renaming, type change, disabling and adding.
- What the Studio lacked (written in the plan): the full list, changing the menus of a column not fed by a task, displaying fixed status columns, and reading from `GET /site360/sections` for whoever opens Settings.

### Changed
- `LEGACY_SETTINGS_PATHS`: the two old links `site360` and `site360-columns` open `workflow/columns` preserving the query.
- Translation: every user-visible "SITE 360", "Site360" and "Site 360" in `en.json` and `ar.json` became "Site Master" and "Sites Master" (site-not-found messages, templates page, new site, map, locks, WIP board, column menus). The key `settings.tab_site360` was deleted and `settings.section_workflow_columns` added.
- Tests: `settingsRedirects` (tabs without site360, the two old links), `Site360Columns.test` (list, dialog, saving with reason, old links, Arabic), and `templatesStreams` (new text).
- No migration and no contract change.

## 2026-11-23 (197): System settings screens on the real server: defects liability period (DLP), idle task alert, notifications policy, and holiday import (migration 0145, contract 0.15.61)

### Decisions
- The eight routes that were answered in hybrid production with 501 `not_available` are now served by the server: `GET /settings/dlp`, `POST /settings/dlp/versions`, `GET`/`PUT /settings/idle-task-alert`, `GET`/`PUT /settings/notification-policy`, `GET /settings/notification-policy/catalogue`, `POST /settings/holidays/import`. All rules are in the database (permission, closed schema, cross-field rules, version, extra step, audit).
- **Idle days are one setting**: the "idle task alert" days (B12b, default two working days) are the same as `stale_idle_days` in dashboard settings (0113, Q523: one limit for all tasks). No duplication: the two screens write the same value, and the "stale" badge and dashboard counter read it. The only new thing is the on switch `tasks.idle_alert`, and the version number (ETag) moves if either screen changes the value.
- **DLP with versions**: table `dlp_versions`; version 1 from the in-force values (CW 3 months, TE 12 months). A version takes effect from today or later and does not precede the latest version (Q600), so DLP does not change for any issued PAC. The SLA start event `DLP:<task>:<key>` sums the months in force **on the PAC date**, not today.
- **Holiday import**: the approved template `TPL-HOLIDAYS` (xlsx) only, as the owner decided in ADR 0011; a CSV file is rejected. It is applied immediately (holidays are settings, not an L1/L2 batch); one wrong row rejects the whole file.

### Added
- Migration `0145_settings_screens_api` (its mirror `db/sql/144_settings_screens_api.sql`):
  - `dlp_versions`, `dlp_months_at(key, date)`, `dlp_settings_json()` and `admin_publish_dlp(body, reason)` (system admin or `admin.settings` delegate, edit for all regions, reason, extra step, field errors `in_the_past`, `before_latest_version`, `out_of_range` and `unknown_key`, audit line `dlp_version_publish` before/after).
  - `idle_task_alert_json()` and `admin_set_idle_task_alert(body, reason, version)` (reason and If-Match, days 1 to 30, audit line `idle_task_alert_update`).
  - The notifications catalogue `notif_catalogue()` (25 types with contract names; security types mandatory for system admins in-app and by mail, and `no_holder` mandatory and immediate), `notification_policy_json()` and `notification_catalogue_json()` (`admin.settings` view or edit), and `admin_set_notification_policy(body, reason, version)`.
  - Template `TPL-HOLIDAYS` (template type `holidays`, seed file columns `db/seed/holidays-2026-2027.csv`) and `admin_import_holidays(rows, reason, meta)`.
- Server: `SettingsScreensController` (DLP, idle, policy, catalogue) and `POST /settings/holidays/import` in the existing calendar module (`CalendarController`), and downloading `TPL-HOLIDAYS` from the templates page for whoever holds calendar edit.
- Tests `apps/api/test/settings-screens-api.test.ts` with a dedicated database (`TEST_DATABASE_URL_SSA`): 27 tests (rejection, validation with unknown keys and the cross-field rule, versions, audit, PAC keeps its value, good and bad file, recalculating open task deadlines).

### Changed
- `calc_setting` (latest definition 0017): the keys `dlp.months.cw` and `dlp.months.te` are read from the version in force today, so every reader of the current value (baseline proposal, DLP end column in the Master) follows the versions.
- `sla_resolve_start` (latest definition 0076) wrapped (`sla_resolve_start_pre_0145`) for the DLP event only; other events as they are.
- `tpl_sync` (latest definition 0105) knows the `holidays` type; the two `template_definitions` constraints accept it.
- Contract 0.15.61: description of the eight routes, `template_kind` includes `list_values` and `holidays`, and `ImportBatch.affected_open_tasks`. `apps/web/src/api/schema.d.ts` was regenerated.
- UI: the eight routes moved from `NOT_AVAILABLE` to `REAL_API_AUTH_USERS`; the calendar screen accepts `.xlsx` only; the templates page does not show "Upload" and "Prefill" for the holidays and list-values templates (they are uploaded from their screens); new field-error texts in Arabic and English.

### Security
- All new functions are SECURITY DEFINER with `search_path = pg_catalog, public, pg_temp`, owner `pmis_definer`, and EXECUTE revoked from PUBLIC; `pmis_app` has only the read and write gates and `dlp_months_at` (called by `calc_setting` in the reader's session). Permission is checked in the database.
- `dlp_versions` has no write right for `pmis_app` (`db/sql/app_grants.sql`); the keys `notifications.policy` and `tasks.idle_alert` are guarded by `settings_guarded_keys` (0072), so they are written only through their gates.
- Security and system rows in the notifications policy and `rate_cap_per_hour`: system admin only (delegate 403 `delegate_forbidden`) with an extra step, and system admins are notified in-app in the actor's name.
- The holiday file passes the same upload guards (size limit 413, xlsx guard against macros and zip bombs before any parser, the `_tpl` sheet, current version and header row); every rejection is written in the system log. The file is not stored (like other template imports), so it does not pass the virus scanner.
- Security review (medium, permission bypass): also became "protected", i.e. system admin only (delegate 403 `delegate_forbidden`) with an extra step and notifying system admins: turning the policy off or on, time zone, summary hour, and working days. And the system admins group must remain a column (`/columns` `mandatory_locked`), and every mandatory type going to system admins remains enabled for them in the resulting policy, not only when its cell is mentioned in the request.
- New security cases: `tests/db-security/cases/E7_settings_screens_api.sql` (23 cases).

### Open
- Q600 to Q604 in `docs/spec/open-questions.md`: not backdating a DLP version, the DLP end column in the Master (FG), an existing holiday date with other values on import, default catalogue recipients and channels, and when the idle alert is actually sent.

---

## 2026-11-23 (195): Master import reads "Pending" and "N/A" as the owner intends, skips key-only rows, and converts Grid Power requests from PR-PO to the Grid Power register (migration 0144, contract 0.15.58)

### Decisions
- Owner decisions (2026-11-22) after the summary of his real Master errors (counts only), **on the Master import path only** (import and comparison, and uploading the `TPL-MASTER` template); manual entry and other templates remain on today's rules:
  1. "Pending" (any letter case, after trimming) in a date, number or list cell = an empty cell (not yet done), without error, and counted in the batch notes.
  2. "N/A" (`n/a`, `na`, `not applicable` and `-`): in the task's **actual date** column the task becomes N/A when the batch is submitted, as a rule-based admin override (type `master_na`, no executor), reversible through `POST /overrides/{id}/revert` and not reapplied after reversal, like the 0126 and 0134 precedents; and in any other date, number or list column = an empty cell. A list carrying "N/A" or "Pending" among its values keeps it as a value.
  3. A register row carrying only its keys (Site ID, register type, Record ID and the template's natural keys) is a placeholder row: skipped and counted, and is neither an error nor `scope_conflict`.
  4. A PR-PO row whose scope is Grid Power (rule `wrong_register`) is converted to the Grid Power register in the same import and passes through the Grid Power batch path.
  5. Empty Order Status is derived: `po_wo_issued` if a PO / WO date exists, otherwise `pr_raised`, from existing list values.
  6. An Acquisition candidate with a Contract Sign-off Date and Selected not Yes is made Selected = Yes, only if no other candidate for the same site is selected (in the file or in the register).

- Owner decisions (2026-11-23, "choose the best") on the open questions:
  7. **Q582** Empty Order Status is derived from existing list values only: `Completed` if the row carries a delivery or completion date, otherwise `Active` (a purchase request is open until delivery even if a PO / WO was issued for it). There is no delivery or completion field in PR-PO today, so a derived row is not Completed. The rule is **enabled**, and the values are in the setting and change only through definer functions.
  8. **Q583** When import makes Selected = Yes (decision 6) and Selection Date is empty, the Contract Sign-off Date is taken as the selection date, with warning `selection_date_from_contract` and counting it in the batch notes and its audit line.
  9. **Q584** One Grid Power request per site remains; a second different request for the same site remains error `gecol_one_per_site` for review. The question is closed.

### Added
- Migration `0144_master_import_na_routing` (its mirror `db/sql/143_master_import_na_routing.sql`):
  - The columns `task_instances.master_na` and `master_na_at` with guard `mina_guard_task` (the definer and its mark in `hgd_marks` only), an `admin_overrides` row of type `master_na` with no executor, an `admin_override` step, and audit line `task_master_na`; reversal `mina_restore_task` (line `task_master_na_restore`).
  - A task is not made N/A if it is a milestone, or carries a date (actual, start, submission or approval), or is approved, or in entry, review or approval, or has a human step (submit, approve, reject, claim, release, reassign, reopen, start, review), or a register record in review, or is held by a gate (`gate_closed:*` or `wf_gate_hold`), or the system admin previously reversed it. If the row carries other values for the same task, N/A is read as an empty cell. A draft (Save Draft) makes nothing N/A. After marking: `wf_unlock_successors` then `calc_refresh_site` unless a historical load is working on the site (`gmp_site_deferred`, so its rules decide at its end).
  - The column `import_batches.import_notes` (counts only, no values): `pending_as_empty`, `na_as_empty`, `na_task_requested`, `na_task_not_applicable`, `na_task_marked`, `na_task_not_marked`, `placeholder_rows_skipped`, `routed_to_gecol`, `routed_from_procurement`, `order_status_derived`, `order_status_not_derived`, `selected_set_by_import`, `selection_date_from_contract` and `selected_not_set`; and warnings with the same names on batch rows, and audit line `import_batch.master_import_rules` per batch.
  - Routing to Grid Power: PR No. ← Grid Power PR No., PR Date ← Grid Power Request Date, and Remark ← Remark; it fills only blanks in the same site's Grid Power row from the Grid Power sheet (Grid Power sheet values remain), and on value conflict the converted row remains an independent error `gecol_one_per_site`. With no Grid Power sheet in the file, a Grid Power batch is created with the PR-PO sheet.
  - The setting `imports.master_order_status_derived` = `{"open": "Active", "completed": "Completed", "completion_field": null}` (protected by `settings_guarded_keys`): rule 5 is enabled by owner decision (Q582); `completion_field` is the PR-PO field meaning delivery or completion (none exists today).
  - Contract 0.15.58: `Override.kind` `master_na`, `ImportBatch.import_notes` (`ImportNote`), `MasterImportOutcome.batches[].import_notes`, and the new note codes in `register_notes`; `apps/web/src/api/schema.d.ts` was regenerated.
  - The API: `ImportBatch.import_notes` in the batch response. Tests `apps/api/test/master-import-na.test.ts` (database `_mina`).

### Changed
- After merging main: the migration was renumbered to 0144 (0136 to 0140 became on main, and 0141 to 0143 reserved for other branches), and `ao_current_matches` and `admin_override_revert` were re-derived from their latest definition (`0136_moved_past_site_rfi`) so the `manual_ms_moved_past` type remains, and the two `admin_overrides` constraints accept the four rule types (`gate_moved_past_open`, `no_microwave_na`, `manual_ms_moved_past` and `master_na`).
- After merging 0140 (absence and reassignment): a leader decision on the task (`task_cover_decisions`: keep, reassign, or act on behalf) counts as a human step, so the task is not made N/A after it. No 0140 function was redefined here.
- The internal functions `imp_master_plan`, `imp_master_unit`, `imp_stream_eval`, `imp_stream_close` and `imp_submit_stream_finish` were renamed `*_pre_0144` and wrapped by functions with the same name and signature (as `reg_validate` was wrapped in 0063): preparation before them for a Master sheet or register unit only, and notes after them. No judgement in them changes.
- `hrg_stage_registers` (0093) was redefined with routing; `ao_current_matches` and `admin_override_revert` (0134) know `master_na`; the two `admin_overrides` constraints accept `master_na` for the rule type.

### Security
- Every new, wrapped or redefined function: SECURITY DEFINER (except the guard, which works with its writer's permission), `search_path = pg_catalog, public, pg_temp`, owner `pmis_definer`, and EXECUTE revoked from PUBLIC and from `pmis_app`; the reversal gate remains `admin_override_revert`. The new columns are revoked from `pmis_app`, and no new table.
- The mark is not taken from the file or the caller: `mina_*` keys are stripped from rows before preparation.
- (Security review) Making a task N/A requires entry rights for that task for whoever uploaded the file, at preparation and again at submission (`mina_rights_check`): import region (`templates` import) and edit region (`sites` edit) for the task's region, entry-level L1 eligibility (`wf_is_eligible`, or the system admin when there is no level holder, or historical-load override with direct approval), and the submitter is the file uploader themselves; otherwise the row states the reason (`region_forbidden`, `action_forbidden`, `not_entry_holder` or `not_uploader`) and nothing is marked. The batch summary audit line `import_batch.master_na` is not marked as an admin override (every task has its override line), so it no longer rejects submission by a non-system-admin user.
- New security cases: `tests/db-security/cases/E5_master_import_na.sql` (11 cases).

### Open
- Q582, Q583 and Q584 were answered (2026-11-23, see "Decisions").
- Q581: PR-PO fields with no Grid Power counterpart (PO / WO No., PO / WO Date, Order Status, Delivery, Team) are not saved on routing and are mentioned in the row warning.
- No API test was written for the `TPL-MASTER` upload path itself (the same functions, covered through the import and comparison path).
---
## 2026-11-23 (196): Moving quarantine files in the project data zeroing script is safe from symlinks, and classification of the two migration 0140 tables (follow-up to 194)

### Security
- Security review (medium): moving to the quarantine folder worked with root permission on paths built from database keys inside a folder owned by the service account, so a symlink in `STORAGE_DIR` or a key containing `..` could make root move files from outside storage. The move in `infra/scripts/reset-project-data-quarantine.sh` now:
  - Rejects an empty or absolute key, one with an empty, `.` or `..` component, or one not matching the API key format; and rejects any path component under storage that is a symlink, any target that is not a regular file, and any target whose real path (`realpath -e`) leaves storage.
  - `mkdir` and `mv` work with the storage owner's permission via `runuser`, not root permission.
  - Before any change the script stops if `STORAGE_DIR` or the parent folder is a symlink, or if storage's real path differs, or if the parent is not owned by root or is writable by group or others. The quarantine folder is created with `mkdir` (not `install -d`) and checked to be a regular folder.
  - Every rejected key is mentioned in the manifest and summary and remains in place, and nothing is ever deleted.
- The test `tests/ops/reset-project-data.test.mjs` adds 9 move checks: a regular file is moved; a symlink file, a symlink folder in the path, `..`, an absolute key, an empty component, an empty key, and a folder are all rejected and remain in place; and nothing outside storage moves (44 checks).

### Changed
- Migration 0140: `task_cover_decisions` (leader decisions on tasks) = DELETE, following their tasks. `absences` (employee absences) = KEEP: they concern people, not sites; mentioned in "Open" in `docs/ops/data-reset.md`. The plan now classifies 202 tables (KEEP 112, registers 15, MIXED 16, DELETE 59).

## 2026-11-23 (194): An operator script to zero project data on the server while keeping users, settings and logs (owner request, scope approved 2026-11-23)

### Added
- `infra/scripts/reset-project-data.sh` (run with root permission on the server): the default mode is a dry run printing for each table the number of rows to be deleted and remaining and changing nothing. `--execute --reason "..."` requires typing the phrase `RESET <database name>` on the terminal, and rejects non-interactive input except with `--yes-i-have-a-backup <dump>` (a `pg_dump -Fc` file readable by `pg_restore --list`) and `--confirm`. In order, stopping at the first failure: free-space check, stopping `gsdn-pmis-api` (restarted on exit whatever happens), a full `pg_dump -Fc` backup to `/var/backups/gsdn-pmis/pre-reset-<time>.dump` checked with `pg_restore --list`, and a tar archive of the documents folder (`STORAGE_DIR`) checked with `tar -t`, then one transaction, then **moving** (not deleting) deleted rows' files to `<STORAGE_DIR>-pre-reset-<time>` on the same filesystem with a key manifest, then a summary, recovery commands (`pg_restore`) and how to delete quarantine later. Database name and port from `DATABASE_URL` in `/etc/gsdn-pmis/pmis.env` as the installer writes it.
- `infra/scripts/reset-project-data.sql`: a plan classifying all 200 `public` tables (KEEP 111, registers 15, MIXED 16, DELETE 58), stopping if a table appears with no decision. Deletion in foreign-key order without `CASCADE`; then a check inside the transaction: every KEEP table with the same count, every MIXED table with only its kept rows, and every DELETE table empty, otherwise `RAISE EXCEPTION` and everything is cancelled. Then ending all open sessions, one audit line `project_data_reset` (counts only, reason from the operator, no executor as migrations write) sealed on the hash chain, and checking that the audit log increased by one line and the security log by one line per ended session only.
- `docs/ops/data-reset.md`: the reviewable contract: every table with its decision and reason in one line.
- Test `tests/ops/reset-project-data.test.mjs` (no dependencies, via psql, synthetic data in `tests/ops/reset-seed.sql`): a database from all migrations, the dry run through the script changes nothing, rejecting `--execute` without a terminal, full rollback when a kept row points to a site, then zeroing: the 58 tables empty, KEEP tables matching row by row, users found for login, both audit and security chains sound with `log_verify_chain`, and a second dry run finds nothing (35 checks).

### Security
- The audit log, security log and their chains, system log and other logs are never deleted or modified (KEEP, and their triggers reject that anyway). The only guard bypassed is `document_files_guard`, turned off inside the transaction for the project-file deletion statement alone and restored before the check (and the check fails if not restored), and the files themselves are moved to quarantine. The frozen tables `task_delay_periods`, `ps_manual_values`, `ps_manual_plans`, `dash_snapshot_runs` and `snag_photos` are project data the owner asked to delete, and nothing points to them, so they are emptied with `TRUNCATE` without CASCADE.
- Numbering counters and `doc_number_issues` remain, so no number is ever reused. The audit line carries counts only, no value from a deleted row. The backup and archive have root permission only (0600).
- No migration and no contract change.

### Open
- Storage in MinIO is not supported yet: the script stops before any change if `S3_ENDPOINT` is set.
- Company contracts (`external_party_contracts` and Contractors register records of type contract) are kept as master data; if the owner sees them as project data they move to DELETE.
- `status_transitions`, `status_updates` and `mail_outbox` are kept because they are append-only by design; waiting mail about deleted tasks may be sent after zeroing.
- The retention period for the quarantine folder and the two backups (documents are kept for the project duration + 10 years) is an owner decision; and the two backups are unencrypted, so they are moved to the encrypted backup store.

## 2026-11-23 (193): User MFA exemption, group creation, notifying system admins and the employee-ID link on the real API (migration 0143, contract 0.15.60)

### Decisions
- The six routes that answered 501 `not_available` in hybrid mode are now served by the API: `GET`/`PUT /users/{id}/mfa-exemption`, `POST /users/{id}/mfa-exemption/revoke`, `POST /groups`, `POST /me/notify-admins`, `POST /auth/employee-id`.
- Workspace's MFA check is the `require_mfa` setting (ADR 0002 item 3, default disabled until IT enables MFA); for local accounts it means a two-step verification code at login and re-verification. An in-force exemption skips it, and an expired exemption does not count. It does not touch Entra Conditional Access.
- `POST /auth/employee-id`: M365 login and the employee register do not exist on the server yet, and a local account takes its employee ID from the admin; therefore the route answers 409 `invalid_transition` for every session with the same body whatever the number (no account disclosure), after format checking (422) and a login-like rate limit (429) (Q625).

### Added
- Migration `0143_users_groups_api` (its mirror `db/sql/142_users_groups_api.sql`):
  - The table `user_mfa_exemptions` (current status per user, history in the audit log) and gate `idm_set_mfa_exempt`: system admin or a delegate holding `users.administer` for all regions (Q620), reason, the executor's own re-verification (signed context), nobody exempts themselves, an admin or delegate is exempted only by the system admin, end date in the future, revocation requires an in-force exemption, before/after audit line, and an in-app notification to the user (and mail through the outgoing mailbox from the API).
  - The readers `idm_mfa_exemption_state` (for the user themselves or a holder of `admin.users` view) and `auth_mfa_required` (for the context user only).
  - `idm_group_create`: `groups.create` for all regions and re-verification; members require `groups.edit` for all regions and pass through `idm_group_add_member` with its ceilings (the creator does not add themselves, no pending or deleted member, post-status check); a name matching another group's name ignoring letter case is rejected (Q622).
  - The table `me_admin_requests` and gate `me_notify_admins`: one request per `notify_admins.cooldown_minutes` period (default 60, Q623), plain text only up to 500 characters without `<`, `>` and HTML entities (Q624), an in-app notification of the new type `assignment_request` and mail to every active system admin, and audit line `admins_notified`.
  - The settings `require_mfa` (false) and `notify_admins.cooldown_minutes` (60) are protected keys (`settings_guarded_keys`).
- The API: `User.mfa_exempt` and `mfa_exempt_until` for the "MFA exempt" badge; login and re-verification answer 401 `mfa_required` when `require_mfa` is enabled without two-step verification and without an in-force exemption; security-log events `mfa_exemption_granted` and `mfa_exemption_revoked`.
- Contract 0.15.60: descriptions of the six routes, 403/422 responses for `notifyAdmins` and 429 for `linkEmployeeId`, and the `assignment_request` type in `NotificationKind`.
- Tests `apps/api/test/users-groups-api.test.ts` with a dedicated database (`TEST_DATABASE_URL_MFA`), and database security cases `tests/db-security/cases/E9_users_groups_api.sql`.

### Changed
- UI: the six routes moved from `NOT_AVAILABLE` to `REAL_API_AUTH_USERS`; the "Awaiting assignment" screen displays the limit error (429) or any error instead of ignoring it; the employee-ID screen displays a clear message for 409.
- Two old tests expecting 404 for `POST /me/notify-admins` and `POST /groups` were updated.
- `mail_kind_catalogue` (redefined from its latest text in 0140): the types `mfa_exemption` and `assignment_request` were added. Both mails are always sent with the same deduplication key `notification:<id>` used by `mail_on_notification`, so including the two types in `mail.notification_kinds` does not send a second mail.
- `log_integrity_step` (redefined from its text in 0055, only the progress expression changes): progress was `floor(100 × checked / total)`, so after the audit chain in a new database exceeded 200 positions, a step that checked rows showed 0%. Now 1 to 99 while checking has not reached the end, and 100 at the end.

### Security
- All functions are SECURITY DEFINER with a fixed search path `pg_catalog, public, pg_temp` and PUBLIC cancelled; identity writers are owned by `pmis_identity_owner` (0009 triggers allow only it to write users and groups), and `me_notify_admins` by `pmis_definer`; `pmis_app` has no right on the two new tables (`db/sql/app_grants.sql`).
- The typed employee ID is not saved as-is in the system log: only a keyed hash.

### Open
- Q620 to Q625 in `docs/spec/open-questions.md`: the delegated right for exemption, who toggles `require_mfa`, group names, alert period and content, and the employee-ID link with M365 and the employee register.
## 2026-11-23 (192): Employee register works on the real server: the card, who sees mail and phone, and row editing (migration 0142, contract 0.15.56)

### Decisions
- Owner request (2026-10-25, settling B13): the employee register carries employee ID (4 digits), name in English and Arabic, phone, mail, job, team and region; managed by the system admin or a delegate, audited, and never permanently deleted. Mail and phone in the card follow visibility settings: by default every logged-in employee sees them, and the admin chooses the roles, groups or people who see each field or do not, and hides a field for one employee.
- The four routes the UI calls answered in hybrid production with 501 `not_available` because there was no table or function for the register (question Q155). They are now served by the server, and the database decides visibility, so a hidden phone or mail does not reach whoever has no right.
- Seed (Q611, technical leader decision 2026-11-23 by owner delegation "choose the best"): no migration seeds the synthetic draft, because the production server has real accounts and would display fictitious people in place of real people. The register starts empty on every server, and the owner fills it from screens and import later; until then every card answers 404. The draft `db/seed/staff-registry.draft.csv` is test data only (there is no development or demo seed path in the repository).
- Who manages the register: the system admin, or a holder of `users.edit` for all regions as the permissions grid calculates it (`app_has_permission` with `app_can`), because the register is general settings, not region data (Q610). A Tripoli-limited delegate is rejected.

### Added
- Migration `0142_staff_registry_api` (its mirror `db/sql/141_staff_registry_api.sql`, byte-for-byte identical):
  - The table `staff_registry`: employee ID is the key (4 digits), mail uniqueness (case-insensitive) and phone (format `+218 9X XXX XXXX`), `hidden_fields` (mail and/or phone hidden for this employee), and `version` for the ETag. Region is for display only and does not restrict visibility, so no region RLS on the table. A trigger rejects DELETE and TRUNCATE for everyone (disabling instead of deletion).
  - Visibility settings: `staff_registry_visibility_state` (one row: version, who and when), `staff_registry_visibility_fields` (`default_visible` per field, true by default), and `staff_registry_visibility_entries` (allow and deny lists: person, role or group; deny wins).
  - No seed: the table starts empty (Q611).
  - The gates (SECURITY DEFINER, owner `pmis_definer`): `people_staff_can_admin`, `people_staff_card` (the card with visibility applied), `people_staff_visibility_get`, `people_save_staff_visibility` and `people_save_staff`, and internal helpers `people_staff_json`, `people_staff_assignee_json`, `people_staff_visibility_json`, `people_staff_matches`, `people_staff_sees` and `people_staff_on_behalf`.
  - Visibility rule: the register admin always sees both fields (Q612); anyone else: the field is hidden if the employee hid it, or the viewer matches the deny list (their person, a role assignment in force today, or active group membership, Q615); otherwise it appears if the default is enabled or they match the allow list. A hidden field returns null and is named in `hidden_fields`.
- Server: module `apps/api/src/staff-registry` (controller and service): `GET /staff-registry/{employee_id}` for any registered employee; `GET` and `PUT /staff-registry/visibility` and `PATCH /staff-registry/{employee_id}` for the admin, with 403 before step-up for others, reason, step-up and `If-Match` (428 without it, 412 for an old version). Inputs are checked with zod (unknown keys 422), `employee_id` in the request body 422 with code `read_only`, and duplicate mail or phone 409 `duplicate` without returning the value.
- Contract 0.15.56: an entry in the version log and a description of who is entitled in the four operations, and `x-db-path` for the two reads. No new route or field. `schema.d.ts` was regenerated.
- Tests: `apps/api/test/staff-registry.test.ts` (10 tests, loading the synthetic draft itself: the card, absence of any seed in the migration and its mirror, rejection for a normal user, regional delegate, without step-up and without If-Match or with an old version, validation, visibility by role, group, person and hiding for one employee, deny wins, before and after audit rows, absence of phone and mail from System Log, duplication, linking to the account, and deletion prevention), `tests/db-security/cases/E8_staff_registry_api.sql` (14 cases) and its line in README; and `tests/db-security/sql/01_fixtures.sql` loads two synthetic rows (1103 and 1104) from the draft.

### Changed
- UI: the four routes moved from `NOT_AVAILABLE` to `REAL_API_AUTH_USERS` in `mocks/realApi.ts`, and the route list in `localSignIn.test.tsx` was updated.
- `useHideStaffFields` (employee data visibility screen) sent `PATCH` without `If-Match` contrary to the contract; it now reads the row version from the card first and then sends it.
- `db/sql/app_grants.sql`: revoking all rights on the four tables from `pmis_app`.
- `docs/spec/staff-registry.md`: what was built and what remains.

### Security
- All functions are SECURITY DEFINER, `search_path = pg_catalog, public, pg_temp`, owner `pmis_definer`, and EXECUTE revoked from PUBLIC; `pmis_app` has only the five gates, and internal helpers have no grant. Permission, step-up (from the documented session context), reason and version are also checked in the database.
- `pmis_app` neither reads nor writes the four tables directly, so there is no path to a hidden phone or mail except through `people_staff_card`.
- No phone or mail is written in System Log; error messages (duplication and others) do not return values. Audit rows keep the full row before and after like the rest of the system. Card reads are not audited (Q614).

### Open
- Q610 and Q612 to Q619 in `docs/spec/open-questions.md` with built default values (Q611 settled): the right used (`users.edit` for all regions), the admin seeing hidden fields, the person's own card, auditing reads, the meaning of role or group membership, an ID with no register row, team letter case, linking to the account, and saving without change.
- Not yet built: register list, adding, disabling and reactivating, TPL-STAFF import, and linking at first login (`POST /auth/employee-id`).

---

## 2026-11-23 (190): Employee absences and leader decisions on tasks work on the server (migration 0140, contract 0.15.54)

### Decisions
- No new owner decision; decision B12b (and decision B14 for disabled accounts) is built as it is in `owner-answers-2026-11-04.md`: nothing transfers automatically on absence, and the leader decides for each task, for a site, or for all the person's open tasks: keep, reassign to a qualified person, or act themselves "leader on behalf of the assignee". Reassignment needs a short reason and is audited, and resets or stops nothing: SLA start and version, task level, phase progress, data, documents and comments remain, and the responsibility matrix does not change.
- The leader is whoever holds `reassign` permission (`overrides.reassign` with `administer`) and the Sites module in the region, or the system admin, as migrations 0031 and 0072 decided (open question Q590).

### Added
- Migration `0140_absences_reassignment` (its mirror `db/sql/139_absences_reassignment.sql`):
  - Table `absences` (annual, sick, emergency, other; from and to, note up to 500 characters, who recorded it, version), two absences for the same person do not overlap (exclusion constraint). An employee records only their annual leave; the leader or system admin records any type for those they lead. On recording, the person's leaders are notified in the inbox (`absence_alert`), or system admins if they have no leader.
  - Table `task_cover_decisions`: leader decisions per task (keep, reassign, act_on_behalf and acted_on_behalf) with one group ID per request (`bulk_action_id`).
  - "Task on a person" (`rsn_task_on`): whoever its current level is pinned on, otherwise the sole qualified person for the level, otherwise (no qualified person) the disabled or deleted account named by the matrix cell. A level shared among several qualified people, and an "all members" level, is on nobody (Q591).
  - Reassignment changes the task holder at task level only: the current level is pinned on the new person (`ball_in_court_user_id`; and in "all members" the member's voice moves). The recipient is qualified in matrix, region and module (`wf_is_eligible`), active and not absent today. A `reassign` step in the task log, audit line `task_reassign` with before and after, and `reassigned` notification to the recipient and previous holder.
  - Acting on behalf: `ops_act_on_behalf` writes the transaction mark (a row in `hgd_marks` of type `rsn_cover`) then calls the same engine transitions (`wf_complete` and `wf_reject`). Permissions per level remain, level skipping for the holder themselves, and the self-approval flag (B5) with step-up for final approval. Steps and audit lines carry `on_behalf_of` = level holder and `on_behalf_kind` = `assignee`.
  - Alerts (`rsn_alerts`): absent, disabled or deleted account (B14), and a task idle N working days (setting `stale_idle_days` in dashboard settings, default 2, the same limit as the "stopped" badge), in regions the caller leads and sees. A keep or act_on_behalf decision silences the absence and disabling alert for the task throughout the idle window.
- The API (`apps/api/src/reassignment`): `GET/POST /absences`, `GET/PATCH/DELETE /absences/{id}` (ETag and If-Match), `GET /reassignments/alerts`, `GET /reassignments/eligible-users`, `POST /tasks/reassign` (Idempotency-Key, dry_run), `POST /tasks/{id}/act-on-behalf` (If-Match, step-up on approve or when the skip chain reaches final approval). `TaskSummary.holder_absent` ("absent" badge) is filled for open tasks.
- UI: the seven routes (with them `GET/PATCH /absences/{id}`) moved from `NOT_AVAILABLE` to `REAL_API_AUTH_USERS` in `realApi.ts`.
- Tests: `apps/api/test/absences-reassignment.test.ts` (19 tests), and security cases `tests/db-security/cases/E4_absences_reassignment.sql` (23 cases).

### Changed
- `mail_kind_catalogue` (latest definition 0072) now includes the two types this release writes: `absence_alert` and `reassigned` (security case SCR-27 became 30 types). And the `misc.test.ts` case for an unbuilt route became `GET /settings/dlp` instead of `/absences`.
- `wf_require_actor` (latest definition 0125), `wf_step` (0051) and `wf_audit` (0069) were fully redefined; the only new thing is the "acting on behalf" branch and the `on_behalf_of` stamp, and `search_path` ends with `pg_temp`.
- Audit-log reader: `on_behalf_kind` became `assignee` for a leader on behalf of the assignee and `system_admin` for others (it returned `delegate`, which is not in the contract). The task log (`GET /tasks/{id}/history`) returns `on_behalf_kind`.
- Absence screen: who is the leader is calculated with `canReassign` (`overrides.reassign` permission with `administer`), and the recipient selector requests qualified people for the task itself (`task_id`) or for the site (`site_id`) by scope.
- Contract 0.15.54: clarifications with no new route or field, and a 409 response for `POST /tasks/reassign` with single-task scope.

### Security
- All new functions are SECURITY DEFINER, `search_path = pg_catalog, public, pg_temp`, owner `pmis_definer`, and EXECUTE revoked from PUBLIC. `pmis_app` has only the gates: `ops_save_absence`, `ops_delete_absence`, `ops_reassign_tasks`, `ops_act_on_behalf`, `rsn_visible_absences`, `rsn_alerts`, `rsn_eligible_users`, `rsn_holder_absent` and `rsn_open_task_counts`. Every gate takes the executor from the documented session and checks leader permission for each region itself.
- The two tables have enforced row security and no right for `pmis_app` on them (`db/sql/app_grants.sql`); sick absence is personal information read only through `rsn_visible_absences` (its owner, whoever leads them, the system admin).
- The acting-on-behalf mark is written only by owner code (`hgd_mark` closed), and its key is the task, executor and transaction number, so no session setting or direct insert substitutes for it.
- After a security review (three medium levels, in the next two commits):
  1. **Separation of duties in acting on behalf:** the mark key became the task, executor, **level** and level holder, and `wf_require_actor` accepts it only at the same level (`rsn_covering_at`), so L1 coverage never works at L2. Whoever completes two levels of the same round through coverage (covered L1 then approved L2 as holder, or submitted L1 as holder then covered L2) has their final approval become self-approval (B5): step-up and the `self_approval` flag in the step, task and audit, through `wf_complete_hw` (redefined from 0073 with one line). A level on nobody (no sole holder) is rejected (409 `invalid_transition`); this is the "no holder" path for system admins. No absence or idle condition (the leader decides, B12b), and the audit line records the holder's state at that moment: absent, disabled, idle days.
  2. **Leader scope:** a person's regions are from their assignments only (not from being a system admin); the system admin or an all-regions assignment holder is "all regions". A regional leader leads a person only if **all** the person's regions are within their regions, and does not lead an all-regions person or a person with no region; they are led by the system admin or an all-regions leader. The same rule (`rsn_leads_person`) in reading, recording, editing and deleting absence, and in alerts, qualified people, reassignment and acting on behalf.
  3. **The person named in `from_user_id`:** in reassignment in all its scopes (including the "all members" level where this person's voice moves) and in `rsn_eligible_users`, the caller must also lead them, not only the person the task is on.
  - Additional tests: 6 API tests (19 in the file), and 6 security cases (23 in E4).

### Open
- Q590 to Q596 in `docs/spec/open-questions.md`: who is a person's leader, which tasks are "on" the person, "all members" levels, assigning to an absent person, keep silencing duration, who edits absence, and acting on behalf in data entry.
- The `/settings/idle-task-alert` setting in the contract has not been built yet; the alert uses `stale_idle_days`. And no inbox notification is sent on task idleness yet; it appears on the alerts screen.
## 2026-11-23 (188): Site RFI that the site has moved past is automatically approved on all sites, and the hook steps aside only during an actually running Master apply (migration 0136, contract 0.15.52)

### Decisions
- A read-only diagnosis on the server (counts only): the 0134 backfill opened 0 gates. On 58 sites TE Completion (MS5) is locked with `gate_closed:G5`, and `gate_eval(site,'G5')` returns `pending` because of `predecessor_not_approved`: the previous milestone Site RFI (MS4, a manual milestone `calc.milestone_manual`) is not approved, although D6, D7, D9 and D10 are approved with actual dates. `gmp_open_gates` works only on a `blocked` gate, so nothing changed. And the 0129 rule (Site RFI for historical load) works only on direct historical-load sites at the end of a completed load, and production loads did not complete (their batches remain `validated` and do not close). And a second confirmed defect: `gmp_site_deferred` (0134) defers the hook while an unclosed direct-approval historical batch concerns the site; two Master batches remained `validated`, so the hook was deferred on all 469 sites forever.
- Owner decision (2026-11-22): "Site RFI is automatically approved on any site that has moved past it", i.e. the 0129 rule generalised to every site (live or historical), continuous and once by backfill:
  1. A manual milestone (today MS4) open, in entry, or locked and ready, which the site has moved past (a later task approved with an actual date, evidence 0127 `hgd_evidence`), is directly approved with its prefilled date; and without a prefilled date, with the earliest later approved task date with an "inferred" mark. A milestone with a human step (submit, review, approve, reject, reopen, reassign) is not touched, nor a date written by a person (a date differing from the prefilled one, or an `edit_date` date override even if reversed), nor a milestone held by a gate (G4 closed or pending or stop work), nor a milestone the system admin reversed under either type.
  2. A system-rule admin override (no executor) of the new type `manual_ms_moved_past` so the date remains distinct from `historical_manual_ms_approved`; reversible through `POST /overrides/{id}/revert` (system admin, reason, step-up). Reversal under either type prevents both rules from approving it again.
  3. The hook steps aside only during an actually running Master apply.

### Added
- Migration `0136_moved_past_site_rfi` (its mirror `db/sql/135_moved_past_site_rfi.sql`):
  - `mmp_approve_site`: the rule; new marks `task_instances.manual_ms_moved_past` (+ time) and `manual_ms_moved_past_inferred` guarded by `mmp_guard_task` (current user `pmis_definer` and an `mmp_task` mark in `hgd_marks`); an override line `manual_ms_moved_past` (`acted_by` NULL), a workflow step `admin_override` with no executor, and audit line `task_manual_ms_moved_past`, then `wf_unlock_successors`. Any other path changing the date or taking it out of approval clears the mark and closes the override (line `task_manual_ms_moved_past_cleared`).
  - `mmp_rules_site`: the three rules in order: manual milestone, then gates (`gmp_open_gates`), then D8 (`nmw_mark_site`).
  - `mmp_restore_task`: reversal returns the milestone open at L1 with its prefilled date (no date if inferred), line `task_manual_ms_moved_past_restore`; what was calculated after it is not withdrawn (Q81).
  - **One-time backfill** `mmp_backfill` (migration session only, `app_ctx_legacy`): every active non-cancelled site with a task behind a closed gate (for any reason, including `pending`), or D8 open, or an unapproved manual milestone after which there is an approved task with a date: milestone, then gates, then D8, then `calc_refresh_site` up to 12 rounds, notifications muted (`hist_quiet`), and one audit line `manual_ms_moved_past_backfill` with counts only (approved manual milestones by code and inferred, gates by gate, D8, and approved milestones before and after), and no line if no site was in scope.
- Contract 0.15.52: override type `manual_ms_moved_past` in `Override.kind`, and `Override.acted_by` absent for it. The UI displays "Workspace (automatic rule)" in place of the executor as in 0134, so no new translation keys.
- Tests `apps/api/test/moved-past-site-rfi.test.ts` with a dedicated database (`TEST_DATABASE_URL_RFI`): the production-shaped case (MS4 open, D6 with antenna "N/A", D7/D9/D10 approved, D8 open, G5 permits unrecorded, an old `validated` historical batch) by backfill and by the hook after any approval: MS4, MS5 and MS6 approved, G5 open as an override, D8 not applicable.

### Changed
- `gmp_apply_site` (0134): the order is manual milestone, then gates, then D8 through `mmp_rules_site`, and the quick check includes an unapproved manual milestone. The change counts as progress, so the chain completes: MS4 ← G5 ← MS5 ← D8 ← MS6.
- `gmp_site_deferred` (0134): defers only with the two transaction marks (`hist_quiet` for the site, `hist_load`) or a `mi_apply_jobs` row with status `running` (0086). The "unclosed batch" condition was dropped.
- `hgd_settle_site` (0134): step 5 does not approve a milestone the system admin reversed under either type. `ao_current_matches` and `admin_override_revert` (0134) know the new type.
- The constraints `admin_overrides_rule_actor_check` and `admin_overrides_revert_check` include the new type.
- `global-setup.ts`: a new `_rfi` database, and the `_sla` and `_f20k` databases are now deleted at the end of the run (they used to remain).

### Security
- All new functions (`mmp_*`) are internal: SECURITY DEFINER, `search_path = pg_catalog, public, pg_temp`, owner `pmis_definer`, and EXECUTE revoked from PUBLIC and from `pmis_app`; the guard `mmp_guard_task` works with the writer's permission. Marks (`mmp_task` and `mmp_restore`) are rows in `hgd_marks` through `hgd_mark` alone; a session setting never suffices. Mark columns are revoked from `pmis_app`; no new table and no new right. `values.prefilled_date` is never read (the prefilled date is what `ms_evaluate` calculates).
- New security cases: `tests/db-security/cases/E6_moved_past_site_rfi.sql` (11 cases).

### Open
- A `mi_apply_jobs` row stuck with status `running` (a lost process) defers the hook on all sites until the resume job ends it (`mi_apply_pending` / `mi_apply_abandon`); shall we add a heartbeat time limit?
- The two old `validated` batches on the server are still open; they no longer defer anything, but closing or discarding them is an owner decision.
- A manual milestone with a "start" or "claim" step from a person (without submission) remains within the rule; for owner confirmation.

---

## 2026-11-23 (187): Dependent lists are enforced on save, clearing a value in bulk edit, and server search in the (and / or) builder (contract 0.15.51)

### Added
- **Enforcing dependent lists on the server:** `PATCH /tasks/{task_id}` (the same save path for the wide table and bulk edit) rejects with 422 and the new code `list_parent_mismatch` a child value in a list that has a parent list if its parent differs from the parent value the site carries (the parent list field in the same task or in another task of the site). The path `/values/<key>` in `errors`, and the problem carries `field`, `list`, `parent_list` and `expected_parent`. The logic is in `workflow/list-parent.ts` and is called after `wf_save_entry` inside the same transaction, so what belongs to permissions, status and version is decided first, and rejection rolls back the whole save. The value is accepted if the parent is empty (as in the UI), or the value has no parent or is not in the catalogue, or the value is a clear (null).
- **Clearing a value in bulk edit:** the "Clear value" checkbox (`bulk-edit-clear`) in `SitesBulkEdit` sends null for the chosen field by the same path. The same preview: already-empty cells are skipped with the new reason `already_empty`, and the list option is not checked. A server rejection (if any) appears as a failure with its message. `planBulk` and `runBulk` accept `null`, and `Site360CellSave.value` accepts `null`.
- **Server search in the (and / or) builder:** a truncated `enum` field (`truncated`) in `FilterTreeEditor` uses the same `ChoiceList` the unified filter uses (query `GET /saved-views/filter-fields/{field}/values` with 300 millisecond delay, and selected values remain visible). `ChoiceList`, `Check` and `useDebounced` moved from `UnifiedFilter.tsx` to `components/ChoiceList.tsx` and both files use them, without a second copy. Without `screen` the normal `select` remains.
- Contract 0.15.51: code `list_parent_mismatch` in `ErrorCode` and the description of `PATCH /tasks/{task_id}` and the 422 response (a non-breaking addition, no migration). `schema.d.ts` was regenerated.
- Tests (run on GitHub CI only): `apps/api/test/task-list-parent.test.ts` (Supertest), `apps/web/src/lib/siteBulkEdit.test.ts` (clearing) and `apps/web/src/components/filterBuilderSearch.test.tsx` (server search in the builder).

### Changed
- The 0.15.50 sentence in the contract saying the server does not reject a child not matching its parent was corrected.
- `UnifiedFilter.tsx` passes `screen` to `FilterTreeEditor`.

### Open
- Visual checking in the browser (wide table and bulk-edit dialog with "Clear value" and the and/or builder on a long list, in Arabic and English, light and dark).
- Required fields are not enforced on save but only on submit, so clearing a required field is accepted on save and its absence appears on submit; no new rule was added.
- Batch upload and Master import write values through internal SQL functions and do not pass the parent-child check.
- Changing the parent value after setting the child does not recheck the child or clear it.
- A child field whose catalogue has no parent field in any site task is accepted without checking.

---

## 2026-11-22 (186): Wide table: bulk edit, server filters, and dependent lists (contract 0.15.50)

### Added
- **Bulk edit in the wide table:** a checkbox in the first frozen cell of each row (`wide-select-<site>`) and a "Select all" checkbox in the header (`wide-select-all`), reusing the same `picked` set and `BulkBar` bar in the page. The "Edit field" button (`sites-bulk-edit`) opens a dialog: choosing one editable column from the current list, then one value by column type (date, number, list, boolean or text), then a preview "N sites will change, and M will be skipped" with the reason for each skip (cell not editable, or locked, or value unavailable for the parent value, or unchanged) before confirmation.
- Confirmation saves each eligible cell by the current path `PATCH /tasks/{id}` with `If-Match` (the cell's own version), at most four requests at once, and one site's failure does not stop the rest. The result summary shows saved, skipped and failed with the reason (403 shows "No permission", and 412 version conflict). Rows are read once after finishing, and after closing only the failed selected remain. Cancelling changes nothing and does not clear the selection. No new permissions and no undo. The logic is in `lib/siteBulkEdit.ts` (`planBulk` and `runBulk`) and the dialog in `components/SitesBulkEdit.tsx`, and single saving became `saveSite360Cell` and bulk saving uses it.
- **Server filters in `GET /site360/{menu}/rows`:** `stage_code`, `bucket` (`mine`, `late`, `waiting_approval` and `closed`), `workflow_locks` and `data_gaps`, with the same semantics and the same SQL as in `GET /sites`: extracted from `sites.service.ts` to `siteStageCtes`, `siteStageConds`, `siteStageIds` and `siteLocksGapsConds` and both lists now use them, with no second copy. Stage, mine, late, locks and gaps filters now appear in the wide view and submenu and are sent to the server. An invalid value gives 422.
- **Dependent lists:** an option of a list that has a parent carries `parent`, and the cell carries `parent_ord` (the parent column's order in the same list). In the inline editor and bulk-edit dialog options are filtered by the current parent value in the same row; with no parent value a hint "Choose the parent first" appears and no options. If the parent column is not in the list, all options are displayed.
- Contract 0.15.50: the four query parameters, `parent` for the option, and `parent_ord` for the cell (a non-breaking addition). `schema.d.ts` was regenerated. Number 0.15.49 is on another branch and will be merged in its order.
- Playwright test `apps/web/e2e/site-wide-bulk.spec.ts`: opening Site Master with `layout=wide`, the two frozen columns remaining visible after horizontal scrolling, editing a cell, and bulk editing two sites, with attached screenshots (en and ar, light and dark). Tests: `apps/api/test/site360-rows-filters.test.ts`, `site360-dependent-lists.test.ts`, `apps/web/src/lib/siteBulkEdit.test.ts` and `pages/siteBulkEdit.test.tsx`, run on GitHub CI only. The mock layer (`mocks/handlers.site360.ts`) now has `cells` for columns 78 and 33 and a `PATCH /tasks/:id` handler for wide-table tasks.

### Changed
- `SitesWideTable`: the first frozen column width is 80 instead of what it was, to contain the checkbox with the number. `useSaveSite360Cell` uses `saveSite360Cell`. The `siteWideView.test.tsx` test excludes the checkbox from "no fields in the row".
- `list()` in `sites.service.ts` was rebuilt on the shared functions without change in intended semantics.

### Open
- Rebuilding `list()` on the shared functions needs the GET /sites tests to pass on CI (not run locally per instructions).
- The parent-child rule is not enforced on save on the server, only filtering in the UI.
- Bulk edit does not support clearing a value (empty value).
- Parameters `sub_region`, `phase`, `batch`, `delivery_model`, `contractor` and `milestone` do not exist in the page, so they were not passed (their fields were added in the query type only).
- Stage options are taken from the stage chain of the first site if the general site list is unavailable.

---

## 2026-11-22 (185): Saved views for Site Master lists and dashboard and searching list values from the server (contract 0.15.49, migration 0138)

### Added
- Saved views for the screens `site360-<menu>` (master, design_acq, sow, cw, te, hoto, dismantle and om) and `dashboard` with the same current rights model (private/shared, audience, version with `If-Match`, disabling instead of deletion). A view saves the filter tree (`filters.advanced`), quick parameters (search, region, scenario, overall status and site codes) and list layout (`layout`: list or wide).
- `GET /saved-views/filter-fields/{field}/values?screen_key=&q=&limit=`: the distinct values of an `enum` field the caller sees (the same region scope and hidden-field rule as in `GET /saved-views/filter-fields`), case-insensitive partial search in `q` (up to 100 characters), `limit` from 1 to 500 (default 50) and `truncated` when there are more values. 422 for an unknown field (`unknown_field`) or non-`enum` (`not_enum`).
- UI: the saved-views list appears in main Site Master, every submenu and the dashboard, and choosing a view applies the filter and layout to the link. The wide layout corresponds to `?layout=grid`.
- UI: when the field is truncated (`truncated: true` at 500 values) the value selector searches the server while typing (300 millisecond delay) and keeps selected values visible. Text `filters.searching` in Arabic and English.
- Migration `0138_saved_views_site360_dashboard` (its mirror `db/sql/137_saved_views_site360_dashboard.sql`): `sv_screen_module` links `site360-*` to the `sites` module and `dashboard` to the `dashboard` module, `sv_module_ok` requires for `dashboard` views both `dashboard` and `sites` permissions together, and `sv_hidden_filter_field` applies the custom-field `c:` rule to the new screens.
- Tests `apps/api/test/saved-views-site360-values.test.ts` (Supertest) and `apps/web/src/pages/savedViewsSite360.test.tsx` (vitest). Run in CI only.

### Changed
- A shared-view reader on `site360-*` does not see Master column conditions `m:<ord>` not in their index, and they are removed from the tree and mentioned in `stripped_columns` (as hidden `c:` and `f:` conditions are stripped).
- `GET /saved-views/filter-fields` now builds the index through an internal function shared with the values endpoint; no change in its response.
- The description of `SavedViewScreenKey` and `listFilterFields` in the contract mentions the two new screens and the values endpoint.

### Open
- No "default view" concept on the server: the default view is still a UI-only option.
- The advanced condition builder (AND/OR in `FilterBuilder.tsx`) does not search the server yet; server search is in the unified value selector only.
- Column order inside a `site360-*` view is not saved because lists do not currently support column reordering.
- No endpoint to rename fields or preview the number of matching sites before saving a view.

---

## 2026-11-22 (184): Wide table in Site Master and all its submenus (with cell editing)

### Added
- A "Wide table" button (`sites-layout-wide`, `aria-pressed`) in the sites page toolbar beside the map and board buttons, with the `layout=wide` parameter in the link preserved with the other parameters (filters and `sel`). Available in main Site Master and every submenu, and the default remains the current list.
- One row per site and consecutive Master columns from left to right in Master order (the table is `dir="ltr"` even in the Arabic UI). The first (#) and second (Site ID) columns are frozen. In main Site Master all Master columns from site information to the last phase (operations and maintenance) with a section-title row above them; and in a submenu only that menu's columns with their sections.
- Horizontal scrolling, a fixed header row (the two title rows), empty cells display "Not entered" in a faint colour without a dash, and "Load more" as it is. Opening the site page `/sites/:id` with an open icon inside the frozen Site ID cell (not by clicking the row).
- **Data editing (owner decision):** a cell the API marks `editable` shows a faint edit pencil on hover or focus; clicking or Enter opens an inline editor (date for date fields, otherwise text), save or Esc. Saving is by exactly the same grid path (`useSaveSite360Cell`: `PATCH /tasks/{task_id}` with the task version in If-Match), so the same rights, locks, gate rules and version-conflict message apply without a new UI or rights. One edit changes one site cell only: no fill down, no multi-paste and no range selection. Locked, inapplicable or calculated cells remain plain text with the reason in a tooltip.
- Data from `GET /site360/{menu}/rows` and column definition from `GET /site360/sections`. File `components/SitesWideTable.tsx`, test `pages/siteWideView.test.tsx` and keys `sites.wide*` in en and ar.

### Added (inline editors by type, contract 0.15.48)
- Every editable cell in `GET /site360/{menu}/rows` (`cells`) now carries `input_type` (`date`, `number`, `list`, `text` or `boolean`) from the template field definition itself (the three date fields are always date, `yes_no` is boolean, and a list without options drops to text), and for lists `options` (`value`, `label_en` and `label_ar`: the effective values of the choice list linked to the field in their order, or the field's own options). Addition only: no database migration, and the save path as it is (`PATCH /tasks/{task_id}` with If-Match).
- Wide table: a date picker for date, a numeric field for number (sent as a number), a dropdown list for list (displayed with the Arabic or English label and the value sent), a checkbox for boolean (sends true or false), and text for anything else. The draft starts from the stored value, not the displayed text.
- Validation errors (422, including an out-of-range date) and version conflict (412) appear beside the cell itself and the editor remains open with the draft for correction, instead of a general message at the top of the page.
- Filters: search, region, scenario, status and the advanced filter are visible and work in the wide view, and are sent to `GET /site360/{menu}/rows` with the same parameters the submenu reads (`region_id`, `scenario`, `overall_status` as `status`, `site_code` and `adv` as `filter`), so the view picks up the unified filter automatically after merging 183 without copying it. When typing text in search, the remaining pages are loaded so search includes all sites, not only the first 200.
- Tests: `apps/api/test/site360-rows-input-types.test.ts` (type and options from the server) and `siteWideView.test.tsx` (number, list, boolean, inline error and filters). Run on GitHub CI only.

### Open
- Number 183 for the unified filter pull request.
- In the wide view, stage, late-task, locks and gaps filters are not applied (they are general-list filters); nor are lane (`stream`) and work methods (`view`).

---

## 2026-11-22 (183): Unified filter, actual value lists, Master column fields and dashboard filter (contract 0.15.45, migration 0137)

### Added
- UI: one unified filter instead of scattered filter boxes: a "+ Filter" button opens one list with search and grouped fields, then value entry by field type (actual-value multi-select list, two dates or last/next N days, minimum and maximum, text, yes/no), applied filters are editable and deletable chips, and "Advanced (and / or)" opens the group builder on the same fields; on Site Master and its submenus, all registers, dashboard and My work; assigned to me, late, locks, gaps, stage and site-code list are fields in the "Work" group with the same old parameters.
- Value lists: `GET /saved-views/filter-fields` returns a field carrying codes or repeated text as type `enum` and its options are the distinct non-empty values the caller sees only (their region scope and row security apply, up to 500 values with `truncated`); a field hidden from the caller is not displayed and its values are not displayed. It includes sub-region, cluster, batch, stage, civil-works delivery model, current and next milestone, site type, scenario, tower owner, new or existing, rooftop or ground and tower type, the six scope flags (yes or not applicable), custom list-type fields, and in registers `record_type` and every `list` or `list_code` field from its value index. Every field carries `group` to group the single list.
- Two new screens for `screen_key`: `site360-<menu>` (master, design_acq, sow, cw, te, hoto, dismantle and om) and `dashboard`. The first displays `sites` fields then the menu's Master columns as `m:<ord>` fields with the same type the grid displays (date, number, yes/no, list, text), a column that is already a field in `sites` appears once, and a column filled by a hidden custom field or a register the caller does not see is deleted and rejected as an unknown field. The second displays the same `sites` fields.
- `filter` on `GET /site360/{menu}/rows`: translated on `site360-<menu>` (a superset of `sites` fields, so all previous trees work), and an `m:<ord>` condition reads the column value from the view `site360_master_values` with one derived table per column joined once.
- `filter` on dashboard endpoints `GET /dashboard`, `/dashboard/export`, `/dashboard/extras`, `/dashboard/site-map` and `/project-status`: narrows the site set only above the `dashboard.view` scope and current filters, and the result becomes not project-wide (`meta.project_wide` false). Without `sites.view` right the filter is rejected with 403 `module_forbidden`.
- Migration `0137_dashboard_site_filter` (its mirror `db/sql/136_dashboard_site_filter.sql`): `dash_core` reads the transaction-local setting `pmis.dash_sites` and keeps only these sites in its facts as lane and view filters do; no change in signatures or grants.
- Tests `apps/api/test/unified-filters.test.ts` (Supertest): distinct value lists limited to the caller's regions, a hidden field remains hidden, 422 for an unknown field, Master columns in `site360-<menu>` and filtering rows by a date column and a list column, dashboard filter, and 403 rejection cases.

### Changed
- Fields that were `text` and became `enum` (sub-region, cluster, batch and similar) lose the `contains` and `not_contains` operations; and a value not among an open field's options is not rejected (data changes) but matches nothing, while fixed sets (regions, scenarios, statuses, scope flags and fixed options of a register field) remain 422 `invalid_value`.
- `GET /site360/{menu}/rows` translates `filter` on `site360-<menu>` instead of `sites`, and `COLUMNS_SQL` moved to `site360/site360-columns-sql.ts` for the field index to share it.
- `GET /dashboard/site-map` now accepts query parameters (`filter`), and `GET /project-status/snapshots` without `filter` (a snapshot keeps its frozen values).

### Open
- No saved views for `site360-*` and `dashboard` (the filter is sent with each request only).
- Open values (a code or repeated-text field) return an empty result instead of 422 when the value is not among the options.
- Performance of `rows` with filters on Master columns (a derived table per column) is measured in CI before adopting a maximum number of columns in one tree.

---

## 2026-11-22 (181): Workflow Studio stage S4, pending-changes list, undo, impact numbers and retiring the classic editor

### Added
- An "N pending changes" button opens a side panel listing every change in the draft (light or structural) with what changed and from what, and before each change an "Undo" button returning the parent version's value through the same current write gates (name, status, phase, predecessors, closing task, SLA, weight, gate) and through `remove` for what the draft added, with reason, re-verification and If-Match. If undo through the API is impossible, the button appears disabled with the reason. The row disappears immediately and returns if the server rejects.
- The review and publish screen displays real numbers from `migration-preview`: affected sites, added tasks, moved tasks, dates that change; and if the server rejects the preview, a clear note appears with retry.
- Task form: "This task closes the phase" (`PUT .../closing`).
- Studio top bar: structural lock panel, site-sequence locks shortcut, discarding the draft, moving sites to the published version, and move log.
- File `wf/rtl.tsx` (codes and numbers remain left to right, arrows reverse) and tests `studioS4.test.tsx` and `studioUndo.test.ts`.

### Changed
- RTL review of Studio screens: logical properties only, reversed chevron, path separator drawn not text, lane arrows follow direction, number fields LTR, and automated checking of ar.json keys.
- Removing the "Classic editor" link and `workflow/classic` route, deleting the old three-column editor (`Editor`, `Detail`, `Columns`, `Workflow`) and `workflowEditor.test.tsx` tests, and deleting unused dialogs from `Forms` and `Dialogs`.

### Open
- The tabular view and bulk edit in the classic editor were not moved to Studio.
- Undoing deletion of a phase or gate, and changing a gate's two ends, is not possible through the current API (a new contract needs the tech-lead).
- The add screen (`StudioAdd`) needs to pass the Master impact confirmation phrase through `ltr()` when merging S3.

---

## 2026-11-22 (180): Linking Site Master columns to the Workflow Studio UI (S3)

### Added
- In the task form, the "Site Master columns" card became a real table of the task's columns: column letter, name (Arabic or English), type, dropdown list with its name, submenus as chips, and status. Row actions: rename, change type (`type-preview` is called first and the number of values that will not convert is displayed, then confirmation), change dropdown list, change submenus (`PATCH /site360/columns/{ord}/sections`), disable and reactivate, and delete only when the server allows (an added column that never carried a value). A protected column allows renaming and menus only, and the other actions are disabled with the reason stated.
- The "Add new" menu now has "Site Master column" enabled, and the add screen has a "New Site Master column" tab: place (after which column, scope and group), names in Arabic and English, type, dropdown list, source (task entry or site custom field), submenus, and a preview of the letter the column will take (after GE and after added columns). The "Add column" button in the task card opens the tab with the task preselected.
- Every write follows Studio rules: reason dialog, re-authentication (step-up), `If-Match` with the column version, 409/412 messages inside the dialog with re-reading the list, and optimistic updating (disable, enable, rename, menus) with rollback on failure. Site Master columns do not enter the draft: they are written immediately.
- Hooks `apps/web/src/api/site360Columns.ts`, MSW handlers `mocks/handlers.siteColumns.ts`, EN/AR keys under `studio.columns`, and Vitest tests for the table, adding, preview, protection, disabling, deletion and 412 conflict. No contract change.

### Open
- Deletion depends on `delete_mode` from `GET /site360/columns/{ord}` (a request per added unprotected column); if the owner sees adding `delete_mode` to the columns list, that is a contract change requested from the tech-lead.
- View permission is still linked to `can_edit` for the version; the server is who actually decides field permission.
- Undo for each change and impact review in review remain in S4.

## 2026-11-22 (179): Dismantling in "Registers and entries" only, "Sites Master" with six submenus, renaming three registers, and removing the "Grid/Vertical" button

### Decisions
- Owner answer 2026-11-22: main Site Master displays the general list as it was (phase timeline, workflow locks, missing data, and stage, assigned-to-me, late, locks and missing filters), and the six submenus with their columns.
- Owner answer 2026-11-22: register names in their page titles too through migration 0135 (its mirror `db/sql/134`): Grid Power, Quality Control and RF & Design, and a name the admin previously edited is not changed.
- Owner request dated 2026-11-22: "Dismantling leaves SITE 360 entirely and remains under Registers and entries only; no title named SITE 360 and the main entry is Sites Master with its submenus; Grid Power becomes Grid Power, Quality becomes Quality Control and RF Design becomes RF & Design; and the Excel-like grid view is removed from screens".

### Changed
- **Submenus:** "Sites Master" has six submenus without dismantling: Design and acquisition, Scope of work SOW, Civil works CW, Installations TE, Handover HOTO, Operations and maintenance O&M. The redirect from `/sites?section=dismantle` to `/registers/dismantle` remained.
- **Saved sidebar layout:** `resolveLayout` moves the `dismantle` key from any title (or subtitle) carrying `sites` to the last `registers` title (otherwise a `procurement` title, otherwise "Other"), and does not touch other keys. So the server-saved "SITE 360" title becomes alone (`sites` alone), no title row is drawn, and one row "Sites Master" remains.
- **Labels (en/ar, keys `nav.*`):** Grid Power (Grid Power electricity), Quality Control (quality control), RF & Design (frequencies and design). Register page titles come from the register definition on the server (`name_en`/`name_ar`), so they were not changed here.
- **Removing the grid from screens:** the sites page opens the normal list by default in "Sites Master" and its submenus, and the page title carries the submenu name ("Site Master: CW"). The "Grid/Vertical" buttons were removed from the page header and the `ViewModeToggle` buttons from the register page (the component and its unused translation keys were deleted). `?layout=grid` in sites and `?view=grid` in a register remain working only when explicitly stated in the link (without a button), so `Site360Grid`, the source board, `RegisterGrid` and their tests were not deleted.
- **Sites Master submenus with their columns:** each submenu displays its own columns (from `GET /site360/sections`) and their values (from `GET /site360/{menu}/rows`) in the page's calm list style: without scope and group rows, Excel grid or in-cell editing, with Site ID and Site Name frozen, column name as title (and group in the tooltip), dates in application format, row selection and action bar, "Load more" button, column and density management, and clicking a row opens the site page. The general list remains for `?stream=` and `?view=` routes.
- **Indicators board:** its three tabs became "PMO", "CW" and "TE" (they were "PMO and management", "CW follow-up" and "TE follow-up") in English and Arabic.
- Tests: no toggle button, default list, six submenus without dismantling, a saved layout with dismantling under the sites title, and the three names in English and Arabic.

### Open
- Nothing.

## 2026-11-22 (178): A gate the site has moved past is opened, and microwave alignment (D8) is not applicable for a site without microwave, for all sites (migration 0134, contract 0.15.44)

### Decisions
- Two owner decisions (2026-11-22) after a read-only diagnosis on the server: the Master counts 282 On-Air sites (D10 approved with a date) and the system 273 (MS6 approved); 51 sites where D10 is approved and MS6 is locked. On 58 sites D6 (TE installation) is approved with a date through the normal approval step, and TE Completion (MS5) is locked with `gate_closed:G5` because the "Access - TE" and "PTW - TE" permits were not recorded in the permits register, although the site moved past the gate. And D8 (microwave alignment) is open without a date in 48 of them, and it concerns microwave sites only.
  1. **A gate the site has moved past is open** (the same 0127 rule, for all sites not only historical-load sites): a site admin override of type `gate_moved_past_open` ("Admin override" badge, audited, reversible through `POST /overrides/{id}/revert` by the system admin with reason and step-up, and not reapplied after reversal). Permits remain unrecorded (no record is invented). The engine opens held tasks and calculates milestones by the normal path. **Stop work remains a barrier** as in 0128.
  2. **D8 is not applicable for a site without microwave** when D6 is approved and the MW antenna in it is empty: a task admin override of type `no_microwave_na` with reason `no microwave on site (D6 MW antenna empty)`, reversible as N/A in 0126. D8 with a date, RSL value or human step (submit, approve, reject, reopen, reassign) is not touched, nor a site with an MW antenna, nor anything before D6 approval.

### Added
- Migration `0134_gate_moved_past_no_microwave` (its mirror `db/sql/133_gate_moved_past_no_microwave.sql`):
  - "Gate moved past": the gate now holds a site task (`gate_closed:<gate>`) and `gate_eval` says it is blocked by its conditions only (no Change Control suspension and no stop work), and a task held by the gate or a task after it is approved with an actual date (evidence 0127 `hgd_evidence`). It is written in the 0127 column `site_gate_state.historical_open_override` read by `gate_eval`, with an override line, a workflow step on the next phase milestone, and audit line `site_gate_moved_past_open`.
  - "No microwave": `v:mw_antenna` values in the template are ["Done", "Pending", "N/A"] (0051, Master column CN), and a Master file may carry a date or text. **Empty** = the key does not exist, or null, or an empty array, or the number 0, or false, or empty text or one of: n/a, na, no, none, not applicable, 0 and - (in any letter case). Any other value (Done, Pending, Yes, a date, a type, a non-zero number) means an antenna exists, so D8 is not touched. And D8 is made N/A only if it "would open" (all its predecessors finished: the order D7 then D8 then D9 remains), in locked or open status, without any date or `measured_rsl` / `mw_rsl_dbm` value. A new mark `task_instances.no_microwave_na` (+ time) guarded by `nmw_guard_task`, and audit line `task_no_microwave_na`.
  - **Continuous**: `calc_refresh_site` (latest definition 0122) calls `gmp_apply_site` at the end of each round; any change counts as progress, so the next round opens held tasks (`calc_release_gated`) and calculates MS5 then MS6. Failure is written in the system log and does not stop calculation or the approval that triggered it. The hook steps aside while historical rules work on the site (the `hist_quiet` mark, or the new `hist_load` mark written by `swl_open_for_load` in a historical Master load transaction, or an unclosed direct-approval historical batch), so 0126 / 0127 / 0129 decide as they were.
  - **One-time backfill** (`gmp_backfill`, migration session only): every active non-cancelled site with a task behind a closed gate or D8 open: rule 1, then 2, then `calc_refresh_site` until nothing changes (12 rounds maximum), notifications muted per site (`hist_quiet` as in 0129), and one audit line `gate_moved_past_no_microwave_backfill` with counts only (and no line if no site was in scope).
- Contract 0.15.44: override types `gate_moved_past_open` and `no_microwave_na` in `Override.kind`, and `Override.acted_by` absent for them (a system rule, not a person). The UI displays "Workspace (automatic rule)" / "Workspace (automatic rule)" in place of the executor name, and the two field labels `na_reason` and `d6_mw_antenna`.

### Changed
- Reversal: `hgd_restore_gate` (0128) accepts both types (audit line `site_gate_moved_past_restore` for the new one), and `nmw_restore_task` returns D8 locked then opens it if its predecessors finished and no gate holds it (line `task_no_microwave_na_restore`). `ao_current_matches` and `admin_override_revert` (0129) know both types. A milestone calculated after the override is not withdrawn (Q81, as in 0126 / 0127).
- `hgd_settle_site` (0129) does not reopen a gate the system admin reversed under either type.
- `admin_overrides.acted_by` now accepts NULL for the two rule types only (CHECK), and `reverted_by` may remain NULL on automatic closure for them only (CHECK).
- `calc_refresh_site`: `search_path` now ends with `pg_temp`.

### Security
- All new functions (`gmp_*` and `nmw_*`) are internal: SECURITY DEFINER, `search_path = pg_catalog, public, pg_temp`, owner `pmis_definer`, and EXECUTE revoked from PUBLIC and from `pmis_app`; the guard `nmw_guard_task` works with the writer's permission like `hns_guard_task`. Marks (`nmw_task`, `nmw_restore` and `hist_load`) are rows in `hgd_marks` written through `hgd_mark` alone and read inside CASE on `current_user = 'pmis_definer'`; a session setting (GUC) alone never suffices. No new table; mark columns are revoked from `pmis_app` in the migration, and `app_grants.sql` documents "no new right".
- In-force stop work remains a barrier; D8 with a human step is not touched; `values.prefilled_date` is never read.
- D8 is not made not applicable while a gate holds it (`lock_reason` of type `gate_closed:*` or `wf_gate_hold` returns a gate, including stop work or suspension); it waits until the gate opens by its normal path.
- New security cases: `tests/db-security/cases/E3_gate_moved_past_no_microwave.sql` (12 cases). API tests: `apps/api/test/gate-moved-past.test.ts` with a dedicated database (`TEST_DATABASE_URL_GMP`).

### Open
- D8 made N/A does not return automatically if D6 is later edited and an MW antenna added to it: the system admin reverses it. Does the owner want it to return automatically?
- On a historical-load site the hook steps aside while an unclosed direct-approval historical batch concerns the site; a batch remaining open for long delays the rule on its sites until it closes.
- The value "N/A" in the MW antenna counts as "no microwave"; for owner confirmation.

---

## 2026-11-22 (177): API for managing Site Master columns from Workflow Studio (S2, contract 0.15.43, migration 0133)

### Added
- New routes under `/site360/columns` (owner request 2026-11-22, plan `docs/plans/2026-11-22-workflow-studio.md`, stage S2):
  - `GET /site360/columns` displays all columns in display order with band, group, type, dropdown list, source, submenus, protection and status, with bands and groups for choosing the new column's place, and `GET /site360/columns/{ord}` adds the number of sites carrying a value (`value_count`) and deletion mode (`delete_mode`).
  - `POST /site360/columns` adds a column after any column, inside a band and group, with a type, dropdown list and source that is a task entry (`template_task_fields`) or a site custom field. The new column takes the next order after 187 and its letter (GF, then GG ...), and is exported in the Master file after the 187 columns under its letter.
  - `PATCH /site360/columns/{ord}` renames in English and Arabic and changes type, list, band, group and place; `POST .../type-preview` previews values that will not convert; `POST .../deactivate` and `.../reactivate` for disabling and enabling; and `DELETE` deletes only an added column that never carried a value (otherwise 409 `column_in_use`).
  - The original 187 columns keep their letters, order, band, group and place; and a protected column (key, identity, scope, calculated, milestones, baselines, register-fed and status) accepts only renaming and its submenus (409 `system_field`).
- Migration `0133_site360_column_admin` (its mirror `db/sql/132_site360_column_admin.sql`): new columns in `master_columns` (`display_order`, `name_ar`, `value_type`, `list_catalogue`, `source_field_id`, `is_added`, `is_protected` and `version`), expanding the view `site360_master_values` to read the custom field, gates `site360_column_*` (SECURITY DEFINER), and replacing `site360_set_sections` to accept any order and raise `version`.
- `GET /site360/sections`, `GET /site360/{menu}/rows` and sources order columns by display order and include added columns with their values. Deleting or disabling a column leaves its place empty in the Master file so other columns' letters remain correct.
- `ord` up to 1000 in `Site360Column` and route `PATCH /site360/columns/{ord}/sections`.
- Tests: 32 Supertest tests in `test/site360-columns.test.ts` (dedicated database `TEST_DATABASE_URL_SCOLS`) including permissions, prevention cases, adding, preview, conversion, disabling, deletion and Master file, and 17 tests without a database in `test/site360-columns-unit.test.ts`.

### Security
- Owner decision 2026-11-22 "one permission": changing a column's menus (`PATCH /site360/columns/{ord}/sections`) became with the same permission as other column operations, i.e. system admin or a delegate with `fields` edit for all regions (it was `admin.settings`), and `can_move` follows it.
- Every write: system admin or a delegate with `fields` permission (edit) for all regions (the gate verifies it in the database), with reason, re-authentication (step-up), `If-Match` with the column version (428 and 412), and one audit row with the value before and after (`site360.column_created`, `_updated`, `_deactivated`, `_reactivated` and `_deleted`).
- Permission is checked before re-authentication: a normal user gets 403, not 401, and a one-region delegate gets 403.
- No stored value is rewritten on type or list change; non-convertible values are counted and need explicit confirmation (409 `conversion_unconfirmed`).
- New functions: SECURITY DEFINER and fixed `search_path`, owner `pmis_definer`, and EXECUTE revoked from PUBLIC; and `pmis_app` does not write in `master_columns` or `template_task_fields` directly (as in `app_grants.sql`).

### Open
- Studio screens ("Site Master columns" table in the task and the "Site Master column" add type) in stage S3; this stage is API only.
- Additional prevention cases for these gates in `tests/db-security/cases` have not been written yet (the security team checks them).

## 2026-11-22 (176): Workflow Studio stage S1, UI only

### Added
- Settings ← Workflow ← Editor now opens "Workflow Studio" by default: a tree (phases ← tasks, a gate after each phase, and an amber dot on what changed in the draft), one form in the middle (task, gate or phase), and a top bar (path, badges "Published: version N" and "Draft version N+1", search by code or name, "Add new" menu, pending-changes count, impact preview, review and publish).
- The add screen with three tabs (new task, new phase, new gate) and chain preview from `tasks/insert-preview`; and the "Review and publish" screen displays changes tagged light/structural, impact through `migration-preview`, open-site options, reason, typed confirmation `v<N>` and extra-verification warning.
- The old editor (three columns) remains through the "Classic editor" link (`workflow/classic`) until S4. No contract or server change: all reads and writes through the existing UI (reason, extra verification, If-Match, typed confirmation, structure freeze, 409 handling).
- Tests were added (tree, selection, add menu, adding a task with chain preview, gate conditions, publish screen) and the old editor test updated for the new route.

### Open
- The "Apply SLA change to open tasks" option is disabled with a note, because the publish request does not carry it yet (needs a contract change, requested by the tech-lead).
- Site Master columns and entries in Studio have status "Available in S3" (placeholder).
- Site impact preview calls `migration-preview` on the draft; if the server rejects it for a draft, a note is displayed that impact appears after publishing. Optimistic updates with rollback have not been implemented yet; writes are updated by refetching after success as in the old editor.

---

## 2026-11-22 (175): The "this file is not the Master" rejection names the missing columns and unknown headers (migration 0132)

### Changed
- A new Master (2026-11-22) was rejected with "only 167 of the 187 Master column headers were found" without any list, so it was not known which headers were renamed. Master import originally accepts known renamed headers (`master_header_aliases`, 0070), but only after knowing them.
- Migration `0132_master_import_header_report` (its mirror `db/sql/131_master_import_header_report.sql`) redefines `mi_stage_open` (latest definition in 0083) with the same body and the same checks and rights, with: the rejection message mentions the Master columns not found (letter and title, up to 30) and the file's unknown headers (up to 30), and carries the two lists `missing` and `extra`; and a header matching in its compound form ("Group / Name") is no longer counted "unknown".
- Header text is not stored in any new table: the message goes to whoever uploaded the file and to the system-log line already written on rejection.

### Open
- Adding aliases (`master_header_aliases`) is done today by SQL or migration only; a Settings screen for it will be built if we need it.

## 2026-11-22 (174): Master file upload limits are configurable and remain after update

### Changed
- Uploading a new Master file for comparison was rejected with "The file is larger than 5 MB". The general template-upload limit 5 MB (`PMIS_IMPORT_MAX_BYTES`) is configurable from the server file, but the installer rewrote `/etc/gsdn-pmis/pmis.env` at every update, so the edit was lost; and the file budget after decompression (40 MB) was fixed in code, and the original Master alone reaches about 37 MB after decompression.
- `PMIS_IMPORT_MAX_UNCOMPRESSED_BYTES` (default 41943040 = 40 MB) became configurable; the "zip bomb" guard remains as it is (500 parts maximum, compression ratio 200 maximum, and verifying each part's real size).
- The installer keeps `PMIS_IMPORT_MAX_BYTES`, `PMIS_IMPORT_MAX_ROWS` and `PMIS_IMPORT_MAX_UNCOMPRESSED_BYTES` in `pmis.env` across updates. An invalid value (not a positive number) returns to the default. Defaults unchanged; the nginx limit remains 25 MB.

## 2026-11-22 (173): The SITE 360 sidebar displays only the eight menus (navigation F15)

### Changed
- The second group was removed from the sidebar (the four phases, O&M and the dismantling entry), and the eight menus were kept: Master, Design & Acquisition, SOW, CW, TE, HOTO, Dismantle and O&M (owner request 2026-11-22).
- The dismantling register (/registers/dismantle) moved to the Registers and entries group so it remains reachable.
- Old links /sites?stream= and /sites?view= work when typed, and only leave the menu.
- Tests: updating sidebar.test.tsx, navLayout.test.tsx and e2e/streams.spec.ts, and a new test verifying only the eight menus appear.
- Renaming the main menu to "Sites Master" (Site Master): one item displaying all sites, and under it seven submenus (Design & Acquisition, SOW, CW, TE, HOTO, Dismantle and O&M) (owner request 2026-11-22). Translation keys, backend and contract did not change. The link /sites?section=master remains working.
- Fixing the browser test streams.spec.ts: menu rows are fetched from GET /site360/{menu}/rows.


## 2026-11-20 (172): Language and light/dark mode buttons in the top bar are saved on the server (contract 0.15.42)

### Changed
- `PATCH /me/preferences` was in the contract and UI mock data (mocks) only, and was not built in the API; so the language and mode buttons in the top bar changed the screen and were saved in the browser alone, and returned to the old value when logging in from another device or browser. The route is now built: `locale` and/or `theme` only, without `If-Match` (the last click is adopted), and returns `Me`.
- It uses the same profile gate (`idm_update_own_profile`), so it is audited once with the value before and after (`profile_updated`), and the same value again writes nothing. No new migration.
- Contract 0.15.42: route description, and correcting `x-db-path`.

## 2026-11-20 (171): The site's stored current and next milestones (Master FX / FY) follow its phases (migration 0131)

### Changed
- `sites.current_milestone` and `sites.next_milestone` were not written after site creation (fill check 2026-11-20: zero of 469 active sites), so columns FX and FY in the SITE 360 grid remained empty, as did the phase filter in SITE 360, the saved-views filter catalogue and the site locks list. The site page calculated them instantly, so the defect did not appear there.
- Migration `0131_site_milestone_columns` (its mirror `db/sql/130_site_milestone_columns.sql`):
  - `site_milestone_derive(p_site)`: the same rule the site page uses on the site's whole workflow (a phase is complete if the milestone task is approved, or with no milestone task if all its counted tasks are approved; not applicable if the milestone task is N/A or skipped without approval, or with no counted tasks; current = the last complete in sequence, and next = the first incomplete and not inapplicable phase).
  - `site_milestones_refresh(p_site)`: writes the two columns only on change.
  - `site_status_refresh` (0122) calls it first, so it works at the end of every `calc_refresh_site` (every task-status change) and for cancelled sites too; its body and return value unchanged.
  - Two statement triggers after insert and delete on `task_instances` update the rows' sites (site creation, workflow migration, import).
  - A one-time backfill for all sites, and one audit row with counts only.

### Security
- All new functions are internal: SECURITY DEFINER, `search_path` ending with `pg_temp`, owner `pmis_definer`, and EXECUTE revoked from PUBLIC and from `pmis_app`. No new table and no change in `app_grants.sql`.
- New security cases: `tests/db-security/cases/E2_site_milestones.sql`.

## 2026-11-20 (170): Fixing CI on main after merging 169 (`effect` vulnerability and two tests tied to today's date)

### Security
- The vulnerability database published on 2026-11-20 a High alert on `effect` 3.21.0 (GHSA-7589-6fvf-x4pw), a dependency of `prisma` → `@prisma/config`. `"effect": "^3.22.1"` was added to `overrides` in `apps/api/package.json` (a minor upgrade within version 3, pinned at 3.22.5); `prisma generate` and type checking work.

### Changed
- Two tests depended on the run date, not the code:
  - `f2-ball-in-court.test.ts` (idle mark): each task is now opened N **working** days before by the task's actual SLA calendar; on a holiday (Friday) "N calendar days" did not equal N working days.
  - `calc-owner-answers.test.ts` (temporary holiday reminder): moving a holiday outside the 14-day window now goes to the first empty date after 20 days or more; the fixed +20 move landed on an existing holiday (24 December) and broke the uniqueness constraint.
- No change in system behaviour.

## 2026-11-19 (169): Switchable UI designs ("identities") and the Identity and themes screen (migration 0130, contract 0.15.41)

### Decisions
- **Owner decision 2026-11-19:** the system's current appearance remains **the default and without any change** (`current`). Three optional switchable designs are added: `sham` (company identity: navy sidebar #0F2557, orange mark #F26A21 and blue accent colour #1D4AB8), `executive` (white sidebar and light page), and `field` (high contrast and one-step larger font for site teams).
  - **Choice per user** from "My profile" (appearance/design), or "Follow the organisation default".
  - **The admin can lock:** the system admin (or a delegate with `settings` edit for all regions) sets the default design and prevents personal choice; then everyone sees the default, and personal choices are saved and return if choice is allowed again.
  - Light/dark (`users.theme`) remains an independent choice as it is; in dark, a design changes only the sidebar with dark-safe values (sham and field) or nothing (executive).
  - **Status colours are locked:** complete/in progress/late/locked/not applicable/planned (`--done`, `--late`, `--state-*`…) no design ever changes them.

### Added
- Migration `0130_ui_brand` (its mirror `db/sql/129_ui_brand.sql` byte-for-byte identical):
  - The column `users.ui_brand` (null = follow the default) with a CHECK constraint on the four values; no write right for `pmis_app` on it (users guard 0009), and it is written only through `idm_update_own_profile`.
  - The setting `ui.identity` = `{"default_brand":"current","allow_user_choice":true}` (ON CONFLICT DO NOTHING) protected by `settings_guarded_keys()` triggers (insert/update with old and new key/delete) as in 0081 and 0090.
  - `ui_identity_state()` (read gate for every registered user: `default_brand`, `allow_user_choice`, `brands`, `can_edit`, who changed and when, and `version`), `admin_set_ui_identity(p_default, p_allow, p_reason, p_version)` (system admin or `settings` delegate, edit for all regions, reason 3+ characters, version check → `precondition_failed`, same values → `invalid_transition`, audit row `ui_identity_update` before/after), and `ui_effective_brand(text)` (effective design = user choice if allowed and existing, otherwise the default).
- Contract 0.15.41: `GET` and `PUT /settings/identity` (reason, step-up, `If-Match`), and schemas `UiBrand`, `UiIdentity` and `UiIdentityInput`; `User` and `MyProfile` carry `ui_brand` (stored) and `brand` (effective), and `MyProfile.identity`; `MyProfilePatch.ui_brand`. `schema.d.ts` regenerated.
- UI: `[data-brand=…]` blocks in `apps/web/src/styles/tokens.css` (the sole source, and `design/tokens.css` copied via `sync:tokens`) change only second-layer tokens, with new sidebar links (`--sideInk`, `--sideMute`, `--sideSel`, `--sideActive`, `--sideMark`… and `--accentHover`) whose default values are the tokens the sidebar used, so the current appearance does not change. `data-brand` on `<html>` from `user.brand` in `Shell`; the Settings page "Identity and themes" (cards for the four designs with preview, default, "Allow users to choose their design", locked status-colours note, saving with reason and step-up); and an "Appearance/design" element in "My profile" (disabled with a note when locked). EN and AR texts.
- Tests: `apps/api/test/ui-identity.test.ts`, `apps/web/src/pages/identity.test.tsx`, and `contrast.test.ts` covers every design × light/dark (WCAG AA 4.5:1 for text and 3:1 for marks) and verifies no design touches status tokens, and cases `tests/db-security/cases/E1_ui_brand.sql`.

### Changed
- `idm_update_own_profile`: redefined on the same 0058 body adding only the `ui_brand` key (null or one of the four; audited before/after in `profile_updated`), and `search_path` now ends with `pg_temp`; the owner remains `pmis_identity_owner`. `PATCH /me/profile` accepts `ui_brand`, and `editable_fields` includes `ui_brand`. Choosing a personal design during lock → 403 `field_read_only` with `errors[0].code = brand_choice_locked` (in the API and database); null is always allowed.
- `GET /me` and the user session carry `ui_brand` and `brand`.

### Security
- New SECURITY DEFINER functions with owner `pmis_definer`, `search_path = pg_catalog, public, pg_temp` and closed to PUBLIC; `pmis_app` has only three gates: `ui_identity_state`, `admin_set_ui_identity` and `ui_effective_brand` (the last without session context because session loading precedes it; it reveals only the organisation default). `ui_brands` and `ui_identity_cfg` are internal (granted to `pmis_identity_owner` for the profile gate). No new table, so no edit in `db/sql/app_grants.sql`.
- Step-up is mandatory in the API layer for `PUT /settings/identity` as in structural freezing.

### Open
- `PATCH /me/preferences`, called by the light/dark and language button in the top bar (`Shell.tsx`), **does not exist in the API** (exists in mocks only); so theme and language from the top bar are saved locally only and do not reach the server except from "My profile". Not changed here (out of scope).
- "Company's final identity" is still open in owner-answers-2026-11-04.md; the `sham` values here are what the owner approved in the prototype, and are edited in `tokens.css` only.
- The phone menu drawer remains with card background in all designs (not coloured with the sidebar colour).

## 2026-11-19 (168): Site RFI that the site has moved past is directly approved with its prefilled date, and no notification per task in the historical-load path (migration 0129, contract 0.15.40)

### Decisions
- **Owner decision 2026-11-19 "Option 2":** after the 0127 catch-up (opening 317 G3 gates, inferring 123 dates for MS1, and approved milestones from 399 to 957), the current phase of the 345 historical sites became: MS1 21, MS2 7, MS3 1, and **MS4 316** "the prefilled date awaits L2 approval"; these Site RFI tasks are open, not submitted, so they do not even appear in approvals, although TE work after them is approved with dates.
  - Only on directly approved historical Master load sites (0126 scope `hns_site_in_scope`): the manual milestone (Site RFI MS4, and any milestone in `calc.milestone_manual`) open, in entry, or locked and ready, **is directly approved with its prefilled date** when the site has moved past it: a task after it (a transitive successor in the 0127 "after" graph `hgd_after_defs`, with gate links) approved with an actual date.
  - If it has no prefilled date (all its predecessors approved or N/A with no date among them), it takes the 0127 rule date (earliest later approved task) and is marked "inferred".
  - An audited reversible admin override. A live site is not touched, nor a Site RFI a person submitted (under review or approval) or rejected or pending, nor a date a person wrote themselves (an actual date other than the prefilled one), nor a milestone held by a closed gate or stop work, nor approved twice, nor reapplied after its reversal.
- **Notifications (6273 unread for the owner):** direct historical approval and catch-up operations opened later tasks one by one, and every opening sent "A task is ready to start" or "No holder for a task level" to all system admins. They are now muted inside this path alone; the normal path as it is, and no existing notification is deleted.

### Added
- Migration `0129_historical_manual_ms` (its mirror `db/sql/128_historical_manual_ms.sql` byte-for-byte identical):
  - The columns `task_instances.historical_manual_ms`, `historical_manual_ms_at` and `historical_manual_ms_inferred`, and their guard `hmm_guard_task`: written only when the current user is `pmis_definer` **and** an `hmm_task` mark for this task is in `hgd_marks` (no session setting); and any other path changing the milestone date or taking it out of "approved" clears the mark and closes the override (audit row `task_historical_manual_ms_cleared`). An independent flag, not `historical_direct_approved` (0092), because that means "approved from a historical batch row" and carries the batch, and here the rule approves.
  - A fifth step in the stabilisation loop `hgd_settle_site` (latest definition 0128): with N/A, gate and inferred-date marks until stabilisation, so Site RFI is approved, then G5 opens on TE work evidence and TE Completion is calculated. For each milestone: an `admin_overrides` row of the new type `historical_manual_ms_approved` (before {state, actual_date, prefilled_date}, after {state approved, actual_date, date_source prefilled|inferred, note, evidence_task, evidence_date}), an `admin_override` step, and audit row `task_historical_manual_ms_approved` with the evidence.
  - A one-time catch-up `hmm_catch_up` (as the system admin who loaded each site) and a summary row `historical_manual_ms_catch_up`; and it works after every historical load through the existing hooks, and the `historical_gates_dates_apply` row now carries `manual_ms_approved`, `manual_ms_approved_by_code` and `manual_ms_inferred` with phase distribution before and after and `waiting_after`.
  - Reversal through `POST /overrides/{id}/revert` (`ao_current_matches`, `admin_override_revert`, and `hmm_restore_task`): the milestone returns open with its prefilled date (no date if inferred), row `task_historical_manual_ms_restore`, and the rule does not approve it again. What opened after it remains open (Q81).
- Test `historical-manual-ms.test.ts` (dedicated database `_hmm`) and cases `tests/db-security/cases/D11_historical_manual_ms.sql`.

### Changed
- `wf_notify`: the muting mark `pmis.hda_quiet` (0092) became a row in `hgd_marks` written by `imp_submit_stream_rows`, and a `hist_quiet` mark = site ID was added during direct approval of a historical batch row and during historical-rules stabilisation for the site (`hns_apply_sites`, `hgd_settle_site`); any notification for a task in that site is skipped then only.
- Redefined (bodies as they are except marked 0129): `hgd_settle_site`, `hgd_apply_sites`, `hns_apply_sites`, `ao_current_matches`, `admin_override_revert`, `imp_submit_stream_rows`, `wf_notify`.
- The `historical-gates-dates` and `historical-register-tasks` tests: Site RFI that the site moved past became directly approved (G5 and TE Completion follow in the same run, and the current milestone is MS4).
- Contract 0.15.40: override type `historical_manual_ms_approved` in `Override.kind` (description only), and `schema.d.ts` regenerated.

### Security
- `db/sql/app_grants.sql`: `REVOKE ALL ON hgd_marks FROM pmis_app` — the blanket grant `GRANT ... ON ALL TABLES` gave the application role rights on the marks table (0128); row security with no policy rejected rows, and now the right itself is rejected.
- No new function granted to `pmis_app`, and no new table right; new functions are SECURITY DEFINER with owner `pmis_definer`, `search_path = pg_catalog, public, pg_temp` and closed to PUBLIC.

### Open
- The `pmis.hda_quiet_record` mark (0093, register-record notifications in historical load) is still a session setting restricted by the batch condition; and task feeding from registers (0123/0124) does not carry `hist_quiet`. Not changed here (the minimum).
- Site RFI approved with an inferred date and later having a real calculated date (a reapply dated a predecessor) is not automatically retrieved as in 0127; the system admin reverses it through the reversal gate if needed.
- Existing notifications are not deleted; a read-only query for their count by type is in the server report, for the owner to mark them read.

## 2026-11-19 (167): Security fixes for historical-load rules (migration 0128)

### Security
- **Stop work is not bypassed:** a gate opened by historical load (0127, override `historical_gate_open`) remains closed if one of its permits has an in-force stop-work order; `gate_eval` keeps it blocked and `hgd_settle_site` skips it.
- **Transaction marks in a dedicated table:** the 0126 and 0127 rule marks (`hns_task`, `hns_restore`, `hgd_task`, `hgd_restore`, `hgd_gate`) were session settings the application role could set before calling any definer function; they became rows in `hgd_marks` (transaction number, type, key) written only through `hgd_mark`/`hgd_unmark` (definer, closed to PUBLIC), and guards read them through `hgd_marked`.

### Changed
- Redefined: `gate_eval`, `hns_guard_task`, `hns_mark_site`, `hns_restore_task`, `hns_apply_sites`, `hgd_guard_task`, `hgd_guard_gate`, `hgd_restore_milestone`, `hgd_restore_gate`, `hgd_settle_site`, `hgd_apply_sites` (bodies as they are except marks and the stop-work rule). No new right for `pmis_app`.

### Open
- No dedicated test yet for the stop-work case with a historically opened gate.

## 2026-11-19 (166): A gate the site has moved past is open, and a milestone without a date takes the date of the earliest later approved task — in historical load (migration 0127, contract 0.15.39)

### Decisions
- **Owner decisions 2026-11-19:** after the 0126 catch-up (4740 N/A tasks on 345 sites, and approved milestones from 0 to 399), the current phase of in-scope sites remained: MS1 144, MS2 3, MS3 198; and 396 sites await `gate_closed:G3` (gate G3 awaits Access - CW and PTW - CW permits approved and in force on the gate date, and historical load has no permits) although TE work in them is approved with later dates, MS4 is open on 407 sites ("Task MS3 is not approved yet"), and `milestones_without_date: {MS1: 123}`.
  1. **Gates:** any phase gate (G3 and after, any gate) in a site touched by a directly approved historical load counts as **open** when the site has moved past it: a task held by the gate or a task after it approved with an actual date. An audited reversible admin override. A live site is not touched.
  2. **Milestone without a date:** a milestone all of whose predecessors are approved or N/A and none carries a date (ms_evaluate not ready and without reasons), and the site has moved past it (a task after it approved with an actual date), is approved with the date of the **earliest** later task approved with an actual date, marked "inferred date — historical load" as a reversible admin override. Never applied to a milestone with a real calculated date, and applied to any calculated milestone (MS1, MS2…) in historical-load sites only.
  3. **Until stabilisation:** for each site, limited rounds (12 maximum) with the 0126 rule, because opening a gate or approving a milestone may open later milestones; then `calc_refresh_site`, followed by overall status and current phase.
- **Definition of "after" (from the workflow model):** the predecessor network does not cross all phases (B8 awaits B7, not MS2, and no task awaits MS2); phases connect through gates. Therefore "after" follows both: predecessor edges, and for each active gate F ← T an edge from phase F's milestone task to every task in phase T held by the gate (outside `calc.gate_lock_exempt_tasks`). Gate F ← T is moved past when a task it holds or a task after it is approved with a date (for G3: a CW task from phase MS3, or MS3 itself, or TE work such as D1..D6); and milestone M is moved past when a task after it is approved with a date. The evidence (the task and its date, the earliest) is saved in the override row and audit row.
- **Site RFI (MS4) remains on its rule** (prefill then L2 approval), as 0126 decided; it is not approved and its date is not inferred here.

### Added
- Migration `0127_historical_gates_dates` (its mirror `db/sql/126_historical_gates_dates.sql` byte-for-byte identical):
  - The columns `site_gate_state.historical_open_override` (reference to `admin_overrides`) and `historical_open_at`, and their guard `hgd_guard_gate`: written only when the current user is `pmis_definer` **and** the transaction mark `pmis.hgd_gate` = `<site>:<gate>` for this row together (GUC alone does not suffice). `gate_eval` reads the column: a gate with an active override is open whatever its conditions, with the date its other conditions give (at least the previous milestone date), then Change Control suspension remains in force. `pmis_app` already reads `site_gate_state`, so no new right.
  - The columns `task_instances.historical_inferred_date` and `historical_inferred_at` (constraint: no mark except in approved status), and their guard `hgd_guard_task` following the `hns_guard_task` pattern: the mark is written only by `hgd_settle_site` (user `pmis_definer` and transaction mark `pmis.hgd_task`), and is automatically removed when the milestone leaves approved or its date changes by any path (the override closes and audit row `task_historical_inferred_date_cleared`).
  - `hgd_settle_site` (per site until stabilisation): N/A marks from 0126 (`hns_mark_site`), then inferred milestones that now have a real date are returned to their rule, then moved-past gates: an `admin_overrides` row of type `historical_gate_open` (entity site), an `admin_override` step on the next phase milestone task, audit row `site_historical_gate_open` (the evidence); then milestones without a date: approved with the earliest later task date, `admin_override`, an `admin_overrides` row of type `historical_inferred_date` (entity task), an `admin_override` step with note "inferred date — historical load", audit row `task_historical_inferred_date`; then opening successors and recalculating the site.
  - `hgd_apply_sites`: one summary audit row per run `historical_gates_dates_apply` (or `historical_gates_dates_catch_up` for the migration): current-phase distribution before and after, opened gates by gate, inferred milestones by milestone, N/A tasks on the way, approved milestones before and after, remaining milestones without a date, and `waiting_after`: for each current phase what it awaits and its count.
  - **One-time catch-up** in the migration (`hgd_catch_up`) on every in-scope site, in the name of the system admin who loaded it (`hns_site_loader`).
  - **In every later directly approved historical load:** `hns_apply_sites` (at the end of `mi_apply_run`, and after the last background submission through `hns_after_job`) now calls `hgd_apply_sites` on the same sites after the 0126 rule; failure is written in the system log and does not cancel the load.
- Tests: `apps/api/test/historical-gates-dates.test.ts` (dedicated database `_hgd`), and security case `tests/db-security/cases/D10_historical_gates_dates.sql`.

### Changed
- `gate_eval` (from 0096): a gate with the `historical_open_override` override is open.
- `hns_apply_sites` (from 0126): outside catch-up it calls `hgd_apply_sites` at the end (0126 catch-up does not change).
- `ao_current_matches` and `admin_override_revert` (from 0126): the two new types are reversed from the existing gate `POST /overrides/{override_id}/revert` (system admin, not delegate, reason, identity confirmation): the gate returns to its conditions (opened tasks are not locked again, Q81), step `override_revert`, audit row `site_historical_gate_restore`; and the milestone returns open without a date, the mark is removed, `admin_override` remains only if another active override remains, step `override_revert`, audit row `task_historical_inferred_date_restore`. A milestone calculated after them is not withdrawn. What was reversed is never reapplied by the rule.
- Contract 0.15.39: override types `historical_gate_open` and `historical_inferred_date` in the `Override.kind` description (additive, no new route or field); `apps/web/src/api/schema.d.ts` regenerated.

### Security
- No new right for `pmis_app`: new functions are SECURITY DEFINER (except the two guards, working with their writer's permission), `search_path = pg_catalog, public, pg_temp`, owner `pmis_definer`, PUBLIC cancelled, and no execution for `pmis_app`. Mark columns are forbidden to `pmis_app` (column right also cancelled), and the two guards require user `pmis_definer` **and** the transaction mark together (security review note on 0126). `admin_overrides` has no right for it. The gates remain `mi_apply_run` and `admin_override_revert`.

### Open
- **Server steps:** `git pull` then `update.sh`; catch-up runs inside the migration. Verification with the read-only query attached in the work report.
- **Site RFI (MS4):** after G3 opens, MS3 is calculated and MS4 is prefilled with the date of its last conditions, but it awaits L2 approval (its rule), so those sites' current phase moves to MS4 ("the pre-filled date waits for its L2 approval" in `waiting_after`), and G5 remains "pending" until it is approved. Needs an owner decision: approving MS4 from the L2 holder (or a batch), or a historical-load rule.
- An inferred milestone remains with its date until reversed or it has a real date (then the rule automatically returns it in the next run and it is calculated by its rule).
- The workflow step for an N/A mark placed by the 0126 rule during 0127 catch-up carries the note "migration 0126" (fixed text in `hns_mark_site`); the audit row carries the 0127 reason and `catch_up`.

## 2026-11-18 (165): A task without a date in the historical file is "not applicable — historical load: no source" when the site has moved past it (migration 0126, contract 0.15.38)

### Decisions
- **Owner decision 2026-11-18 "Option 1":** after reapplying ea121d90, dated CW (1386) and TE (3032) tasks were approved, but A2 (TSSR Approved) and A4 (LLD Approved Date) have no date in the owner's file (two empty columns), A3 is open on 247 sites and A5 on 232, so MS1 remained the first open milestone in every site and the current phase appeared as "Design and acquisition" for all sites. The decision: in historical load, a task with no date in the file becomes **not applicable (N/A) with reason "historical load: no source"** only when the site has clearly moved past it; no date is ever invented, and a site that has not progressed keeps its task open. An audited admin override. It applies to any task (A1, A2, A4, B1…), not A2/A4 alone.
- **Definition of "moved past it" (from the workflow model):** the predecessor network (task_predecessors) is connected across phases (B1 ← MS1, B13 ← MS3, D1 ← MS4, D7 ← MS5 …, and every milestone awaits its phase tasks), so a "later" task is a **transitive successor** in this network, with no need for phase order. Task T on site S becomes N/A when: (1) S was touched by a directly approved historical load (one of its tasks carries a direct-approval batch from historical Master import); (2) T is not a milestone task, and its status is locked, open or in entry and not N/A; (3) S has a task U that is a transitive successor of T approved with an actual date (the evidence is saved in the audit); (4) the system admin has not previously reversed it from this status. A task in review or approval, rejected or pending, or with a record in review is never touched, and a live site (without historical load) is not touched.
- **Milestones are not marked N/A:** they are calculated by their rule (E3) when their predecessors become approved or N/A, with the latest date of their counted approved predecessors. If all their predecessors are N/A without a date, the milestone remains open without a date and is counted (`milestones_without_date`); no date is invented. Site RFI (MS4) remains on its rule (prefill then L2 approval).

### Added
- Migration `0126_historical_no_source_na` (its mirror `db/sql/125_historical_no_source_na.sql` byte-for-byte identical):
  - The columns `task_instances.historical_no_source` and `historical_no_source_at` (constraint: no mark except in na status), and their guard `hns_guard_task`: the mark is written only by `hns_mark_site` with its transaction mark, and is automatically removed when the task leaves N/A by any path (audit row `task_historical_no_source_cleared`).
  - `hns_mark_site` / `hns_apply_sites`: the task becomes na with `na_reason` "historical load: no source" and `admin_override` ("admin override" badge and `override_flagged_count` counter; an N/A task is already outside project-status calculation and SLA numbers), an `admin_overrides` row of type `historical_no_source_na`, an `admin_override` step, and an audit row per task `task_historical_no_source_na` (reason code `historical_no_source`, evidence task and its date), then opening successors and recalculating the site (`calc_refresh_site`). One summary audit row: `historical_no_source_apply` per run, and `historical_no_source_catch_up` for the migration (current-phase distribution before and after, approved milestones before and after, milestones without a date).
  - **One-time catch-up** in the migration (`hns_catch_up`) on every in-scope site, in the name of the system admin who loaded it (the marker of the site's latest historical batch), so no reapply is needed.
  - **In every later directly approved historical load:** at the end of `mi_apply_run` after submitting all batches and feeding A3; and if a batch was submitted in the background, after the file's last submission ends (trigger `hns_after_job` on `import_batch_jobs`), so the rule does not precede a dated row still being submitted.
  - **Reapply remains consistent:** before the migration, a marked task that now has a date in the new file is restored (`hns_restore_dated`), so its row is submitted and directly approved.
- Tests: `apps/api/test/historical-no-source.test.ts` (dedicated database `_hns`), and security case `tests/db-security/cases/D9_historical_no_source_na.sql`.

### Changed
- `ao_current_matches` and `admin_override_revert` (from 0088): a `historical_no_source_na` override is reversed from the existing gate `POST /overrides/{override_id}/revert` (system admin, not delegate, reason, identity confirmation): the task returns locked and opens immediately if its predecessors are approved or N/A and no gate holds it, the mark is removed, `admin_override` remains only if another active override remains, step `override_revert` and audit row `task_historical_no_source_restore`. A restored task is never marked again.
- `mi_apply_run` (from 0125): restoration before the migration and the rule at the end when `approve_directly`. The response shape did not change.
- Contract 0.15.38: override type `historical_no_source_na` in `Override.kind` and its reversal (additive, no new route); `apps/web/src/api/schema.d.ts` regenerated.

### Security
- No new right for `pmis_app`: new functions are SECURITY DEFINER, `search_path = pg_catalog, public, pg_temp`, owner `pmis_definer`, PUBLIC cancelled, and no execution for `pmis_app` (the guard works with its writer's permission like `hda_guard_task`). The two mark columns are forbidden to `pmis_app` (column right also cancelled), and `admin_overrides` has no right for it. The gates remain `mi_apply_run` and `admin_override_revert`. Guards 0092/0093/0122–0125 did not change.

### Open
- **Server steps:** `git pull` then `update.sh`; catch-up runs inside the migration, so there is no need to reapply the file. Verification with the read-only query attached in the work report.
- **Milestone without a date:** a site where all Site Release predecessors are N/A (A2/A4 without source, A3 without a date, A5 not applicable) keeps MS1 open without a date, and its current phase remains "Design and acquisition". Needs an owner decision: a real date (A3 from the Acquisition sheet or an admin date edit), or a milestone-date rule in this case. The count is in audit row `historical_no_source_catch_up` (`milestones_without_date`).
- Register-fed tasks (such as A3) marked "no source" are not automatically restored by the new file: the system admin reverses them from the override, then they are approved by reapply or normal entry.

## 2026-11-18 (164): Fixing historical reapply: "unchanged" rows for open tasks, the matrix entry holder does not stop direct approval, and off-list list values are saved as written (migration 0125)

### Decisions
- **Owner report 2026-11-18 (run f0274405):** after reapply with direct approval, CW and TE batches remained "validated" with "unchanged" rows (2357 and 3281) and errors, register rows were rejected with `not_entry_holder` (Acquisition 468, RF & Design 235) and `not_in_list` (cabinet_foundation 96, rt_or_gf 6, existing_or_new 6), and MS1 remained locked for the 469 sites.
- **Cause 1 (code reading):** "unchanged" is decided in `imp_stage_task_row` by comparing the row with the task itself (`task_instances`: planned_date, actual_start, actual_date and values), not with a previous batch or template. A row is "unchanged" when it equals what the task carries, or when the task is approved/not applicable/skipped/stopped/rejected (warning task_approved / task_not_open), or when the task does not exist on the site (task_not_on_site). The first case includes an **unapproved** task on which a previous load or entry saved the same values and nothing has submitted it yet, so it remains open even if the file carries its actual date.
- **Cause 2:** the matrix entry-holder (L1) check runs on every historical-load row like any normal upload (at staging and at submission), and the system admin passes only when the cell has no holder (B10). On the server the matrix has holders, so the admin's rows were rejected.
- **Owner decision "nothing stops the phases":** in historical load with direct approval (system admin, not delegate, identity confirmation, reason, exemption open), direct approval is an admin override: the entry holder does not stop it, a dated row for an unapproved task is submitted even if its values equal the stored ones, and an off-list list value is saved as written (like a list accepting an "other value", the existing `allow_other` rule) with a warning. No double approval and no reopening; and every other check remains (regions and permissions, another holder's claim, locks, dates, documents, register rules).
- **`site_not_in_scope` (6) remains as it is:** a Site ID in a register sheet is not a site in Workspace (the system admin sees all regions).

### Added
- Migration `0125_historical_reapply_fix` (its mirror `db/sql/124_historical_reapply_fix.sql` byte-for-byte identical):
  - The table `hrf_stage_marks` (a directly approved historical-load staging mark for the `mi_apply_run` transaction alone, deleted when staging ends; row security enforced, no right for `pmis_app`).
  - `hrf_staging` and `hrf_override_ok` (override check: during staging by the mark, and during submission by the current batch row: an unsubmitted create/update row from a batch marked for direct approval that the logged-in system admin can still directly approve `hda_batch_ok`, and it is this task's or this record's row).
  - `hrf_note_batches`: warnings `historical_entry_override` and `not_in_list_kept` on register rows, and one audit row per batch `import_batch.historical_entry_override` (admin override, load reason) with the number of rows entered by override, resubmitted, and off-list values saved.
- Tests: `apps/api/test/historical-reapply-fix.test.ts` (dedicated database `_hrfix`): the normal path rejects (`not_entry_holder` and `not_in_list`), then reapply with direct approval cancels its open batches and loads RF & Design, Acquisition, Permission Log, PR-PO and A2/A4 rows with the non-holder admin override, and A2, A4, A3, B1, B2 and B3 are approved, A5 is not applicable, MS1 completes, the off-list value is saved with a warning, and a third reapply has no effect; and a dated row for an open or in-entry task carrying its same values: "unchanged" without direct approval, and directly approved with it, and approved and not applicable remain; and the application role reaches neither the functions nor the table. Cases `tests/db-security/cases/D8_historical_reapply_fix.sql`.

### Changed
- `imp_stage_task_row` (from 0085): in directly approved load, a dated row for an open/in-entry/locked task carrying its values is submitted (warning `historical_resend`), and the entry holder does not stop it (warning `historical_entry_override`).
- `imp_stage_register_row` (from 0037), `wf_require_actor` (0015), `reg_require_actor` (0019), `reg_save_record` (0103), `reg_new_version` (0037), and triggers `reg_scope_entry_guard` and `reg_permit_submit_guard` (0054): the entry-holder check accepts the `hrf_override_ok` override in this path alone.
- `reg_list_value` (0057) and trigger `p5_record_rules` (0057): an off-list value is accepted as written (up to 200 characters) in a register row from this path alone.
- `mi_apply_run` (from 0124): the staging mark around staging when `approve_directly`, then `hrf_note_batches` after marking batches. The response shape did not change; no contract change.

### Security
- No new right for `pmis_app` and no new API gate: new functions are SECURITY DEFINER, `search_path = pg_catalog, public, pg_temp`, owner `pmis_definer`, PUBLIC cancelled, and no execution for `pmis_app`. The staging mark is written only by `mi_apply_run` after its checks (system admin, identity confirmation, exemption open, reason, direct approval), and is tied to the transaction ID. The submission path verifies the batch in the database (`hda_batch_ok`), so forging `app.batch_row` grants no more than the system admin themselves has through the official gate. Redefined functions now have a search path ending with `pg_temp`.

### Open
- **Server steps:** deploy the migration, then upload the same file again (a new previewed run for the same SHA-256; run f0274405 is "applied" and is not applied again), then apply with `historical_load` {`approve_directly`, `registers`, `reapply`}: `hrp_discard_open` first cancels f0274405's open (validated) batches, then the file is staged with the new rules. No catch-up inside the migration: f0274405 rows were staged as errors and must be staged from the file.
- **No DESIGN_ACQ batch appeared in f0274405:** A2/A4 rows are built from the RF & Design sheet (0122) only when TSSR Approved / LLD Approved Date is a date; and the batch's complete absence means the sheet gave no date for any site (a non-matching column header in `register_notes` or template TPL-SITE-DA). Checked with the read query in the delivery report before reapply.
- A row without an actual date is not submitted (nothing to approve); and a not-applicable or approved task remains "unchanged".
- Saved off-list values need a decision: adding them to the list or an alias in Settings, or correcting the record.

## 2026-11-18 (163): Site Release in historical load: A3 from the Acquisition sheet (Master column T), and A5 not applicable on a site that is not HUB or Terminal (migration 0124, contract 0.15.37)

### Decisions
- **Owner request 2026-11-18:** all 469 sites are standing at milestone MS1 (Site Release) awaiting A2, A3, A4 and A5. Reapply (0122) feeds A2 and A4 (and A5 for HUB/Terminal sites) from the RF & Design sheet, and after it two blockers remain (0123 investigation): A3 and A5. The two solutions proposed in 162 "Open" were built.
- **A3 from Master column T "Acquisition Date":** column T is a formula in all Master sheet rows reading the Acquisition sheet: "Acquisition Completed Date" for the sole selected candidate (Selected = Yes), which in turn is the "Contract Sign-off Date" when the row is selected and is the site's sole selected one ("Feeds Master"). So the written source is the Acquisition sheet itself, not the calculated value: in historical load with direct approval and register sheets, Acquisition batch rows as staged (even if the register rejected the row for missing Selection Date, Q468) close the tasks whose source is the Acquisition register (`register_task_sources`: A3 ← `contract_signoff_date` where `selected = Yes`): for each site exactly one row must match the conditions (no row or more than one row: left and counted), so its date becomes an actual date and the task is directly approved as a load admin override (the flag with the Acquisition batch, load reason, audit row). Stored calculated values of column T in previous runs are not adopted as a source (a formula, not a written value).
- **A5 not applicable when the site type is not HUB or Terminal, for all sites (not historical only):** the rule is in the existing rules table (Settings ← Scenario rules, `scenario_task_rules`, 0052), not in code: a new flag expression `hub_terminal` (true for HUB or Terminal type, false for any other type, and no decision when the site has no type, so the task remains as it is), and rule A5 / all scenarios / flag `hub_terminal`. The admin edits or deletes it there like every rule. The scenario rule remains first (Expansion keeps A5 not applicable). Site type is not a scope flag (AA:AF): so it does not count as a scope conflict.
- **What is not done:** no double approval and no reopening: an approved, not-applicable or skipped task is left; one with a submission awaiting level two remains in its path; rejected and stopped are left; and a future date closes nothing (0123 rules). And approved or under-review A5 on a Core site is not touched (counted "kept").

### Added
- Migration `0124_historical_ms1` (its mirror `db/sql/123_historical_ms1.sql` byte-for-byte identical):
  - `hms_feed_task` (approving one task with an Acquisition sheet row date) and `hms_feed_acquisition` (feeding a whole Acquisition batch, one audit row `import_batch.historical_acquisition_tasks` with counts).
  - `hms_apply_type_rules` (applying site-type rules to one site's tasks in the `wf_apply_applicability_run` manner step by step: "not applicable" with reason `applicability: ...` and audit row `task_applicability_na` per task, or return of applicability `task_applicability_restore`, then recalculating the site) and trigger `z_hms_site_type` on `sites.site_type` (whoever changes the type: RF & Design feeding, Change Control, admin edit...). A new site takes the rule from its first applicability application (`site_create_apply`).
  - `hms_catch_up` and a one-time catch-up inside the migration: (a) A3 from every non-cancelled directly approved historical-load Acquisition batch in the name of the system admin who loaded it; (b) the A5 rule on all sites with recalculating milestones and overall status by the existing path (`calc_refresh_site`); then one audit row `historical_ms1_catch_up` with counts (including A5 tasks that remained because the site has no type). Running it a second time changes nothing.
  - Seeding rule A5 `hub_terminal` for every workflow version containing A5, raising the rules-list version number (screen ETag).
- Contract 0.15.37: `ScenarioRule.flag_expr` accepts `hub_terminal`; and regenerating `apps/web/src/api/schema.d.ts`. The Master apply response shape did not change.
- Tests: `apps/api/test/historical-ms1.test.ts` (dedicated database `_hms1` in `global-setup.ts`): the rule in Settings, catch-up makes A5 not applicable for a Core site, keeps it for a HUB site and a site without type and does not touch approved A5, MS1 completes and status is "in progress", and running it a second time has no effect; changing type (HUB ← MFN ← Terminal ← no type) applies the rule immediately and returns it; an Expansion HUB site: scenario rule first and no conflict; Settings accepts the expression and rejects others; a historical reapply directly approves A3 with the selected candidate date with the register rejecting the row, and A5 not applicable for a Core site and loaded for a HUB site, MS1 completes for both, a site with two selected candidates has nothing approved, and reapply and catch-up after it have no effect; catch-up closes A3 from a previous batch and does not read a cancelled batch; and the application role reaches neither the internal functions nor the flag. And database security test `tests/db-security/cases/D7_historical_ms1.sql`.

### Changed
- `mi_apply_run` (from 0122): after submitting batches, with direct approval and register sheets, every Acquisition batch in the set is passed to `hms_feed_acquisition`.
- `hda_guard_task` (from 0123): a third path for the flag (see "Security").
- `site_flag`, `scope_scenario_conflicts` and `admin_save_scenario_rules` (from 0052): the `hub_terminal` expression; and excluding it from scope conflicts. And the `FLAGS` list in `scenario.service.ts`.

### Security
- No new right for `pmis_app` and no new API gate: new functions are SECURITY DEFINER, `search_path = pg_catalog, public, pg_temp`, owner `pmis_definer`, PUBLIC cancelled, and no execution for `pmis_app`. The gate remains `mi_apply_run` / `mi_apply_step` and `PUT /settings/scenario-rules` (system admin or delegate, reason, identity confirmation, If-Match).
- The task flag remains written only inside owner code: the new path requires `current_user = pmis_definer`, the two marks `pmis.hms_task` for this task and `pmis.hms_row` for a row from the Acquisition batch written on the task and from the same site, the task is a task whose source is the Acquisition register, the batch is a register batch from historical Master import marked for direct approval and not cancelled, the task's previous status is locked, open or entry, then either the batch is still directly approvable by the logged-in system admin (`hda_batch_ok`) or catch-up is running in a migration session (`pmis.hms_catchup` and `app_ctx_legacy`).
- `sites.site_type` remains with the same column right for `pmis_app` (like other site columns); changing it runs the trigger that applies the rule and is audited per task.

### Open
- **Server steps:** deploy the migration (runs catch-up: A5 not applicable on Core/MFN/FN sites immediately), then the reapply not yet run (0122): upload the file, then apply with `historical_load.reapply`, `approve_directly` and `registers`. After it MS1 completes for every site with TSSR Approved and LLD Approved Date in RF & Design, one selected candidate with Contract Sign-off Date in Acquisition, and (for HUB/Terminal) MW LOS Survey Date and Link Budget Date.
- **What still blocks MS1:** sites without type (counted in the catch-up row `tasks_site_type_unknown`) remain awaiting A5; and sites with more than one selected candidate or without a sign-off date (`several_rows` / `no_date` in each batch row).
- **What blocks MS2 (PRE-CW) after MS1 (code reading, no execution):** MS2 needs B1–B7 all (gate G2 without conditions): B1/B2 from PR-PO rows (scope CW, Tower Erection or Site Adaption and PR and PO/WO dates) and B3 from an approved "Access - CW" permit in Permission Log, fed in load (0123) if rows are accepted; B4 from written column AO; while **B5** (no actual date in the Master, AP/AQ values only), **B6** (no column) and **B7** (AT/AU calculated from CW DN) are not loaded. Needs an owner decision: B7 ← AU in historical load, and B5/B6 without source: left open, "not applicable", or approved with a date by admin override. Then gate G3 before MS3 requires Access - CW and PTW - CW permits.
- Scenario rules are stored per workflow version, and a new version created by the editor does not copy them (a note existing before this migration): the seed here is for every version containing A5 now.
- A site-type value other than HUB/Terminal whatever it is (not Core/MFN/FN alone) makes A5 not applicable; and if the owner wants to limit it to the list, the expression is edited.

## 2026-11-18 (162): Directly approved historical-load registers close the tasks they feed, and a one-time catch-up with loaded data (migration 0123)

### Decisions
- **Owner report 2026-11-18:** after migration 0122 (reapplying the historical Master with direct approval), all sites remained in the "Design and acquisition" phase even though the Master file places them in CW, TE, On-Air or HOTO. The cause (result 1 in 0122): migration 0093 directly approves register-sheet rows without linking them to the tasks they feed (Q43), so A3, B1, B2, C3, B3, D1, C1, C2, C4, D17 and Z1 remained open, and Site Release (needs A3) and what follows it do not complete.
- **Applying the owner's two decisions 2026-11-12 "direct approval" and "everything from the one file":** when a register from a register sheet in historical load is directly approved, the same feeding that normal final approval performs runs: every task whose source the record matches (`register_task_sources`: data conditions and source date) takes the record date as an actual date and is directly approved as a historical-load admin override (flag `historical_direct_approved` with the register batch, audit row `task_historical_direct_approval` marked as an admin override with the load reason), its successors open as in normal approval, and milestones, SLA, gates and overall status follow it (0122). The record is linked to the first task it closed as normal submission links it.
- **One row with two dates for two sources closes both tasks** (a PR-PO row with PR Date and PO / WO Date closes B1 and B2): in normal work they come from two approvals of two versions of the same logical record. **C3** follows its rule (Q150, as `hlc_c3_sync`): an Optical Fiber request alone does not close it; it is approved with the latest Optical Fiber approval date when all scope requests are approved. **MOB-1/MOB-2/MOB-5** remain on their own feeding (`fleet_sync`, 0076).
- **No double approval and no reopening:** an approved, not-applicable or skipped task is left; a task with a submission awaiting level two (or another record linked to it under review) remains in its path; rejected and stopped are left; and a record without the source date or with a future date closes nothing (`reg_complete_task` rule). Rejection of one task (a pending document rule, for example) is written in the system log and does not drop the register row.
- **One-time catch-up inside the migration:** every record still directly approved from historical load (the in-force version, for a site) passes through the same feeding in the name of the system admin who loaded it (migration session context, no UI request), with the same guards and audit, then one audit row `historical_register_tasks_catch_up` with counts (records, results per type, approved tasks per code, sites, approved milestones before and after). A record whose loader is no longer an active system admin is counted and left. Safe whether the file was reapplied on the server or not (without reapply nothing is caught up, and a later reapply takes the live path), and running it a second time changes nothing.

### Added
- Migration `0123_historical_register_tasks` (its mirror `db/sql/122_historical_register_tasks.sql` byte-for-byte identical): internal functions `hrt_feed_task` (approving one task with the record date), `hrt_feed_record` (feeding one record, with C3 per Q150) and `hrt_catch_up` (catch-up, works only in a migration session), and running catch-up once.
- Tests: `apps/api/test/historical-register-tasks.test.ts` (dedicated database `_hrtk` in `global-setup.ts`): a historical load with PR-PO and Permission Log sheets directly approves B1, B2, B3 and D1 with record dates, milestones complete in order and current milestone and overall status move, previously approved B3 is not approved a second time, and reapply and catch-up after it have no effect; catch-up closes A3, B1, B2, B3, C1 and C4 for previously loaded records, leaves C2 in its path and D17 with a future date, and the second run has no effect; and the application role does not reach the internal functions. Cases `tests/db-security/cases/D6_historical_register_tasks.sql`.

### Changed
- `hda_approve_record` (from 0093): after the printed table (`reg_apply`) and before `reg_complete_task` it calls `hrt_feed_record`, then links the record to the first task it closed; the record audit row `register_record_historical_direct_approval` carries `tasks_fed` (every task and its result).
- `hda_guard_task` (from 0092): a second path for the flag (see "Security"). The rest of the guard as it is.

### Security
- No new right for `pmis_app`, no new API gate and no contract change: new functions are SECURITY DEFINER, `search_path = pg_catalog, public, pg_temp`, owner `pmis_definer`, PUBLIC cancelled, and no execution for `pmis_app`; reached only from `hda_approve_record` (internal since 0093) and from the migration.
- The task flag remains written only inside owner code: the new path requires `current_user = pmis_definer`, the two marks `pmis.hrt_task` for this task and `pmis.hrt_record` for a directly approved record from the same site and from a register batch from Master import marked for direct approval (the batch written on the task), the task's previous status locked, open or entry, then either the batch is still directly approvable for the logged-in system admin (`hda_batch_ok`) or catch-up is in a migration session (`pmis.hrt_catchup` and `app_ctx_legacy`). Guards 0092/0093 and transaction marks did not change.

### Open
- **What remains after this migration blocking the real current milestone (investigation, no execution; needs owner decision):**
  - **A3:** the selected candidate row in the Acquisition sheet is rejected by the register rule "the selected candidate needs Selection Date", and the Selection Date column does not exist in the owner's file or in the map (Q468); and an unselected row with Contract Sign-off Date is rejected (D35). So A3 is not fed from the file. Proposed: in historical load, A3 is read from Master column T "Acquisition Date" (task catalogue: A3 ← Master T) as 0122 read tasks A2, A4 and A5 from RF & Design; or the column is added to the file and map.
  - **C1/C2:** a Grid Power row is rejected because "Grid Power Request Date" and "Grid Power PR No." are mandatory and the first does not exist in the owner's file (Q468), and also rejected if the site scope does not include Grid Power (DQ07).
  - **C3/C4:** the PR-PO map does not read Optical Fiber Approval Date (C3 source), and the Optical Fiber map does not read In Service (C4 source).
  - **D17/Z1:** the Readiness & Handover sheet is not one of the eight load sheets.
  - **A5:** the catalogue says "not applicable for Core/MFN/FN" but there is no scenario rule for it (Q241), so Site Release for a non-HUB/Terminal site awaits A5 without a date. Proposed: an applicability rule by site type from Settings.
  - **A1** is not a predecessor of Site Release, so it does not block it; it remains open as a data gap (`site_data_gaps`), and no date is invented for it.
  - **PRE-CW (MS2):** B6 (Layout submission) has no column in the Master, and B7 (AU "CW DN Approved Date") and B5 (no actual date, AP/AQ values only) are not entered; and the milestone needs them all. Likewise D15 (EF from As-Built) for TE PAC, and D3/D4 (CG/CH). Proposed: reading derived columns in historical load (B7 ← AU, D3 ← CG, D4 ← CH, D15 ← EF), and a decision for tasks with no source at all (B6, B5): left open or "not applicable" by admin override.
  - **Gates G3 and G5:** require Access and PTW permits for the phase approved and in force on the gate date (or N/A) from Permission Log.
  - **Site RFI (MS4):** a milestone entered and approved manually (Q38): it opens and is prefilled and load does not approve it. Proposed: a decision to directly approve it in historical load with its prefilled date.
- Normal notifications for opening later tasks are sent as in normal approval (not muted in catch-up).

## 2026-11-17 (161): Reapplying the historical Master file with direct approval, and the site's overall status follows its milestones (migration 0122, contract 0.15.36)

### Decisions
- **Owner decision 2026-11-17 "Reapply the file with direct approval":** the real Master was historically loaded on 11-10 and 11-11, before migrations 0092 (direct approval) and 0093 (register sheets from the same file), so four Master batches remained open (CW and TE lanes only) and no milestone completed, and `mi_apply_run` rejected applying a previously applied file. The system admin alone (not the delegate) can now reapply the same file with `approve_directly`, under the same historical-load conditions: exemption window open, identity confirmation (step-up), reason, and audit.
- **What is cancelled before reapply (our recommended choice):** every open Master batch (`validated`, `in_review`, `in_approval` or `partially_approved`, source `master_import`) from any previous historical load, whatever its file, and from the same file. The reason: the 11-10 batches for another file (sha 8ab85b57ca) remained `validated` and could be submitted later with older values; cancelling them prevents entering the same thing twice.
- **Nothing is approved twice and no approved task is reopened:** a row equal to an approved task becomes "unchanged", a row differing from it is rejected in its row ("the task is no longer open for entry"), and a task awaiting level two from a previous submission is suspended (`open_submission`) and remains in its normal path. A second identical reapply (another upload of the same file) changes nothing; and an applied run is not applied again.
- **The reason only CW and TE lanes existed in the 11-10/11-11 load (investigation):** the Master sheet contains no written task column for first-phase tasks (A1–A5); the Site Release date (column V) is a formula on the RF & Design sheets (TSSR Approved, LLD Approved Date, and for HUB/Terminal sites: MW LOS Survey Date and Link Budget Date) and Acquisition. And closing tasks B15 and D18 have columns (FE and FJ) but are loaded only if the file has a date for them; and D17 columns are calculated. And register sheets were not loaded before 0093.
- **The site's overall status is calculated from its milestones** by the dashboard rule: "cancelled" remains as cancellation paths set it; otherwise "completed" when the last milestone completes, "suspended" if the latest approved stop (Change Control) is newer than the latest approved resume, "in progress" when any milestone completes or any task is approved, otherwise "not started". And the board takes the same rule (a site with an approved task is "in progress" there too).
- Status is a derived value returned from data: each movement is not audited row by row; and the first backfill for all sites in the migration writes one audit row with counts.

### Added
- Migration `0122_historical_reapply` (its mirror `db/sql/121_historical_reapply.sql` byte-for-byte identical): the column `mi_apply_jobs.reapply` (only with `approve_directly`); internal function `hrp_discard_open` (cancelling open batches with an audit row per batch `import_batch.discarded_for_reapply` marked as an admin override, and their unsubmitted rows become "rejected" with note "discarded: ..." and are not applied); functions `site_status_derive` and `site_status_refresh` and trigger `z_site_status_uncancel` (on withdrawing cancellation, status is re-derived because 0062 returns an old status); a first backfill of status for all non-cancelled sites.
- Redefining `mi_apply_run` (7 arguments) and `mi_apply_step`: the `reapply` option, lifting the "this file was applied before" rejection for reapply only, and rejection without it carries `already_applied` and `applied_run_id`; cancellation runs inside the same apply transaction (and in the background inside the `mi_apply_step` transaction), so either cancellation and load are saved together or nothing.
- **Design and acquisition lane gap:** with register sheets, A2 (TSSR Approved), A4 (LLD Approved Date) and A5 (the latest of MW LOS Survey Date and Link Budget Date, for HUB/Terminal sites only) dates are read from the same file's RF & Design rows, loaded in a Design & Acquisition batch and directly approved.
- `calc_refresh_site` (from 0018) calls `site_status_refresh` at its end; and `dash_build_facts` (from 0039) counts a site with an approved task as "in progress".
- Contract 0.15.36: `MasterImportApplyRequest.historical_load.reapply`, `MasterImportRun.applied_before`, `MasterImportOutcome.reapply` and `discarded[]`, `Problem.already_applied` and `applied_run_id`, and the `overall_status` description; and regenerating `apps/web/src/api/schema.d.ts`.
- UI (Master import run screen): a note "This file was applied before", and a "Reapply with direct approval" button for the system admin with the window open (with the same reason and identity confirmation), and the button is also displayed inside the apply dialog when the server rejects normal apply; direct approval is imposed and register sheets are enabled; in Arabic and English (RTL). MSW mocking follows the server.
- Tests: `apps/api/test/historical-reapply.test.ts` (dedicated database `_hrap`): rejection without system admin, identity confirmation, window, reason or direct approval, audited cancellation, loading all lanes, no double approval, second reapply without effect, background apply, and status transition not started ← in progress ← completed with stop, resume and cancellation, and site map, SITE 360, site list and board; `apps/web/src/pages/historicalReapply.test.tsx`; cases `tests/db-security/cases/D5_historical_reapply.sql`.

### Changed
- `GET /master-import/runs/{run_id}` returns `applied_before` (another run that applied the same file).
- `sites.overall_status` (site list, SITE 360, site map, filters, kanban) now follows milestones instead of remaining "not started".
- Two existing tests followed the new rule: `dashboard.test.ts` (reference date: site T2 has an approved task, so it became "in progress") and `register-feeds.test.ts` (withdrawing cancellation re-derives status: "not started" for a site without an approved task instead of the old saved status).

### Security
- No new right for `pmis_app`: the gates remain `mi_apply_run` and `mi_apply_step`; new functions are SECURITY DEFINER, `search_path = pg_catalog, public, pg_temp`, owner `pmis_definer`, PUBLIC cancelled, and no execution for `pmis_app`. `hrp_discard_open` re-verifies system admin, identity confirmation and open window, and rejects if a previous batch is being submitted in the background now (409 `upload_processing`).
- Guards 0092/0093 and transaction marks did not change; direct approval remains through `hda_mark_batches`, `hda_approve_task` and `hda_approve_record` only.

### Open
- **Register-fed tasks do not close in historical load** (A3 from Acquisition, B1, B2 and C3 from procurement, B3 and D1 from permits, C1 and C2 from Grid Power, C4 from Optical Fiber, D17 and Z1 from readiness): 0093 decided not to link a historical-load record to its task. Therefore Site Release (needs A3) and the milestones after it remain incomplete even after reapply, and status is "in progress", not "completed". Needs a decision and a later migration (linking historical-load records to their tasks and directly approving them).
- A1 (SAR) has no source in the file (the "Candidate Submitted Date (SAR)" column does not exist in the owner's file); and it is not a direct predecessor of Site Release.
- The "LOS Result = Pass" condition in formula V has no column in the RF & Design register, so it was not applied to A5.

## 2026-11-17 (160): P1 Master — source of every cell, opening the source record, and sources of empty columns (migration 0121, contract 0.15.35)

### Decisions
- Implementing item P1 "Master" from the 2026-11-17 read-only audit (report A, items A3, A7, F-A01, F-A02 and F-A06): every Master cell has a source displayed to the user, the source record opens from it, and no column remains empty silently.
- **The cell source is read from the same branch that calculates the value** in the view `site360_master_values` (four columns added to it: `src_kind`, `src_ref`, `src_id` and `src_field`), not from a second copy of column logic. The rows page does not read these columns (and the planner drops them), so no cost on thousand-site pages.
- **Sources are requested per site, not per page:** `GET /site360/sites/{site_id}/sources` returns every column's value and source for one site, and the grid requests it when opening a cell (and it is cached). This was chosen instead of `?include=sources` on rows because 200 rows × 187 columns is a large payload the user needs only for one cell.
- Source types: site field, task, main milestone (with gate-readiness columns), register, baseline, formula-calculated, custom field, untracked. And origin: approved record, not-yet-approved record, workflow, historical import (hda), manual entry (or admin override), formula.
- **34 columns that were always empty now have a source or an "untracked" mark** (R was fixed in 0119), each by its column formula in the Master file (structure only):
  - Baselines U, AV, BO, BY, CT, DO, EK, ER, EX and FL: the milestone date in the site's latest approved baseline version (site-page rule); a baseline column is the column immediately before the milestone column.
  - AR/AS: submission and approval dates of task B5 (STA / ST report; the SLA sheet ends B-5 at "Report Submitted (Master AR)"), and a template link prevails if the admin adds it.
  - CB: the oldest approved "Access - TE" permit (as AL). CE: the team of the first order whose scope is TE Installation, not cancelled or rejected.
  - CZ = CY − RSL of the approved TE part in As-Built. DG working days between window start and end ("Date Error" if the end precedes the start). DH for Cold Swap sites only: On-Air date + the maximum of SLA rule S-5. DI the number of approved Change Control requests of type "Cutover Rollback" (0 if none).
  - EN = G (cluster ID). EQ: "Missing Cluster ID", "No Source", "Valid" or "Multiple Sources" by the number of cluster sites that have EP.
  - EW: the latest of the actual HOTO package date and the key handover date from the approved readiness and handover register. FK: the obligations closure date from the same register.
  - FA = BV, FB = FA + `sla.dlp_days.cw` (90 by default); FF = EL, FG = FF + `dlp.months.te` months (12 by default).
  - FN/FS RFD date and FQ/FV work-end date from the two dismantling parts (cw / te), which is the same FO/FT record.
  - **FP and FU (planned date) and FR and FW (RN date) are untracked**: they have no source in the system (the register has no planned date, and RN is a reference, not a date; U4, Q99 and Q101). They appear in the grid as "untracked", and the admin can fill them with a site custom field carrying the export column.
- No column was moved between menus (boundary questions U1–U6 await the owner). There is no personal column among the 187 Master columns (owner and contact data remain outside the system per Q469).

### Added
- Migration `0121_master_sources` (its mirror `db/sql/120_master_sources.sql` byte-for-byte identical; number 0120 reserved for export work): the columns `master_columns.source_kind` and `source_note` (constraint on values); the view `site360_task_cells` (task cells, security_invoker); redefining `site360_master_values` from the 0119 definition with source columns and new branches; helper function `site360_date` (a date from text or NULL).
- Contract 0.15.35 (0.15.34 reserved for export work): route `GET /site360/sites/{site_id}/sources` and schemas `Site360CellSource`, `Site360SiteSources` and `Site360SourceKind`, and `source_kind` and `source_note` in `Site360Column`; and regenerating `apps/web/src/api/schema.d.ts`.
- UI: clicking a cell in the SITE 360 grid displays a "Cell source" panel (type, origin, record, task or baseline version, and rule) with a link opening the record drawer (`/registers/{key}?record=`) or the task drawer on the site page; the "Master" tab on the site page displays all columns with their values and sources; an "untracked" mark visible in Arabic and English (RTL).
- Tests: `apps/api/test/master-sources.test.ts` (each new column's value from synthetic records, source references, a region-limited user gets 404 without IDs, whoever does not see the register gets the type only, and untracked columns); `apps/web/src/pages/site360Sources.test.tsx` (Arabic and English); cases `tests/db-security/cases/D4_master_sources.sql`.

### Changed
- `GET /site360/{menu}/rows`: a site custom-field value is hidden from whoever the field is hidden from by the field rule; and columns in `menu` carry their source type.
- MSW mocking: source type for synthetic columns, and a handler for the new route; and the route was added to `REAL_API_AUTH_USERS` and to the `localSignIn` test list.

### Security
- No new SECURITY DEFINER function: the source is read with the caller's rights (security_invoker views and row security for each table), so no record ID from a region the caller does not see appears; and a site outside their regions answers 404.
- A hidden value (register module view B3 or a hidden custom field) is returned with `hidden: true` and source type only, without value, record ID or task; and the open link does not appear.
- `site360_date`: owner `pmis_definer`, fixed `search_path`, PUBLIC cancelled, and execution for `pmis_app` only. `master_columns` remains read-only for `pmis_app`.

### Open
- U4 / Q99 / Q101: the source of the planned date and RN date for dismantling. And assigning FQ/FV to the work-end date (not the start) needs owner confirmation.
- AR/AS are taken from task B5; if the owner wants to link them to the task template (linking screen), the link prevails automatically.
- EQ counts only cluster sites the caller sees (a cluster spanning two regions may give a different result for a region-limited user).
- FO/FT, FN/FS and FQ/FV values are read from the part's current version even if not yet approved (as FO/FT were); the origin appears as "not-yet-approved record".
- The grid distinguishes "untracked", while "hidden by permission" appears in the source panel only, and the cell remains "-".

## 2026-11-17 (159): Master export works on the server (P1 from the 2026-11-17 assessment; contract 0.15.34; no migration)

### Decisions
- **Export is built on what exists and does not duplicate column logic:** the 187 Master columns and their header rows from `master_columns`, values from `site360_master_values` (the same SITE 360 source), register sheets from Master import maps `register-maps` read in reverse, and rows from the same list services (`GET /sites`, `GET /registers/{key}/records` and `GET /sites/{id}/tasks`), so visibility, filters and field rules apply as on screen.
- **The background job uses the existing `document_export_jobs` table** (type `master_export`) like register export and zip file, so no new table or function. The file is written with the exceljs streaming writer (existing in dependencies) to a temporary file, then stored encrypted.
- **Cars and advances are not part of the Master:** not displayed in the list, and requesting them is 422 `not_in_master`.
- **`as_of`:** today only is accepted; an earlier date is 422 `as_of_unsupported` because Master values are a live undated read model.

### Added
- **The API (module `exports`):** `GET /exports/parts` (parts on which the user has `export` permission in at least one region, B3; system admin all; and `include_columns=true` gives column codes), `POST /exports/master` (202 with a Job; full, parts, or "current view"), `GET /exports/master` (the user's own exports only), `GET /exports/master/{id}/download`.
- **The file:** a Master sheet with the three header rows as in `GSDN_Site_Master.xlsx` (matched the reference file cell by cell) and data from row 5, then site custom fields with an export column, then Project Status, then the chosen register sheets, and a final sheet `Export Info` (parts, filters, regions, exporter and row count). An unchosen part keeps its column empty so the shape remains pasteable into the Master.
- **"Export current view":** passes list filters as they are (including filter tree F3 `filter`, pasted site codes, bucket and lane) and visible columns in screen order. The sites, SITE 360 and registers screens were corrected to send filters in full.
- **Audit:** `master_export.start` (parts, filters and regions), `master_export.done` (row count per sheet), `master_export.download`.
- **Web:** the four routes moved from `NOT_AVAILABLE` to `REAL_API_AUTH_USERS`, and the export dialog displays progress percentage and row count; mocking follows the contract (part sheets, RF & Design and Acquisition, rejecting cars, advances and earlier date).
- **Performance:** a full export of 1000 sites (with their tasks) finished in about two seconds, and the slowest request during it was 61 ms.

### Security
- Reading runs in a transaction carrying the same documented user context (RLS), not a service account. A request region outside export-permission regions is 422, and a part without permission is 403 with the list of rejected parts.
- Download is for the export owner only; anyone else (even the system admin) 404. Personal columns (owner and contact) are empty (Q469). A value owned by a register appears only to whoever has that register's view in the site's region.

### Open
- Retention duration is fixed at 7 days (from the jobs table); the `master_export.retention_days` setting is not read yet.
- Values as in SITE 360 (such as `new_build` and `yes`), not in Master display format (New Build and Yes): decided with the parallel-run comparison.
- Register sheets without a map (quality, warehouse, issues, meetings, contractors, removal) are written with template columns and the title in row 1, and calculated columns in Master sheets (Site Name, Region and Status) are not written because they are not in the maps.
- Task custom fields with an export column are not written yet. Contract number 0.15.33 is reserved for another change being merged.

---

## 2026-11-17 (158): P0 "wrong values" fixes from the read-only audit (migration 0119, contract 0.15.33)

### Decisions
- Implementing the seven P0 items from the 2026-11-17 read-only audit (reports A for Master, B for registers 1–8, C for registers 9–16, E for dashboard and user experience) after verifying each item in code and in the Master file formulas (`GSDN_Site_Master.xlsx`, formulas only without any row data).
- **BW (Grid Power status)** follows the Master formula (`Master!BW5` through `GECOL!R`): "N/A" if the Grid Power scope (AC) is not applicable; and with the site's approved Grid Power record "Done" if AC = Yes and the power-on date is within the valid window, otherwise "Pending"; and without a record "Pending" if AC = Yes. The column `gecol_records.status` is no longer read because nothing writes it (report B section 4, A section 6). Grid Power remains separate from Optical Fiber fibre (BX).
- **AJ/AK (contractor name and team)** follow the Master formula (`Master!AJ5/AK5`): the first order for the site whose scope is not Grid Power, TE Installation, CW Dismantle, TE Dismantle, STA or ST, and whose status is not cancelled or rejected. On the Master scope list (`tblProcScope`) this means CW, Tower Erection and Site Adaption; scopes the system added later (Optical Fiber and field-work scopes) are not CW contractor orders, so they remain outside it (report A section 6, `0112:97`).
- **R (Configuration)** is read from where the Master reads it (`Master!R5` = `tblAsBuilt[Configuration (WL/MW/IP/PWR)]`): the `configuration` field from the in-force approved TE part in the site's As-Built register; and remains empty if none exists, and no value is invented. `sites.config_summary` is no longer read because nothing writes it (report A section 7).
- **Dashboard links** open exactly the site set the card counts (report E section 2): RFI, On-Air, HOTO and final closure cards open sites that **completed** the milestone (not those still awaiting it), and status chips open sites by the **derived status** the board counts (not the stored column), keeping cluster and reference date. The set is calculated by the same board engine, so card count = list count.
- **Cancelling a car in car booking and distribution (report C, X4 / D2):** when a car record version is cancelled and the car remains without an in-force approved version, its future bookings (starting after today) are cancelled in the same transaction with one audit line listing them; bookings that started or ended remain as they are. An approved version is not cancelled (`reg_void_record`), so cancelling a new-version draft for an in-force car cancels nothing.
- **Register drawer:** the record-type selector appears in every register with types (not only site-linked registers), and the form displays only the chosen type's fields; contractors (company, team, contract), car booking (car, booking) and financial custody (custody, expense, settlement) require the type before saving (report C, X2 / X3).

### Added
- Migration `0119_p0_value_fixes` (its mirror `db/sql/118_p0_value_fixes.sql` byte-for-byte identical): redefining the view `site360_master_values` from the latest definition (0112) with the three changes; function `dash_drill_sites` (sites a card counts: derived status or completed milestone, with reference date and its snapshot if any, with the user's `dashboard.view` regions and region, cluster, scenario, lane and view filters as in `dash_core`); status `cancelled` in `vehicle_reservations`; and redefining `fa_after` from 0093.
- Contract 0.15.33: `GET /sites` accepts `dashboard_status`, `milestone_reached` and `ref_date` (only one of the first two; `ref_date` alone or a future date 422), and regenerating `apps/web/src/api/schema.d.ts`.
- UI: the sites page passes the three link filters and `cluster_code` to the list and displays them as filter chips in Arabic and English; register-type labels (`regTypes`) and the message "Choose the record type first".
- Tests: `test/p0-value-fixes.test.ts` (BW and N/A, AJ/AK with Tower Erection, Site Adaption and a rejected order, R, status filter, card count matching list count for every milestone and every status and with an earlier reference date, and 422 and 403 cases); two cases in `test/assignments-fleet.test.ts` (cancelling a car cancels only the future booking with audit, and cancelling a new-version draft cancels nothing); UI test `registerTypeSelector.test.tsx` (Arabic and English) and additions in `dashboard.test.tsx` and `site360.test.tsx`; five security cases (P0-01..05).

### Changed
- The SITE 360 grid sends the status filter as `status`, which the API and contract read (it sent `overall_status`, silently ignored; report A item 11).
- `GET /sites`: with a board link filter, lane and view are applied by the board rule, not the list rule, so the count matches.
- Board links: cards use `milestone_reached` (MS4, MS6, MS9 and MS10) and status chips `dashboard_status`, carrying `cluster_code` and `ref_date`.
- The `contractor` filter description in the contract follows the new AJ rule; and the old `site360-rows` test now expects "N/A" for BW.
- MSW mocking: defining the contractors register with its real fields and three types, and approximate support for the two new filters in `GET /sites`.

### Security
- `dash_drill_sites` and `fa_after`: SECURITY DEFINER, owner `pmis_definer`, `search_path = pg_catalog, public, pg_temp`, PUBLIC cancelled; `dash_drill_sites` is read-only, granted to `pmis_app`, and rejects whoever does not hold `dashboard.view` (403); `fa_after` is an ungranted trigger function. Status `cancelled` is written only by the trigger; direct writing on `vehicle_reservations` is rejected (cases P0-03 and P0-04).
- Every parameter value in `GET /sites` is bound, and date, status and milestone code are verified in the API and database.

### Open
- `mi_pmis_row` (parallel-run comparison, 0060) still compares column R with `sites.config_summary`; it needs the same R rule in a later migration.
- Pipeline nodes in the board still link with `stage_code` (current phase); they were not in P0.
- A booking (booking record) whose future booking was cancelled because of car cancellation remains with status "reserved" in its data until a new version through L1/L2; updating it automatically is an owner decision.
- The status of other typed registers (quality, warehouse, As-Built, dismantling, procurement) did not change: the selector appears and fields are not hidden by type (no known rule per type); and the report recommends defining each type's fields in `register_fields` instead of code (P1).
- An edge case: an earlier-date snapshot uses the site's region and cluster at snapshot time, and the site list applies region and cluster filters to current values; the count may differ if a site was moved after the snapshot.

## 2026-11-17 (157): No mock data on the server after today (P0 from the 2026-11-17 assessment; UI only, no migration or contract change)

### Changed
- **From the reassessment report:** after #152, 59 requests remained answered by mock data in the hybrid server build:
  - 29 of them are actually served by the API but were not added to the list.
  - 30 have no server at all.
  - These screens save in the user's browser only under the name "mock project manager", so they appear as if saved.
- **The fix:**
  - **Guard test `realApiCoverage.test.ts` now sees all controllers:** the #152 copy ignored empty `@Controller()` and the double-quote form.
  - **41 routes served by the API were added to `REAL_API_AUTH_USERS`:**
    - Warehouse: items, stock and movements.
    - As-Built items.
    - "My work".
    - Dashboard: extras, settings and phase-line shape.
    - Document grid and its exceptions.
    - Car and advance actions.
    - Invitations.
    - Admin override and its cancellation.
    - Time in status.
    - Importing list values.
  - **Real-server handlers became first in `mocks/browser.ts`:** mock invitation handlers were before them, so they remained mock.
  - **`NOT_AVAILABLE` list:** the 30 routes with no server now answer 501 `not_available`, so the screen displays a clear error and saves nothing locally. Among them:
    - Absences and reassignment.
    - Master export and "Export current view".
    - DLP settings, idle alert and notifications policy.
    - Employee data visibility and employee card.
    - MFA exemption.
    - Holiday import.
    - Creating a group.
    - Language and theme preferences.
    - The two first M365 login screens.
  - **New test:** prevents the "not available" list from including a route the server serves.
  - **No "mock project manager" after today:** `mocks/hybrid.ts` and everything creating a mock session for the real user were deleted.
  - **The phrase "Synthetic data" in the sidebar:** appears only in the full mock build.
  - **Alert bar:** now says some screens are not yet linked and display "Not available".

### Open
- **Building the 30 routes or hiding their screens:** item P1 in the assessment report.

---

## 2026-11-16 (156): Site kanban by milestone and task kanban by approval status (F5, migration 0118, contract 0.15.32)

### Decisions
- Implementing item F5 from the approved features plan (2026-11-14) read-only: the two boards change no status, assignee or date, and no drag changes data by itself (the "explicitly rejected" list).
- Sites board: a column per milestone (the fixed phase code for the workflow versions used) and a "Closed" column. A site is in the first milestone of its version not completed and not N/A (the same current-phase rule in `GET /sites`), a site without tasks in the first milestone, and "Closed" if its overall status completed or all its work phases completed.
- Ageing in working days (weekly holiday and holiday table) from the column-entry date: the last milestone date before the column, otherwise the site creation date (Q570).
- The work-in-progress (WIP) limit per milestone is a warning-only setting with no default value; exceeding it shows a warning on the column and prevents nothing (Q572).
- Tasks board: columns "Open / Entry (L1)", "Under review / Approval (L2)", "Rejected (returned to L1)" and "Approved". Dropping a card (or the "Open action" keyboard menu) opens the task's existing action only if it is in `allowed_actions` decided by the server, and nothing is executed until the user presses the usual button; otherwise the drop is rejected with a message (Q574).
- Place: the sites board is a "Board" button beside "Map" in SITE 360 (`?layout=board`), the tasks board is a "List / Board" switcher in "My work" (`/my-work?layout=board`), and WIP limits are in Settings > Workflow > "Board work-in-progress limits".

### Added
- `GET /boards/sites` (`getSitesBoard`): columns, lanes (none, by region, by contractor) and cells, with each cell's count and oldest cards first (`card_limit`), and a card containing site code, name, region, contractor, overall status, ageing, worst SLA colour for open tasks in the column, and number of tasks at L1 and L2. The same filters as `GET /sites`, including the F3 tree.
- `GET /boards/tasks` (`getTasksBoard`): the four columns with `TaskSummary` cards with F2 timing, and filters `site_id`, `stage_code`, `q`, `mine`, `region_id` and the F3 tree for the new screen `tasks-board` (the same whitelist as `site-tasks`).
- `GET`/`PUT /settings/kanban-wip`: setting `kanban.wip_limits` (reason, If-Match and audit `kanban_wip_limits_update` with values before and after).
- UI: `SitesBoard`, `TasksBoard` and the settings screen, in Arabic and English and right-to-left; cards are links or buttons reachable by the Tab key; and the task drawer accepts an "intended action" highlighting its button or opening the rejection dialog with its mandatory note.
- MSW mocking for the four routes, and their lines in the hybrid-mode list.

### Changed
- `SitesService.baseWhere`: site-list conditions (regions, filters and F3 tree) in one function shared by list and board, without behaviour change.
- `sv_screen_module`: screen `tasks-board` (sites module); redefined from 0082 with the addition only and `pg_temp` at the end of `search_path`.

### Security
- No new write endpoint on sites or tasks; any POST/PUT/PATCH/DELETE on board routes is 404, and reading the board changes no task version (test). The action after dropping is the same existing endpoint with all its checks (eligibility, regions, step-up).
- View permission in the Sites module, user regions (B3) and row security apply to both boards; every parameter value is bound.
- `kanban_wip_json` and `admin_set_kanban_wip_limits`: SECURITY DEFINER, owner `pmis_definer`, `search_path = pg_catalog, public, pg_temp`, PUBLIC cancelled; writing is for the system admin or a `settings` delegate for all regions only, and the key is protected from direct writing, deletion, insertion and renaming (`settings_guarded_keys`). Nine new security cases (F5-01..09).

### Open
- Q570 column-entry date, Q571 contractor lane, Q572 WIP limits, Q573 what appears on the two boards, Q574 what dropping opens (all with built default values, changeable).

---

## 2026-11-16 (155): Screens that displayed mock data on the server although the API serves them (UI only, no migration or contract change)

### Changed
- **Owner report:** SITE 360 on the server displays three mock sites (S360-001...) instead of his 469 sites, and likewise other screens.
- **Cause:**
  - The server build works in hybrid mode, so only what is in the `REAL_API_AUTH_USERS` list (`apps/web/src/mocks/realApi.ts`) passes to the real server, and mock data answers everything else.
  - 74 routes served by the API were not added to the list: workflow editor, register columns, fields and sections, calendar and holidays, SLA rule groups, other settings, SITE 360, global search, admin direct edit, and permanent user deletion.
- **Fix:**
  - The 74 routes were added to the list.
  - A new test `realApiCoverage.test.ts` reads every route in the controllers in `apps/api` and fails if it is not in the list, so this does not recur with upcoming features.
- **Deployment:** after `git pull` and `update.sh` the UI is rebuilt, so these screens display server data.

---

## 2026-11-16 (154): AND/OR filter builder inside saved views, and sharing a view with a region (F3, migration 0117, contract 0.15.31)

### Decisions
- Implementing item F3 from the approved features plan (2026-11-14): condition groups combined with AND or OR at two levels maximum (the root group and its groups), on whitelist fields per list, translated to SQL on the server alone.
- Limits: 20 items in a group, 10 groups, 50 conditions, 100 values per condition, 200 characters per value, and 8000 characters for the `filter` parameter.
- A view shared with a region reaches every user whose view permission covers that region in the screen module (whoever holds all regions and the system admin are included by every region); the recipient reads only, and the owner or `views.manage` (system admin or their delegate) edits with a reason.

### Added
- `GET /saved-views/filter-fields` (`listFilterFields`): fields allowed for filtering on screens `sites`, `sites-stream`, `site-tasks` and `register-<key>`, with operators per type (text, choice, number, date, yes/no) and limits. Fields hidden from the user by a field rule do not appear.
- Query parameter `filter` (JSON tree) on `GET /sites`, `GET /site360/{menu}/rows`, `GET /sites/{site_id}/tasks` and `GET /registers/{register_key}/records`.
- Operators: equals, not equals, one of, none of, contains, does not contain, before, after, between, empty, not empty, numeric comparisons, and relative dates (today ± days, within the last N days, within the next N days) with the business date `cal_today()`.
- Whitelist fields: fixed fields per list, `f:<code>` for register fields and their custom fields, `c:<code>` for site custom fields displayed in filters, and `ms:<STAGE>` for the phase milestone approval date.
- Table `saved_view_region_targets` and `audience.region_ids` / `audience.regions` in saved views.
- UI: a "Filter builder" button in SITE 360 and registers (add condition, add group, toggle AND/OR with arrows, summary chips each deletable), the tree is saved in the view (`filters.advanced`) and in the link (`adv`), and region checkboxes in the sharing dialog; in Arabic and English, right-to-left, light and dark.

### Changed
- Redefining `sv_strip`, `sv_is_shared`, `sv_addressed_to`, `sv_audience`, `sv_set_audience` and `sv_check_body` from the latest definition (0065) with additions only.
- `db/sql/app_grants.sql`: the new table in the 0065 line (read-only for the application).

### Security
- No SQL from the client ever: every field is compared with the whitelist, its SQL expression is fixed in the repository, and every value is a bound parameter (`Prisma.sql`); a field name outside the list is 422 `unknown_field`, a wrong operator `invalid_operator`, a wrong value `invalid_value`, depth `too_deep`, and size `too_many`.
- A field hidden by a field rule is rejected as if it does not exist (`sv_filter_hidden`) and does not appear in the list, and its condition and value are removed from a shared view for whoever does not see it (counted in `stripped_columns`).
- Row and region permissions (B3) always apply beside the filter and are not replaced by it; a shared view pinning a region outside the sharer's regions is rejected (422 `out_of_scope`), and a region-limited sharer shares only with their regions (403).
- New and redefined functions are SECURITY DEFINER (except the two safe-conversion functions), owner `pmis_definer`, `search_path = pg_catalog, public, pg_temp`, and PUBLIC cancelled; the application has only three new gates (`sv_filter_hidden`, `sv_try_numeric`, `sv_try_date`). The database repeats shape and limit checking (`sv_check_tree`). Ten new security cases (SVF-01..10).
- Every view save, sharing or edit is audited with values before and after, and regions are part of the snapshot.

### Open
- Q560: does "sharing with a region" include whoever holds all-regions permission (default: yes)? Q561: person, multi-list and file fields are not filterable in this version. Q562: the "Export view" button does not carry the tree yet. Q563: the site tasks list accepts `filter` on the server and has no UI for it yet.

---

## 2026-11-16 (153): "Ball with whom" with duration, SLA exceeding in working days with colours, and the stale-task mark (F2, contract 0.15.30, migration 0116)

### Decisions
- Item F2 from the features plan (2026-11-14) read-only: it changes no status, assignee, date or SLA, and does not enter Master export.
- Duration is always calculated in working days (weekly holiday Friday and Saturday and the holiday table) with the existing functions `cal_workdays_between` and `cal_local_date`, on the task's SLA-rule calendar, and on the default calendar for register records.
- Colours are from the same SLA rule without a new engine: green up to the minimum limit, amber between minimum and maximum, red after the maximum (`sla_colour` from migration 0017).
- The stale limit is the existing setting `stale_idle_days` in dashboard settings (default 2, owner-answers-2026-11-04.md B12b), and no new setting was added.
- "Last activity" is the last action by a person on the open task: an audit line with an actor, a workflow step, a comment, a file upload, or opening the current level. Automatic recalculation (such as recalculating due dates after editing holidays) is not activity.

### Added
- Migration 0116 (and its identical copy `db/sql/115_f2_ball_in_court.sql`): function `task_last_activity(task)` and function `task_stale_idle_days()`, both SECURITY DEFINER with a search path ending in `pg_temp`, owner `pmis_definer`, PUBLIC permission revoked, and execution for `pmis_app` only.
- Contract 0.15.30: `BallInCourt.since` and `BallInCourt.held_wd` (on tasks and register records under approval), `SlaInfo.late_wd` ("+N working days late") and `SlaInfo.left_wd` ("N working days remaining"), and `TaskSummary.last_activity_at`, `idle_working_days` (now filled), `stale` and `stale_after_wd`.
- The filters `sla_colour` and `stale` on `GET /approvals` and `GET /me/tasks`; an unknown value is 422.
- `GET /me/tasks` (My Work page) is now served by the server after being in mocks only: `do_now`, late and waiting, oldest first, within Sites module regions.
- UI: component `components/TaskTiming.tsx` (late or remaining in SLA colour, "since" with working days, the external party, and a "stale" badge), in the site tasks grid, task drawer, My Work, and Approvals.
- Tasks grid: "near deadline limit" and "stale" filters, a "ball with" filter by assignee, and "longest waiting" and "most late" ordering inside each phase, saved in the link.
- Approvals: colour filters (late, near limit, within target) and "stale" on the server, and ordering the loaded page.
- Texts in Arabic and English (`timing.*`), right-to-left direction, and colours from existing light and dark theme tokens.
- Tests: `apps/api/test/f2-ball-in-court.test.ts` (working days across a weekly holiday and an official holiday, colours at limits, staleness, filters, My Work, and region scope), `apps/web/src/components/taskTiming.test.tsx` (in Arabic and English), and database security cases `tests/db-security/cases/D0_f2_ball_in_court.sql`.

### Changed
- The stale-tasks counter in the dashboard (`stale_tasks`) reads `task_last_activity` instead of the task's `updated_at` and on the SLA-rule calendar, so it matches the list badge.
- Mock data (MSW) derives the new fields and applies the two filters.

### Security
- `task_last_activity` reads the audit log for one task and returns an empty value for a task outside the caller's regions (B3), so it reveals only a date for a task they have the right to read. No new write gate.

### Open
- Q523 in `docs/spec/open-questions.md`: the definition of "last activity" for a stale task, and the single limit for all tasks (the proposed default is applied).
- There is no SLA colour or staleness for register records (they have no SLA rule); only "ball with whom" and its duration are displayed.
- No alert is sent to the team leader on staleness yet; only the mark, filter and counter.

---

## 2026-11-16 (152): Ensuring upload-batch counts are limited to the user's regions on every server (migration 0115)

### Security
- **Context:**
  - Function `imp_batch_counts` was corrected after a security review to count only the user's region rows, and the correction entered the migration 0114 file itself (#148).
  - The installer records migrations by name only, so a server that applied 0114 before #148 remains on the first version counting all rows.
- **Fix (migration 0115):** redefines the function with the same corrected version. On a server that applied the first version it applies the correction, and on others it changes nothing.
- **Verification:** batch tests (47/47) and the security suite (1065/1065) succeeded.

---

## 2026-11-16 (151): Upload batches list is fast after the large load (migration 0114, no contract change)

### Changed
- **Owner report:** after the historical Master load, the batches screen gave 500. `GET /import-batches` exceeded 30 seconds, so its transaction was closed (P2028). On the server there are 76 batches and 51,726 rows.
- **Cause:** the list counted rows of **all** visible batches through `v_import_rows`, then counted them a second time in `imp_status_of`, then sorted and took one page.
  - `v_import_rows` passes through task and register row security row by row.
- **Fix:**
  - The batch page is chosen first, then status and counts are calculated for displayed batches only.
  - The new function `imp_batch_counts` calculates them in one pass over the batch rows, with the same `v_import_rows` (`eff_decision`) and `imp_status_of` (status) rules.
- **Measured on 470 sites, 3 batches and 10,340 rows:** from 3.5–5.8 seconds to 0.43 seconds.
- **No change in what is seen:**
  - Counts remain limited to the caller's regions, by the same `import_batch_rows` row rule.
  - Status is calculated from all batch rows as `imp_status_of` did.

### Security
- **`imp_batch_counts`:**
  - A definer function owned by `pmis_definer`, with a fixed search path.
  - `PUBLIC` right on it was revoked, and execution is for `pmis_app` only.
  - It answers only about a batch the caller has the right to see (`imp_batch_visible`), and returns NULL for others.
  - It does not count a row from a region outside their regions (the `rls_select` rule in 0037). This came after an automated security review.
- **New cases in the security suite:** `C15_batch_counts.sql` (BC-01 and BC-02).

---

## 2026-11-15 (147): Registers: grid view beside vertical view (UI only, no contract or migration change)

### Decisions
- The first part of F16: a "Vertical / Grid" button on register screens, and the choice is saved in the link (`view=grid`) like other filters.

### Added
- As-Built: tabs "Civil works BOQ (CW)" and "Installation BOQ (TE)" by `record_type`; Dismantle: CW and TE tabs by part.
- Direct cell editing in grid view (`GridCellEditor`) through the same record update the vertical form uses, so it is subject to the same L1/L2 rules and audit. A cell is editable only when the register allows the `edit` action.
- A reusable `ViewModeToggle` component (under `components/`, beside the `TableKit` table).
- The `RegisterGrid` grid view for reading: displays the records the same list loaded, a row per record and a column per visible field, and opens the record by clicking or with the Enter key.

- Locking and unlocking records (`POST` and `DELETE` on `/registers/{key}/records/{id}/lock`) and locking columns for all records (`POST` and `DELETE` on `/registers/{key}/columns/{field}/lock`) in contract 0.15.22; reason required, extra-step verification (step-up), and every lock and unlock is audited with values before and after.
- Toolbar: lock, unlock and void the selected; voiding uses the same `POST .../void` endpoint record by record, and rows the server rejects or that do not meet conditions are mentioned in the message and not silently ignored.
- Column `#` in grid view, and an "N of M records" counter below the list in both views; the "All" tab is the default in As-Built and Dismantle.
### Changed
- `pages/Register.tsx`: density tools and column settings appear in vertical view only, and export and upload templates remain as they are.

### Security
- No change in permissions, write paths, or L1 and L2 rules; grid view reads the same data the list reads and creates no second store.

- Migration 0103 (`register_locks`): two lock tables with one open lock per record and per column, written through SECURITY DEFINER functions only (`reg_backstop`). `reg_save_record` (latest definition in 0026, and the wrapper in 0037 calls it) calls `reg_lock_check` on creation and editing; `reg_void_record` does so on voiding. The system admin is exempt, and rejection is 403 `register_locked`. No other sentence in the two functions changes.
### Open
- Locking is implemented: for non-system-admins, a locked record is not submitted, reviewed, approved, rejected, edited or voided (403 `register_locked`), and the system admin edits the locked record and sees a "locked" badge. Column `#` in vertical view: the number inside the frozen column with the selection checkbox, without a header title. The "Register columns" link on the register screen opens Settings > Register columns (for whoever holds `fields.edit`). Still open: merging PR #142 after PR #132 was merged into main, and verifying migration 0103 on a live database (not done in this session).
- Direct editing in the grid, freezing and locking, adding columns and rows, and As-Built tabs (civil works BOQ and telecom BOQ) and Dismantle: not yet implemented. The F16 specification does not exist in the plan branch `claude/admin-features-plan`, and confirming it is required before continuing.

---

## 2026-11-15 (145): Time limit and weight inside the workflow editor (migration 0109, contract 0.15.26)

### Decisions
- **Owner request 2026-11-15:** the time limit (SLA) and weight in the project are edited from inside the workflow editor itself, and in the same dialog in which the task, gate and milestone are edited.
- **Saving with versions:** the time limit is saved in the current SLA rules store with an effective date. The open version ends the day before saving, the new one starts on the saving day, and the task keeps the rule it took when it opened.
- **Deletion:** a rule no task uses is permanently deleted; and a used rule is disabled with the reason.

### Added
- Migration 0109 (and its copy in `db/sql/108`): unit columns (working or calendar days), warning percentage, breach-owner role, escalation role, pausing while awaiting the client, and activation with disabling reason; and "counted in weight", "weight value" and "weight group" columns on tasks.
- Migration 0110 (and its copy in `db/sql/109`): function `wf_sla_weight_items` and route `GET .../sla-weight`, to read weight and time limit for every task in the version (the draft includes them).
- The gates: `admin_sla_rule_save`, `admin_sla_rule_remove`, `admin_wf_task_weight`, and function `wf_weight_totals`, which sums each weight group.
- Contract 0.15.26: routes `GET .../weight-totals`, `PUT .../tasks/{code}/sla-rule`, `POST .../sla-rules/{id}/remove`, and `PUT .../tasks/{code}/weight`.
- The API: the four actions in the workflow editor, and preventing publishing (409) while a weight group does not equal 100.

### Changed
- `admin_wf_create_draft` copies the new columns to the new draft with the rules, as it does for tasks.

### Security
- Every gate verifies permission (`sla_rules` and `weights`) through `wfe_require`, reason, and `If-Match` for the workflow version, and writes an audit log with values before and after. Step-up verification runs in the backend before the call.

### Open
- The new time-limit fields (unit, warning, owner, escalation, and pause) are stored, but the due-date and alert engine does not read them yet.
- The "date column" start type is not supported in the current engine; the interface shows only three types.
- There is no database guard on the publish gate; blocking is currently in the API only.
- In the task details panel there is a deadline and weight section with a live warning for a weight total that does not equal 100 (migration 0110 reads the values for each task in the version, including the draft).
- Not yet done: the standalone time-limit management page, the limit and weight section for register steps (Car Dispatcher and others), and the database guard on the publish gate.
- The API tests (`test/sla-weight.test.ts`) are written and were not run locally because the test tool does not start in this development environment; they run in CI.

## 2026-11-14 (139): Three-column workflow editor with locking, the closing milestone, and the date condition (migration 0096, contract 0.15.15)
## 2026-11-15 (150): Dashboard, dashboard settings, and the counters card (F20, contract 0.15.29, migration 0108)

### Decisions
- The counters card appears in the PMO tab by default only, and remains hidden in CW and TE until the tab order is saved in settings.

### Added
- Dashboard settings: targets (sites per batch, monthly On-Air), KPI thresholds, and card ordering and hiding per tab (migration 0108, `GET` and `PUT` on `/settings/dashboard`).
- Counters card: SLA breach, at-risk task, and data-quality indicators, with colours according to the saved thresholds, and the number of indicators for which no source is available yet.
- The seven indicators that had no source are now calculated from the existing tables (migration 0113, contract 0.15.29): vehicle readiness (percentage of assignments ready to move out of approved ones), open advances after work ends (count), pending CW and TE dismantling (count of approved, unclosed parts), As-Built submitted versus TE PAC (percentage of sites with approved TE PAC where the TE part was submitted), time in state at the 85th percentile in working days from the F1 transitions log, stale tasks (percentage of open tasks idle for the specified number of working days), and On-Air connection this month versus the monthly target (no value without a target).
- The `stale_idle_days` setting (from 1 to 30, default 2) within the dashboard settings, optional when saving, and always returned.
- `counters.site360_menus`: the number of sites for each SITE 360 view (CW, TE, and OM). There is no view for Design & Acquisition, Handover & Closure, and Dismantle, so they are not counted.
- API tests: `test/f20-counters.test.ts` (isolated database `${TEST_DB_NAME}_f20k`) and the new rules tests in `dashboard-extras.rules.test.ts`.

### Changed
- `pages/Dashboard.tsx`: the card is hidden in CW and TE unless the tab order is saved.

### Open
- Seven indicators whose source has not yet been implemented and are shown with no value (listed in `pending_kpis`): vehicle readiness, open advances after closure, pending CW and TE dismantling, the As-Built submitted versus PAC percentage, time in state (85th percentile) via the F1 report, stale tasks, and On-Air connection versus the monthly target.
- The API test on `pmis_f20_counters_test` was not run in this batch.

---

## 2026-11-15 (149): Grouping the settings tabs into 11 one-word tabs (F19)

### Decisions
- The Administration > Settings tabs are grouped from 18 tabs visible to non-system-administrators (and 19 for the system administrator) into 11 tabs: Calendar, Workflow, SLA, Weights, Registers, DDL, Site360, Documents, Data, Alerts, Security. Each tab shows its contents as sections with a small sub-menu inside it, according to the approved table in the F19 plan.
- No setting appears in two tabs: "Delegate", "Import", "Historical load", and "Retention log" remain as they are, and only move to their new tab.

### Added
- A Site360 tab with a temporary section saying "Coming in F15" until the SITE 360 column-to-menu linking screen is merged.
- The `pages/settings/Settings.tsx` file: the tabs and sections list `SETTINGS_TABS` and the legacy paths table `LEGACY_SETTINGS_PATHS`, the `TabFrame` component for the sub-menu, and the `LegacyRedirect` component.
- Redirecting legacy paths to the new tab and section, while preserving the query parameters and the trailing part of the link (such as `register-columns?register=gecol`).
- A new test `settingsRedirects.test.tsx` covering every legacy path, parameter preservation, the default tab, and hiding the mail types section from non-system-administrators.

### Changed
- EN and AR labels for the tabs and sections; DDL, SLA, and Site360 remain as they are in Arabic.
- The "Manage columns" link on the register screen goes to `registers/columns`.
- Updating the tests and end-to-end tests that use the old tab names or paths.

### Security
- No change to permissions or to the server; redirection happens in the interface alone, and every screen remains protected as it was.
- No change to the contract (no migration and no change in `openapi.yaml`).

### Open
- The Site360 tab is empty until F15 is merged.
- Some phrases in `owner-answers-2026-11-04.md` still mention the old tab names ("Settings > Register columns", "Settings → Work calendar", and others); they were not updated in this change.
## 2026-11-15 (148): Dropdown lists: value types, dependent lists, and deleting an unused value (migration 0102, contract 0.15.23)

### Decisions
- A list has a value type (text, number, date, person, site, resource). Number and date are validated at creation, and person, site, and resource must be a real record in the reference register. The type does not change after values exist (422 `value_type_locked`).
- A dependent list carries a parent list (`parent_catalogue`) and each value in it points to an active value from the parent (`parent_code`). A closed loop is rejected, and the parent does not change after values exist (`parent_locked`).
- The default value is one per list and is active. A value that has dependent values or is the default is not deactivated (422).
- Permanent deletion of a value is allowed only if it has not been used in any record, dependent column, or dependent value, or as a default value (422 `in_use`). Otherwise it is deactivated as before, with a reason.

### Added
- Migration 0102 (`list_values`: `colour`, `is_default`, `parent_code`, `deactivate_reason`, `deactivated_at`, `deactivated_by`; and `list_catalogues`: `value_type`, `multi_select`, `parent_catalogue`), and its copy in `db/sql/101_dropdown_lists.sql`.
- The path `DELETE /list-catalogues/{catalogue_code}/values/{value_id}` with a reason in the query, and `dependent_lists` and `used_by` in the list.
- The test `test/list-dropdown-rules.test.ts` for the API rules (6 cases).

### Changed
- Contract 0.15.23 (the new field types, the new path, and the write parameters), regenerating the interface types, and updating the mock (MSW) with the new path.

### Security
- Every write goes through a `SECURITY DEFINER` function that checks the `fields` permission, requires a reason, and writes the audit log before/after. Editing requires `If-Match`.

### Open
- Usage is checked in register records, dependent list columns, and the task template, and is not yet checked inside task values stored outside these tables (mirror lists such as Severity and TeamSpecialization are managed elsewhere).
- Import from Excel using the approved template, and the page in the interface (EN/AR), are not yet complete in this branch.

---

## 2026-11-15 (144): Global search (Ctrl+K) with Arabic normalization and pasting several site numbers (plan F4, contract 0.15.19, migration 0099)

**Decisions**
- Global search with Ctrl+K and a button in the top bar: sites, register entries, documents, meetings, people, and contractors. Results are grouped by type with the matching text highlighted, and it is read-only.
- Matching ignores the forms of alif, ta marbuta versus ha, alif maqsura versus ya, hamza on waw and ya, diacritics and tatweel, and converts Hindi and Persian digits to Latin digits.
- Pasting a list of site numbers (lines, commas, or spaces) becomes the "Site numbers in the list" action: it opens the sites list filtered to the existing numbers, and shows the non-existent numbers.
- Each category appears only to whoever has the right to read it: sites and documents according to the site's area, entries according to their unit and area, meetings according to their area or being public, people to whoever has user-management viewing, and contractors to whoever has contractor viewing.

**Added**
- Contract 0.15.19: `GET /search` and `POST /search/site-ids`, and the `site_codes` field in `GET /sites`.
- Migration 0099 (and its mirror in db/sql number 098): the pg_trgm and unaccent extensions, the `search_norm` function for normalization, and a generated indexed search column (GIN) for each searched table: sites, register entries, document files, meetings, users, and external entities.
- The sites screen reads `site_codes` from the link, and the "Clear all" button clears it.

**Changed**
- The Ctrl+K window became a global search; the pages list is still at its top as it was.

**Security**
- Search is read-only and grants no new permission. Each category verifies its unit and area with the same functions used by the list screens, and row security (RLS) remains in the database.
- A site number outside the user's scope is shown as "Not found", so the response does not reveal whether the site exists.
- The search columns contain users' names, emails, and employee numbers, and are indexed only; the response returns no new field.

**Open**
- Highlighting is calculated on the result title only, and the site title contains the code and the English and Arabic names together.
- Latin letter folding differs slightly between the database (unaccent) and the interface (NFD) for rare letters.
- The people right is currently restricted to `admin.users`, and needs a decision from the owner if he wants to expand it.
- Contractors and meetings open their register list, because there is no path for each record yet.

---

## 2026-11-15 (143): The dashboard in three sections (PMO and management, CW follow-up, TE follow-up) and the reference dashboard gaps (F6 and F13)

### Decisions
- The dashboard is divided into three tabs: Management and PMO (without a view filter), CW contractor follow-up (CW view), and TE installation follow-up (TE view). The tab is the existing view filter itself, so there is no new path for the three sections.
- The default tab is by team: someone from the CW team only starts with CW, someone from the TE team only starts with TE, and someone with more than one team or no team (management and PM) starts with the last tab they used, and if there is none, with the management tab. The last tab is saved for each user in the browser.
- The 5×5 risk matrix thresholds (the owner-approved default): low 1 to 4, medium 5 to 9, high 10 to 16, critical 20 to 25. The score is calculated as probability × impact.
- The "Act now" tag for open risks in the high and critical range, and "Watch" for others. The tags are read-only and do not change any status, owner, or date.

### Added
- Contract 0.15.18: the path `GET /dashboard/extras` (`getDashboardExtras`) returns the F13 sections in one read: the risk matrix and the top open risks, the data-quality panel from `site_data_gaps`, the replacement and transfer table according to the delivery scenario, and the decisions card. No migration in this batch.
- Interface: a 5×5 matrix with count and range, the data-quality panel, the replacement and transfer table, the decisions card, a "Print A4 sheet" button with landscape print formatting, and EN and AR translation with RTL and the light and dark modes.

### Security
- Each section is limited to the user's `dashboard.view` areas. The matrix needs `risks.view`, and the remaining sections need `sites.view`. A section the user has no right to see returns `available: false` without numbers.
- Read-only, and not audited (like the current read of `GET /dashboard`).

### Open
- Not yet linked: the SLA average and 85th percentile, the phase, batch, type, and owner filters, and the reference weights in the decisions card (the tags are now based on the risk range only).
- The matrix thresholds are not yet a setting in the administration screen.

---

## 2026-11-15 (142): Approved status transitions and time in state (F1): migration 0098, contract 0.15.17

### Decisions
- Approved transitions are the status changes that pass through the approval gates themselves (task steps and register steps), and are recorded for tasks and registers together, with level L1 or L2, the actor, and the time.
- Time in state is calculated in working days (Friday and Saturday are the weekend, with the holidays table) using the existing working-days function.

### Added
- A read-only `status_transitions` table, written by a trigger on task steps and register steps within the same transaction, without changing any approval function.
- A historical migration from the audit log for tasks, and from the register steps log, and it is idempotent.
- `GET /registers/{register_key}/records/{record_id}/time-in-state` for the current state and the working days in it.
- `GET /reports/state-durations` for the median and 85th percentile for each state, for each phase (for tasks) or for each register, and for each area.

### Changed
- The contract from 0.15.12 to 0.15.17. `GET /tasks/{task_id}/time-in-state` did not change.

### Security
- Editing and deletion in the table are prevented through the records guard, and the application user has read-only access with an RLS policy on area.
- The two new reads follow the area and unit permissions (B3), and exclude transitions that carry a system-administrator override.

### Open
- The period before the first recorded transition is not calculated, because task start and unlocking do not pass through the approval gates.
- The interface screen (the current-state badge in the task drawer) has not yet been implemented.
## 2026-11-14 (141): Three-column workflow editor with locking, the closing milestone, and the date condition (migration 0096, contract 0.15.16)

### Decisions
- **Owner request 2026-11-14:** The workflow settings on the web are rewritten in three columns: milestones, then the selected milestone's tasks, then the gate after it, with a details panel. Drag and drop (@dnd-kit) to reorder milestones and tasks and to move a task to another milestone; and parallel tasks with a side bar.
- **Structural freeze (B9):** It now also stops structure replacement, deleting a milestone or gate, moving a task between milestones, and choosing the closing task, not publishing alone (409 `freeze_active`). Name changes, editing tasks and links, and adding tasks (B8) remain allowed.
- **The milestone's closing task:** The administrator specifies (in the draft only) the task whose completion makes the milestone count as completed, one task per milestone.

### Added
- Migration 0096 (and its copy in `db/sql/095`): the `date_field` gate condition with a working-day offset (-365 to 365) with `gate_eval`, a trigger to update calculated dates when a date read by a gate changes, the `admin_wf_task_closing` function, and the `wfe_freeze_guard` helper.
- Contract 0.15.16: `PUT /workflow/versions/{version}/tasks/{task_code}/closing` and the `GateCondition.offset_wd` field; and the interface `PUT /settings/structural-freeze` (locking again after lifting) and `POST .../lift` and `GET`, while the database functions existed without an endpoint.
- Interface: the workflow lock panel in the top bar (one component shared with the rules settings), a shortcut to lock or unlock site sequence locks for an area or path, a table of all tasks for bulk editing, impact preview before publishing with loop checking, steps for mobile with a back button, and a banner when locked with structural actions disabled and the reason stated.
- Tests: `workflow-gaps.test.ts` (the date condition from start to end, the closing task, the freeze cycle), and interface tests for the new editor.

### Changed
- `Settings > Workflow` in the interface was rewritten, and the old structure window and old conditions editor were removed.

### Security
- `PUT /settings/structural-freeze` requires administration permission for all areas, a reason, a verification step, and an ETag; and lifting is for the system administrator only with the written confirmation `structural-freeze`. The closing task follows the same pattern (admin_wf_*: permission, reason, verification step, If-Match, audit). The new additions are SECURITY DEFINER with a fixed search path, and execution is denied to PUBLIC.

### Open
- The task service-level agreement is edited from the SLA settings (a rules set with its own publishing) and shown in the editor read-only.
- Number reservation: contract 0.15.13 is reserved for request 132 and 0.15.14 for request 133; the numbers are rechecked before merging.

---
## 2026-11-15 (146): SITE 360 with new menus, and grid mode (F15, migration 0101, contract 0.15.21)

### Decisions
- Owner decision 2026-11-15 (1): "Tower Erection" and "Site Adaption" are two scopes for the procurement register. The two values already exist in the scopes list (migration 0019 seed), so migration 0112 added no value; only the display and the AH and AI formulas change, and the CW and TE scopes remain unchanged.
- Owner decision 2026-11-15 (2): Gate readiness is complete when the phase before it is complete (gate date = previous phase date). The readiness columns (W, AX, BQ, CA, CV, DQ, EM, ET, and EZ) are filled with the previous phase date after its approval, and remain empty before that (migration 0112, the previous phase from `phase_gate_rules.from_code`).
- The SITE 360 menus became: Master (instead of "All sites"), Design and Acquisition (A:V), SOW (X:AF, new), CW (W and AG:BY), TE (BZ:EM), HOTO (EN:EZ), Dismantle (FN:FW), and Operation and Maintenance (FA:FM). These are the default values, and they replace the 2026-11-05 navigation in owner-answers-2026-11-04.md.
- A column can appear in several menus (for example HOTO and O&M), and the system administrator changes them with a reason and with audit. The status columns (FX:GE) are in every menu and do not change, and the columns from # to the site name are frozen in every menu.

### Added
- Item 4 (grid): dragging a column edge to change its width, double-clicking the edge to fit the text, and the column menu (⋮): ascending or descending sort, filtering by the list of values present in the view with search within it, and hiding the column with a button to show hidden ones. Selecting a rectangle of cells (click then Shift + click) shows in the footer the number of cells, the number of numeric ones, and their sum.
- Item 5 (bar): exporting the current view, a template upload link to the templates page, and locking and unlocking the sites selected in the grid using the existing lock endpoints (`POST /sites/workflow-locks` and `PUT /sites/{id}/workflow-locks`).
- The calculated default values: AL (CW Access Date) and BX (Optical Fiber Status) from migration 0111, and AH, AI, and the gate columns from migration 0112 (see Decisions).
- Migration 0112 (`db/sql/111`): completes `site360_master_values` with the same text as migration 0111 with two additional branches: PR Status (AH) and PO / WO Status (AI) from the procurement register (Master formulas, non-cancelled and non-rejected, and the date window), and the gate readiness columns (the previous phase date after its approval). No new migration for the scopes (see Decisions).
- Migration 0101 (`master_columns.site360_sections`, a text array with a constraint on the allowed values and filling with the default values, and the `site360_set_sections` function with the admin.settings permission and audit), and its copy in `db/sql/100_site360_sections.sql`.
- API interface: `GET /site360/sections` and `PATCH /site360/columns/{ord}/sections` (step-up and a reason required). Pure logic for the menus and the three-level header (phase, group, and field) with unit tests (13 tests).
- Contract 0.15.21.

- `GET /site360/{menu}/rows` (0.15.21): grid pages from a set view (`site360_master_values`, migration 0104) without a path for each site, with filtering, sorting, and pagination in the database, counting the total and the filtered, the running number row (#), and the area scope (B3). Migration 0106 fills the source columns in the registers (the site's current register) and the issue columns GA:GE, and hides register values from whoever does not have the unit view permission.
- The SITE 360 grid reads values from the new endpoint: status as pills, colouring empty mandatory fields, a colour for each phase with a lighter shade for the group row, an "N of M sites" footer, loading the next pages (200 rows), and pasting site identifiers (multi-filter) saved in the link.
- Direct cell editing in the grid: task-linked columns (planned, actual, and actual-start dates, and written values) are saved via `PATCH /tasks/{id}` with the version (If-Match), the same first-entry rules, and the approval gates and audit. A locked or non-single cell is read-only (the `cells` field in the grid row, contract 0.15.21).
- Calculation columns from the registers: the site's first active order contractor (AJ, AK) from the procurement register, and Grid Power status (BW) from the Grid Power register; migration 0107 (and the copy in db/sql/106), and the `contractor` filter in the rows. Each value appears only to whoever has the source register view permission. Migration 0111 writes CW Access Date (AL) and Optical Fiber Status (BX), and migration 0112 writes PR Status (AH), PO / WO Status (AI), and the gate readiness columns (W, AX, BQ, CA, CV, DQ, EM, ET, and EZ) after the owner decision in this change's Decisions.
- The "SITE 360 columns" settings screen (a tab in Administration > Settings): changing each column's menus, with a mandatory reason and second-step verification, and every change is audited.

### Changed
- owner-answers-2026-11-04.md: the SITE 360 navigation rule was updated.

### Open
- DateMin and DateMax (the valid dates window 2020-01-01 to 2035-12-31) are still fixed in migrations 0111 and 0112: there is no calculation setting (`calc_setting`) carrying them, so reading them from the calculation settings remains open until the setting is added.
- Grid: column ordering by dragging, freezing, hiding, and searching by values are now available (item 4). Sorting and filtering work on the rows loaded in the grid only; the remaining rows are loaded in pages, and server sorting of the complete rows is open.
- Toolbar (item 5): export sends the current view through the existing export service with the same filters and columns, but the Master column layout for the grid is not yet linked to the export column codes (open). Saved views are those present in the bar (per user on the server), and save filters only, while column width and ordering are not yet saved. Locking and unlocking the sites selected in the grid use the existing lock endpoints and the same lock dialog.

## 2026-11-15 (140): Managing register columns, their sections, and their names from the interface (migration 0095, contract 0.15.15)

### Decisions
- The administrator adds a column to any register, edits it, renames it (EN/AR), moves it between sections, reorders it, and controls its appearance in the list, filtering, template, and export. "Mandatory" is a validation flag and not a blocker for existing records.
- **Deletion:** permanent if no record has ever carried a value for this column, otherwise deactivation with a written reason with the possibility of reactivation.
- **Protected columns** (natural keys, derived, and workflow-linked): rename, order, section, and show/hide only.
- Changing the type shows a conversion preview and requires confirmation and a verification step; it alone is what the older template is rejected for.

### Added
- Types: short and long text, number, currency, percentage, date, date and time, yes/no, list, multi-list, user, users, site, external entity, warehouse item, email/phone, link, document (with an automatic slot in the document library), calculated read-only. The list type chooses an existing list or creates a list with its values in the same window.
- Migration 0095: `admin_reg_field_save`, `admin_reg_field_delete`, `admin_reg_fields_order`, `admin_reg_section_save`, `admin_reg_section_delete`, `admin_reg_definition_rename`, and `admin_reg_field_impact`, and `tpl_field_hash_core`, and modifying `reg_field_usage`.
- Contract 0.15.15: `GET/POST /registers/{key}/fields`, `PATCH/DELETE .../fields/{code}`, `GET .../impact`, `PUT .../fields-order`, the section paths, `PATCH /registers/{key}`, and the `older_template` field in the import batch.
- Interface: the "Register columns" settings tab, the column header menu in the grid (hide and move per user; add before/after, rename, delete, and general ordering for the administrator), a summary panel when uploading an older template, and MSW substitutes and tests.

### Changed
- Templates are regenerated at any change in the columns; an older register template is accepted with a summary (deleted/added/renamed) before confirmation (the "one record per site" rule in Grid Power: the cancelled record frees the slot).
- `owner-answers-2026-11-04.md`: updating the custom fields rule only.

### Security
- All functions are SECURITY DEFINER and check `app_has_permission`; deletion, type change, and deactivation require a reason and a verification step, and audit is recorded with before and after values.

### Open
- The document slot in the document library remains after the column is deleted or deactivated.
- Calculated column values are filled at the next save (without backfilling).
- System templates (Master and flows) remain on the strict D112 rule.
- The delegate needs the `document_types` permission for document columns.

## 2026-11-14 (139): Documents centre: cell grid, not-required sites, file moving, and deleting unused document types

**Decisions**
- The documents grid (sites in rows, document types in columns) has one cell for each status: missing, awaiting approval, approved, expired, rejected, not required, generatable, blocked, not applicable. Generation itself is not implemented in this release, and the "generatable" status is for display only.
- Deleting a document type in the document library: permanent deletion if no file and no blank form has been uploaded to it, and deactivation with the reason otherwise. This amends the "documents are deactivated and not deleted" rule for types that never carried a file.

**Added**
- Migration 0097 (`documents_hub`): the saved columns table per user, the "not required for this site" table with the reason, and the `docs_*` and `admin_delete_document_type` functions with the `sites.edit` and system administrator permissions.
- Interfaces: `GET /documents/grid` with pasting site identifiers in one batch, `GET/PUT /documents/grid/view`, `POST /sites/{id}/document-overrides`, `POST /document-overrides/{id}/revert`, `POST /files/{id}/move`, and `POST /document-library/{id}/delete`.
- Web interface: a list/grid toggle in the documents tab, selectable columns saved per user, filtering by status and upload date, and a "Mark not required" action for one cell with a reason. In Arabic and English.

**Changed**
- `contracts/openapi.yaml` to 0.15.14 (version 0.15.13 is reserved for request #132).
- The "documents are deactivated and not deleted" rule in `owner-answers-2026-11-04.md` is now read with the exception above.

**Security**
- Every write goes through SECURITY DEFINER functions, and pmis_app does not have direct writing on the two new tables (`db/sql/app_grants.sql`).
- Every change is audited with the before and after values and the reason (`wfe_audit`). File moving does not accept approved files, moving to another site, or a format the target document does not accept.
- Migration 0097's mirror is `db/sql/096_documents_hub.sql`.

**Open**
- Contractor filtering is not implemented: sites do not have a contractor field.
- Synchronization does not respect "not required" for slots created later, so the mark changes only the existing open slots.
- Bulk download and Excel export for the grid have not yet been implemented.
## 2026-11-14 (138): A unified comfortable grid for SITE 360 and register lists (interface only, without migration or contract change)

### Decisions
- The SITE 360 lists and register lists use one grid: a fixed header in a calm colour from the current design tokens (light and dark), alternating row colours, and highlighting on pointer hover and on row selection.
- Each column's width is calculated according to its content within a minimum and a maximum, its borders can be dragged to change it, and double-clicking the border returns it to automatic calculation.
- The site number and site name columns in SITE 360 are frozen in both LTR and RTL directions, and the site number column is frozen in register lists.

### Added
- A shared table component (TableKit) comprising the shared table header, status badge, and density toggle, with a function for calculating column widths (fitWidth) and a function for frozen column positions (pinOffsets).
- A tooltip showing the full text of each truncated cell, in Arabic and English.
- A density toggle button (comfortable or compact) in the toolbar, and density and column widths are saved per user and per screen in the browser.
- Unit tests for width calculation, freezing, and local storage, and a test for the shared table components.

### Changed
- In the SITE 360 list column-ordering test, moving is now done on the area column because the name column became frozen, and the test was given a longer timeout because it renders the full grid.

### Security
- No change to permissions, approval paths, APIs, or Master export. Local preferences are read and written inside try/catch, so the screen does not stop if storage is blocked or full.

### Open
- Visual verification of freezing and colour consistency in dark mode and in RTL on real browsers, since these aspects are not tested in the test environment.

## 2026-11-13 (136): Workflow editor, phase 2: inserting a task between existing tasks and editing dependencies (migration 0094, contract 0.15.12)

### Decisions
- **Deletion rule (owner decision 2026-11-13, flexibility with data integrity):** Any item (task, milestone, or gate) is permanently deleted from the draft if no site data refers to it (site tasks, matrix, service agreement rules, document types, baselines, gate log, or the same code in another version). If it is referred to, it is deactivated instead of deleted and the interface states the reason. Nothing is permanently deleted from the published version.
- **Owner decision 2026-11-13 (maximum flexibility):** The administrator adds any task, milestone, or gate, edits it, reorders it, and deactivates it (without permanent deletion to preserve the record), moves tasks between phases, and edits every dependency link and every gate condition from settings. The draft structure is replaced via `PUT /workflow/versions/{version}`, open sites are migrated (preview then migration), and migration can be undone as long as nothing has been approved on the site after it. The reason, verification step, and typed confirmation at publishing remain.
- **Owner decision 2026-11-13:** The field trial was considered complete and the structural changes freeze (B9) was lifted: the `workflow.structural_freeze` setting has the value `null` by default so nothing is frozen, the administrator can set a freeze window later, and publishing alone checks it.
- **Owner request 2026-11-13:** The administrator inserts a new task inside an existing phase (such as a new work step in civil works) between the existing tasks: the name in Arabic and English, the position, counting the task within the milestone, one or more predecessors, and one or more successors. The "insert between" option adds the new task to the predecessors of the selected successors, and at the administrator's request the old direct link between predecessor and successor is removed (serial rewiring). A preview of the affected chain is shown before saving, and cycles are rejected with a clear message.
- Decision B8 applies as it is: a warning that the milestone date may be delayed when adding a counted task, the change applies to new sites' tasks, and the administrator chooses to add it to open sites (using `admin_add_task_to_open_sites`). The B9 freeze does not prevent a new task inside an existing phase. A reason and an additional verification step are required, and audit with before and after values.

### Added
- Migration 0094 also: `admin_wf_item_remove`, `admin_wf_discard_draft`, and `wfe_item_refs`; and the contract: `POST /workflow/versions/{version}/remove` and `POST .../discard`; and the delete and discard-draft buttons in the interface.
- Migration 0094: the functions `admin_wf_task_insert_preview`, `admin_wf_task_insert`, and `admin_wf_task_successors` (and the internal helper `wfe_insert_plan`).
- Contract: `POST /workflow/versions/{version}/tasks/insert-preview`, `POST .../tasks/insert`, and `PUT .../tasks/{task_code}/successors`.
- Migration 0094 also: `admin_wf_structure_replace`, `admin_wf_revert_migration`, and `wfe_migration_revertible`; and the contract: `PUT /workflow/versions/{version}`, `POST .../migrations` (synchronous), and `POST /workflow/site-migrations/{id}/revert`.
- Interface: an "Insert task" window with chain preview, and displaying each phase's dependencies (predecessors and successors) in the workflow settings with click editing.

### Changed
- Editing the predecessors and successors of any task within the same version (adding or removing a link) and reordering tasks.

### Security
- All writes go through SECURITY DEFINER functions that check `task_definitions.create/edit` for all areas, require a reason, a verification step, and an ETag, and the unauthorized are rejected with 403.

### Open
- Undoing migration does not restore tasks that were deactivated (became not applicable) because of the migration, so undo is rejected in that case.
## 2026-11-12 (135): Register sheets from the Master file itself in the historical load, and approving them directly (migration 0093, contract 0.15.11)

### Decisions
- **Owner decision (2026-11-12) "Everything from the one file":** The "Master import and comparison" application also loads the register sheets from the same file into their registers: RF & Design, Acquisition, Permission Log, PR-PO, Grid Power, Optical Fiber, As-Built, and Risk Register.
  - With "direct approval" (134), register rows are approved immediately as an administrative override without the second level; without it, they are submitted and wait for the second level like any register batch.
  - For the historical load only (system administrator, additional verification, window open, a reason, and submission mode).
- **Technical decision:** A record submitted from a register sheet in the historical load is approved on the register row only, **and is not linked to its source task** (Q43: A3, B1, B2, B3, C1, C2, C4, and D1), because task dates in this load come from the Master sheet, and because linking would have approved the task a second time or rejected the whole record when the task is locked or waiting for the second level. This is recorded in the audit (`register_record_task_not_linked`).
- **Technical decision:** A procurement record approved directly in the historical load does not open a car booking request or an advance request (`fa_after`): historical field work does not need a car or an advance now. No stock movement and no generated forms in these eight registers.

### Added
- **API:** `historical_load.registers` in `POST /master-import/runs/{run_id}/apply` (default false = exactly the previous behaviour; outside `historical_load` 422, draft 422, and non-system-administrator 403).
  - The API reads the register sheets from **the file stored with the run** (SHA-256 and the same package guard are verified), never from the caller; and the database verifies the fingerprint again. 409 if the file is not stored or does not match the run.
  - Mapping and normalization have **one source:** the mapping files were moved from `tools/master-import/register-maps/` to `apps/api/src/master-import/register-maps/` (copied with the build), and the `fill-templates.py` tool and the API read them together. Automatic normalization only: spaces, site codes, dates and numbers written as text, list letter case, and N/A, Pending, and Cancelled in a date or number cell become empty, and ambiguous dd/mm is read day-first and mentioned in `register_notes`.
  - **Personal columns are never read** (owner, contact, phone, email; Q469), and the database deletes them a second time.
- **Batches:** Each sheet becomes a register batch in the same `group_id` (source `master_import`, and the historical load tag), after the Master sheet batches, and is submitted in parts if large (0075), and in the background with the large application (0086; the read rows are saved in `mi_apply_jobs.registers` and erased when the run ends).
  - A row the register does not read becomes an error row in its batch (for example a site code that does not exist in the system); a missing or unreadable sheet is mentioned in `outcome.skipped` with the reason; and nothing stops the application. The Risk Register is not linked to a site and its key is Risk ID.
  - As-Built: the TE configuration columns are the TE part of the record (`const:te_part` in the mapping, and the key is Site ID and Record Type); the tool also supported this conversion.
- **Direct approval of the register row** (`hda_approve_record`): the same final-approval effects as in `reg_complete`: level executors, an `approve` step with the note "historical load: approved directly (admin override)", the effective version, the written table (`reg_apply`), and the register-specific approval effects (triggers, Change Control feeds for RF, Acquisition, As-Built, and Risks, and Optical Fiber/C3 synchronization).
  - The tag `register_records.historical_direct_approved` (with the batch and time), an audit line for each record `register_record_historical_direct_approval` (`is_admin_override`, and the load reason), and no notifications. The tag appears in the record data (`RegisterRecord.historical_direct_approved`).
- **Result:** `outcome.registers` and `register_notes`, and for each batch `kind`, `sheet`, `rows`, and `skipped` (rows that change nothing) with `approved` and `errors`.
- **Screen:** In the application window, under the historical load option, a checkbox "Also load the register sheets (RF & Design, Acquisition, Permission Log, PR-PO, Grid Power, Optical Fiber, As-Built, Risk Register)" with a note; and after application a "What the application entered" table with the batches, their counts, and the skipped sheets. The texts are in Arabic and English.

### Changed
- `hw_guard_batch` and `hw_mark_batch` were redefined (0073: accepting a register batch tag from Master import), and `hda_batch_ok` (0092), `reg_link_task` and `reg_notify` (0019), `fa_after` (0076), `imp_submit_register_rows` and `imp_submit_register_finish` (0075), and `mi_apply_run` (a new signature with seven arguments; the old one is a wrapper for it) and `mi_apply_step` (0092). No change outside the places marked 0093.
- Contract 0.15.11, and the copy `db/sql/092_historical_registers.sql` matching the migration.

### Security
- **No weakening of any security function:** `reg_require_actor`, eligibility, and permissions were not changed. Direct approval is an independent internal function not granted to `pmis_app`, and is called only from the register rows submitter for a batch carrying the tag that only `mi_apply_run` sets; and the stored rows are re-verified (`hda_batch_ok`) at each approval.
- The `hda_guard_record` trigger rejects writing the record tag except from the `pmis_definer` role with the transaction mark for this specific record, and removes the tag (with audit) if the record leaves the approved state.
- The only new gate for `pmis_app`: `mi_apply_run(..., p_registers)`. No new right on the tables (`db/sql/app_grants.sql`: a comment line). New security cases `C14_historical_registers.sql`, and RB-62 and HW-61 were updated to include the new gate.

### Open
- **Acquisition data:** The register rules reject "Contract Sign-off Date" without Selected = Yes, and Selected = Yes without Selection Date, and the latter column does not exist in the owner's file (Q468). Such rows will be error rows; the owner decides whether the data is completed or the mapping is amended.
- **Optical Fiber:** Approving an Optical Fiber record requires an approved Optical Fiber purchase request or an emergency exception (Q150); Optical Fiber rows without that will be error rows.
- Does the owner want historical records linked to their source tasks when Master does not carry the task date? The current decision: no linking in the historical load.

---

## 2026-11-12 (134): Approving the Master historical load directly without the second level (migration 0092, contract 0.15.11)

### Decisions
- **Owner decision (2026-11-12) "Direct approval":** The owner wants to load the real Master history through "Master import and comparison" and see the results in the system without any approval or gate holding anything.
  - Locks and gates are already open for the historical load (0085 / 0086), and documents are exempted (0073).
  - What remained: every task with an actual date was submitted and waited for the second level. The new option approves it immediately as an administrative override, without the second-level stage.
  - **For the historical load only:** system administrator, additional verification, the historical load window open, and a reason (the same checks as `hw_mark_authorize`). All normal work remains the first level then the second.

### Added
- **API:** `POST /master-import/runs/{run_id}/apply` accepts `historical_load: { reason, approve_directly }` (default false = exactly the previous behaviour).
  - The field exists only inside `historical_load` (outside it 422), for submission mode only (draft 422), and for the system administrator only (others 403).
- **What happens to each submitted row (with an actual date):** it is approved immediately with the same effects as final approval:
  - The status "approved", the approval date, a workflow `approve` step with the note "historical load: approved directly (admin override)", and the level executors.
  - Closing SLA, opening successor tasks, and recalculating milestones and gates (the current triggers and `calc_refresh_site`). Documents as the historical load exemption treats them.
  - Rows without an actual date remain saved as they were; and a rejected row remains its own row error.
  - Batches and their rows appear "approved", and the batch is closed.
- **Tag:** A new column `task_instances.historical_direct_approved` (with the batch and time), an audit line for each task `task_historical_direct_approval` (`is_admin_override`, and the load reason), and an "administrative override" badge in the task and the tasks table.
  - The tag is removed (with audit) if the task leaves the approved state, so its next approval is normal.
- **Indicators:** Counted within `override_flagged_count` and in the new counter `historical_direct_flagged_count`; treated like other overrides in the SLA and on-time indicators and factors D and F in the health indicator.
  - **Not excluded** from the completion percentage, Project Status, milestones, or site status, because the column is not `admin_override` (which hides the task from Project Status and freezes the calculated milestone).
- **Background:** The option works in in-request application, in large background application (0086, the choice is saved in `mi_apply_jobs.approve_directly`), and in batched submission (0075, read from the batch row `import_batches.historical_direct_approve`). The choice is never taken from the caller at batch time.
- **Screen:** In the application window, a checkbox "Approve directly (no L2) — admin override" appears only when the historical load option is enabled, with a short warning. The texts are in Arabic and English.

### Changed
- `mi_apply_run` and `mi_apply_step` (0086), `imp_submit_stream_rows` (0085), `imp_submit_stream_finish` (0075), and `dash_build_tasks` and `dash_core` (0085) were redefined; no change outside the places marked 0092.
- Contract 0.15.11: `MasterImportApplyRequest.historical_load.approve_directly`, `TaskSummary.historical_direct_approved`, `KpiMeta.historical_direct_flagged_count`, and `MasterImportOutcome.approve_directly` and `batches[].approved`.

### Security
- **No weakening of any security function:** `wf_require_actor`, eligibility, and permissions were not changed, and there is no general session variable bypassing them. Direct approval is an independent internal function (`hda_approve_task`) not granted to `pmis_app`, and is called only from the rows submitter for a batch carrying the tag.
- **The tag is set only by `mi_apply_run`** (via `hda_mark_batches`) on the just-prepared Master historical load batches, and the stored rows are verified only at each write and each approval: the source is `master_import`, marked historical by the same recorded system administrator, and the window is open now.
- **Guarding:** The `hda_guard_batch` and `hda_guard_task` triggers reject writing the tag except from the `pmis_definer` role with the transaction mark that the function sets for this specific batch or task (pattern 0085), and the batch tag does not change after it is set.
- No new right on the tables for `pmis_app`.

- **No notifications for already-approved tasks:** Submitting a task that is directly approved after it does not send "task assigned" to the second-level holder or "no holder" to system administrators; that would have meant thousands of notifications in loading 469 sites.
  - `wf_notify` skips the notification only if the task combines two conditions: it is the task the submitter marked, and it has a row in a batch tagged for direct approval whose approval is still entitled (`hda_batch_ok`).
  - A mark set anywhere else does not hide a notification, and the test verifies that.

### Open
- Nothing.

---

## 2026-11-12 (133): Inviting a new user by email with specifying the role and attributes at invitation time (migration 0091)

### Decisions
- **Owner decision 2026-11-12 (decision 5):** The administrator (system administrator or a delegate holding `users.create` for all areas) invites a new person by email, and specifies at invitation time: the roles (permission level, team, areas, units, profiles, and time validity), department, direct manager, groups, and enforcing two-step verification. The person receives a link that works once, with which they choose their password and the account is created with everything chosen in one step. Nothing exists in the system before acceptance.
- **No one invites with wider permissions than their own:** The same assignment ceilings apply (no administrative level or privileged role except for the system administrator, and no areas, units, profiles, or expiry date outside what the inviter holds), and they are checked at invitation time and at each resend, and at acceptance the link is closed if its sender lost their account or permission.
- Two-step verification: the invitation never carries an enrolment code; the account is created enforced and unenrolled and the administrator hands over the code later as usual.

### Added
- Migration 0091 (and its mirror `db/sql/090`): the `user_invitations` table (no direct permission for pmis_app, and the code is saved as a SHA-256 fingerprint only and erased at acceptance, cancellation, or expiry) and the `inv_*` functions.
- Contract: `POST/GET /users/invitations`, `POST /users/invitations/{id}/resend` and `/revoke`, the public paths `GET /invitations/{token}` and `POST /invitations/{token}/accept`, and the error code `invitation_invalid`. The default duration is 72 hours (the `invitations.expiry_hours` setting).
- Interface: an "Invite by email" button in Users and Roles, an "Invitations" tab (resend and cancel), and the public acceptance page `/invite/:token`, in English and Arabic, with MSW mocking.

### Security
- The public paths are without a session, rate-limited per address like login (failures only), and every non-working link (unknown, used, cancelled, expired, or malformed) gives the same 404 `invitation_invalid` response with the same text. The message is classified sensitive so the link reaches no log.
- An invitation granting an administrative level or a privileged role or group needs renewed verification (step-up) and only the system administrator stands behind it.

### Open
- The invitation carries the explicitly named profiles; the interface chooses the role's default profile when none is chosen.

## 2026-11-12 (130): Direct editing by the system administrator of site data and task dates (migration 0088, contract 0.15.7)

### Decisions
- **Owner decision 2026-11-12 (2):** The system administrator (not the delegate) edits any field in the site (Arabic and English name, coordinates, area and cluster, scenario, scope flags, custom fields) and any date in the task immediately, with a reason and re-authentication, with a before-and-after audit log, an "administrative override" badge, and the possibility of undo. The site code does not change. Non-administrators remain on the change proposal path (Change Control).

### Added
- `POST /sites/{site_id}/admin-edits` and `GET /sites/{site_id}/admin-edits`, `POST /tasks/{task_id}/overrides` (type `edit_date`), and `POST /overrides/{override_id}/revert` for tasks and sites.
- Interface: an "Edit (administrator)" form on the site page, "Edit date" with undo in the task drawer, the override badge, Arabic and English translation, and MSW mocking.

### Changed
- `TaskDetail.overrides` and `can_override`, and `SiteDetail.admin_edits`, `admin_override_active`, and `can_admin_edit`. The edited task is tagged an administrative override so it is excluded from the SLA and on-time indicators when `exclude_overrides` is enabled.

### Security
- System administrator only (403 for others), the reason is mandatory (422), re-authentication is mandatory (401), and undo is rejected (409) if the field changed after the override.

### Open
- Override types other than `edit_date` return 422 `not_supported` until they are built.

---
## 2026-11-12 (132): The workflow editor inside the system (migration 0090, contract 0.15.10)

### Decisions
- **Owner decision 4 (2026-11-12):** Task definitions, predecessor tasks, phases, milestones, gates, and versions are edited from the system itself (Settings > Workflow) instead of code. No change to the existing rules (B8, B9, and the "sites do not change their version silently" rule); this is their implementation.

### Added
- **Database (0090):** `admin_wf_*` functions (SECURITY DEFINER) to create a draft, add a task inside a milestone, edit the Arabic/English name, counting, and deactivation, reorder, replace predecessor tasks (with cycle rejection), light editing of milestones and gates, publishing with verification, and site migration preview and its log. Version ETag (`row_version`), structural freeze (B9), and Master impact confirmation during parallel operation. Fix: a default value for `matrix_cells.updated_at` so copying the version to a draft succeeds.
- **API:** `GET/POST /workflow/versions`, `GET /workflow/versions/{v}`, `POST .../publish`, `PATCH .../milestones/{code}` and `.../gates/{code}`, `POST .../migration-preview`, `GET /workflow/site-migrations`, `GET /settings/task-definitions`, and new paths: `POST .../tasks`, `PATCH .../tasks/{task_code}`, `PUT .../tasks/{task_code}/predecessors`, `PUT .../milestones/{code}/task-order`.
- **Interface:** The Settings > Workflow page: version list, draft editor (task table per milestone), multi-select for predecessor tasks with cycle error display, light editing of milestones and gates, publishing with the typed confirmation `v<number>`. Arabic and English (RTL-safe) and MSW.
- **Tests:** `test/workflow-editor.test.ts` (16 tests) and an interface test `workflowEditor.test.tsx`.

### Security
- System administrator or a delegate with permission for all areas only (403 for others), a mandatory reason, a verification step (step-up) on every write, typed confirmation for publishing, and audit with before/after values for each change.

### Open
- `PUT /workflow/versions/{version}` (structure replacement), implementing site migration `POST .../migrations` and undoing it, and their interface: not yet built (preview and log are ready in the API without a user interface).
- The draft copy function (0008) copies retired matrix cells (`retired_at`) as if effective: to be reviewed in follow-up.

## 2026-11-12 (131): Permanently deleting a user with freeing the identifiers (migration 0089, contract 0.15.6)

---

## 2026-11-12 (129): The system administrator approving an upload batch as is (migration 0087, contract 0.15.7)

### Decisions
- **Owner decision 1 (2026-11-12):** The system administrator can approve all open rows in a task template upload batch at once, regardless of the second-level holder, with a mandatory reason and additional verification (step-up). Incomplete rows (actual date, document, or required value) are approved with what they contain and tagged "incomplete" and "administrator override", and the gaps remain visible in `site_data_gaps`. Uploaders remain on the usual path.

### Added
- The `admin_approve` action on `POST /import-batches/{id}/decisions` (scope all only), and the fields `outcome.incomplete`, `counts.admin_approved`, and `counts.incomplete`.
- Migration 0087: the columns `admin_approved_as_is`, `incomplete`, and `incomplete_reasons` in `task_instances`, columns in `import_batch_rows`, the `imp_admin_*` and `aap_*` functions, and running large batches in the background.
- An "Approve all as is" button and the reason dialog on the batch review screen for the system administrator (EN/AR), and MSW mocking.

### Changed
- "Save as draft / planning" batches accept approval as is (their rows without an actual date are the incomplete rows). New site and register batches do not enter.

### Security
- System administrator only (403 `action_forbidden` for others, and not delegated), step-up (401), and a reason of at least 3 characters. Audit for each task (`task_admin_approved_as_is`) and each batch (`import_batch_admin_approve`), and the task is counted as an override in the performance indicators. The flags are removed if the task leaves the "approved" state.

### Open
- A web test for the button interface has not yet been added.

---

## ## 2026-11-12 (131): Permanently deleting a user with freeing the identifiers (migration 0089, contract 0.15.6)

### Decisions
- **Owner decision 3 (2026-11-12):** Permanent deletion of a soft-deleted user only, for the system administrator only, with a reason, an additional verification step (step-up), and typed confirmation (employee number or email). The three data items (email, employee number, and phone) are freed so a **new** account can be created with the same data.
- **Amending decision B14:** The phrase "no permanent deletion ever" became "no deletion of the row": the user row remains as a witness (tombstone) and no DELETE is executed on it, so all previous entries, the audit log, and the task steps log remain attributed to their owner by name. Only the B14 line in `owner-answers-2026-11-04.md` was amended.

### Added
- **Database (0089):** The columns `purged_at`, `purged_by`, `purge_reason`, and `purged_identifiers` (masked values for audit only) in `users`, the `idm_purge_user` function (SECURITY DEFINER), and constraints preventing identifiers remaining in a terminated row. A matching copy in `db/sql/088`.
- **API:** `POST /users/{user_id}/purge` (`purgeUser`). It terminates sessions, login data, and 2FA, removes memberships, ends assignments, cancels delegations, and unlinks subordinates. The terminated user does not appear in any list, returns 404, and cannot be restored.
- **Restore conflict check:** `GET /users/deleted` calculates `can_restore` and `restore_blocked_reason` against all other accounts (email, employee number, or phone in use), and `idm_restore_user` prevents restoration on conflict.
- **Interface:** A "Permanent deletion" button in the deleted tab for the system administrator, with a typed confirmation box and warning, and Arabic and English (RTL-safe) and MSW.
- **Tests:** `test/user-purge.test.ts` (9 tests).

### Security
- System administrator only (a `users.delete` delegate is rejected 403), the reason and step-up are mandatory, no self-deletion, and the last active administrator guard works.
- Audit records email and phone masked, and the employee number as it is.

### Open
- The staff registry is not yet built in code: when it is built, it must consider the freed employee number available for relinking to a new account.
- There is no undo for permanent deletion by design; a new account is created instead.

## 2026-11-11 (128): The large Master application works in the background, and opening site locks is faster (migration 0086, contract 0.15.5)

### Changed
- **Owner report:** Applying "Master import and comparison" with the historical load option on 469 sites returned 504.
- **Cause (measured):** On 470 synthetic sites with all their tasks, application took 405 seconds inside the request, and the request limit is 30 seconds.
  - Most of the time was in opening site locks: `swl_apply` (0085) opens the site's tasks one by one, and each update recalculates the whole site (SLA hours for each open task), that is 56 times for one site.
  - The same loop was working in bulk lock toggling, in relocking, and in every new site created "open".
- **Fix:**
  1. `swl_apply` opens the site's tasks (or relocks them) in one command, so the site is calculated once. The same tasks, the same saved lock reason, the same code order, and the same audit line. On 100 sites the time fell from 88 seconds to 13 seconds, and relocking 470 sites takes about 5 seconds.
  2. A file with more sites than `imports.async_rows` (default 50) is applied in the background:
     - The request performs all checks as they were: permission, version, status, mode and reason, additional verification, the historical load option and its window, and that the file was not applied before.
     - Then it answers 202 and the round is in the new state "applying" (`applying`).
     - The application itself (`mi_apply_run`) is executed in one independent transaction in the same person's name: all or nothing as in the request, then large batches are submitted in the background as in 0075.
     - On 470 sites: the request 32 milliseconds, and background application about 70 seconds.
  3. If background application is rejected (the historical load window closed, or additional verification expired before the run started):
     - Nothing changes, the round returns to "preview" with the error message, and the file can be applied again.
     - The rejection is recorded in the audit (`master_import.apply_failed`) and in the system log.
  4. A second application during the run answers 409 `upload_processing`. The resume task resumes pending applications after the service restarts.
- **Screen:** The round page shows "Applying N sites in the background…" and reads the round every 3 seconds until the result appears. The texts are in Arabic and English.

### Security
- **The `mi_apply_jobs` table:**
  - Row security is enabled and enforced, and there is no policy on it.
  - `pmis_app` has no right on it, and writing to it is through `pmis_definer` functions only.
- **Functions available to the application:** `pmis_app` is granted the background run gates only: `mi_apply_step`, `mi_apply_pending`, `mi_apply_abandon`, and `mi_run_applying_json`. `mi_apply_fail` remains internal.
- **Who completes the run:** Only the person who requested it completes it, under a new signed context.
- **Additional verification:** It is what the database verified at request time, and the run accepts nothing else.

### Open
- Nothing.

---

## 2026-11-11 (127): The backup installer does not close the system data folder

### Changed
- **Owner report:** The system log now mentions the cause: `EACCES` on `mkdir` in `/var/lib/gsdn-pmis/files/imports/2026/11`, then `namei -l` showed that `/var/lib/gsdn-pmis` is owned by `postgres` with permissions 0750.
- **Cause:** `install-db-backup.sh` made this folder owned by `postgres` to put the backup check status file in it. It runs after the main installer, so it undoes the PR #117 fix at every update, and the API service cannot access the document store.
- **Fix:**
  - `/var/lib/gsdn-pmis` remains for root with permissions 0755, and the installer restores this state if it finds the old version.
  - The check status file is now in its own folder `/var/lib/gsdn-pmis/db-backup/` for `postgres` with permissions 0750, and the old file is moved to it if it exists.
  - `DB_CHECK_STATE` is updated in `db-backup.env` and `db-common.sh`.
- **Application:** Applied with `update.sh` because the installer reruns `install-db-backup.sh` when backup is installed.

---

## 2026-11-10 (126): The system log mentions the cause of the unexpected error

### Changed
- **Owner request:** The "unexpected_error" line in the system log mentioned the word "Error" only, so the owner needed the service log on the server to know the cause.
- **Fix:** The line now saves according to the error type:
  - Operating system error: its code (such as `EACCES`), the operation (such as `mkdir`), and the path. An example is a folder in the document store that the service cannot write to.
  - Database error: the Prisma code.
- **What is not saved:** The free text of other errors, as it was, because it may quote values.
- **Test:** `test/problem-filter-syslog.test.ts`.

---

## 2026-11-10 (125): Historical data without locks, per-site workflow locks, and each site's status despite missing data (migration 0085)

### Decisions
- **Owner request (2026-11-10):** "Accept all historical data as it is and do not lock it. And make an option: when I add a new site manually in the future I can restrict the phases and lock them". And on the same day: "I want to see the status of all sites even if the uploaded Excel file has missing data".
- The technical decision "Decided 2026-11-10: historical data without locks; per-site workflow locks" in `docs/spec/technical-decisions-2026-11-04.md`:
  - **A per-site "workflow locks" setting** (`sites.workflow_locks`, default enabled = everything as it was). When it is off (an "open" site), the task is not held by its predecessors or by a closed gate, and dates are entered in any order manually, by templates, and by Master import. Two-level L1/L2 approval, holders, permissions, additional verification, audit, value validation, and mandatory documents remain (governed by the 0073 exemption alone). Gates and milestones remain calculated from dates; only prevention stops.
  - **Bypass mark:** A task approved in an open site that a predecessor or gate would have held is marked `lock_bypassed` with the lock reason (`predecessor_open:...` or `gate_closed:...`), appears with an "administrative override" badge, and is treated as an override in the indicators (excluded from SLA and on-time with `dashboard.exclude_overrides`, and counted in `override_flagged_count` and in the new `lock_bypass_flagged_count`). The mark is removed if the task leaves the approved state.
  - **Who changes it:** The system administrator, or the holder of the delegated "unlock" permission (`overrides.unlock` administer) for the site's area, with a reason and additional verification, with audit for each site (`site_workflow_locks_set` before/after). For one site or several sites with one reason (selection, or all sites of a Master import run or batch). No direct writing: the protection trigger rejects any other writer. Relocking relocks the tasks that the toggle opened and have not yet been touched.
  - **Historical load:** The "historical load" option (0073) in Master import application and in path template upload first opens the locks of all the file's sites (audit for each site with the load reason), so no row is held for a predecessor or gate.
  - **Missing data in the historical load:** An empty cell is never an error and does not erase a value. Values the workflow requires became warnings: without an actual date the row's values are saved and the task is not submitted (`missing_actual_date`), without an actual start date the task starts on its actual date (`missing_actual_start`), a predecessor without a date (`missing_predecessor_date`), and an approved or not-applicable task cell is not read. Invalid values (unknown site, unreadable date or number, value outside the list) remain errors for their cell only.
  - **New sites:** The manual site form and the New sites template (a new "Workflow Locks" column: Locked / Open) take the field; the default is locked. "Open" needs the toggle permission at L2 approval, and is audited with site creation.

### Added
- Migration 0085 (and its matching copy `db/sql/084_site_workflow_locks.sql`): the columns `sites.workflow_locks` (and who, when, and why) and `task_instances.lock_bypassed` / `lock_bypass_reason` / `lock_bypass_pending`, the `site_workflow_locks_set` function, opening sites in the historical load, the bypass decision trigger at approval, the two protection triggers, and `site_data_gaps` (missing data: a task without an actual date whose successor has a date, and a site without a delivery scenario).
- Contract 0.15.4: `PUT /sites/{site_id}/workflow-locks`, `POST /sites/workflow-locks`, `GET /master-import/runs/{run_id}/sites`, `GET /import-batches/{batch_id}/sites` (the status of each site from the file: general status, current path and milestone, completed of total, locks, warnings and errors and missing data, with `gaps=only`); the fields `SiteListItem.workflow_locks` and `data_gaps`, `SiteDetail.workflow_locks_info` and `data_gap_items`, `TaskSummary.lock_bypassed` and `lock_bypass_reason`, `KpiMeta.lock_bypass_flagged_count`, `SiteDraftInput.workflow_locks`, and the two `GET /sites` filters `workflow_locks` and `data_gaps`.
- Interface (EN/AR, RTL): a "Locks: enabled / off" badge in the site page header with the toggle button (reason and additional verification) for whoever holds the permission; a "Workflow locks" column and its filter, a "Missing data" quick filter, and a bulk action in SITE 360; a "Missing data" badge in the list and site page; a "Workflow locks" field in the new site form; a "Sites of this import" panel on the Master import run page and the path batch page with "Relock all these sites"; an explanation in the historical load option that it opens the file sites' locks.

### Security
- `pmis_app` holds no new right on the tables, and no UPDATE right on the new columns (`app_grants.sql` excludes them). All new functions are SECURITY DEFINER (except the two protection triggers) with owner `pmis_definer` and `search_path = pg_catalog, public, pg_temp` and without PUBLIC; the only gates: `site_workflow_locks_set`, `swl_can_manage`, `site_data_gaps`, and `site_data_gap_count`.
- Database security cases `C13_site_workflow_locks.sql` (22 cases): direct writing is rejected for pmis_app and for an administrator session, and the function rejects the non-administrator, the area-limited delegate, the forged session, and the absence of additional verification or reason.

### Open
- The "gate closed" reason is decided at approval: a task opened systematically whose gate later closed (Q81) in an open site is also marked.
- The missing-data rule is preliminary (a task whose successor has a date, and the delivery scenario); other required values can be added without changing the contract.

---

## 2026-11-10 (124): The installer makes the system data folder traversable for the service user

### Changed
- **Owner report (service log):** "Master import and comparison" kept failing with the error `EACCES: permission denied, mkdir '/var/lib/gsdn-pmis/files/imports/2026/11'`, although the `files` folder itself is owned by the service user and empty.
  - **Cause:** On this server the root account creates its own folders private (umask 077), so the parent folder `/var/lib/gsdn-pmis` became permissions 0700 for root, and the service user could not traverse it. It is the same case that appeared in the backup folder before.
  - **Fix:** The installer creates the documents and anchors folders with umask 022, and makes `/var/lib/gsdn-pmis` permissions 0755 for root. This folder contains only the service folders, each of them 0700 or 0750 and owned by the service user.
  - **Verification:** The installer checks that the service user can write in the folder, otherwise it stops with a clear message.
  - **Application:** The fix runs automatically with `update.sh`.

---

## 2026-11-10 (123): Fixing large file upload in the background, and document folder permissions (migration 0084)

### Changed
- **Owner report (service log):** Processing a large upload of one template (one batch: new sites, register, or path) in the background failed with the error `42702 column reference "kind" is ambiguous`. The cause is that a variable in `imp_upload_step` (migration 0083) carries the name of a column in `import_uploads`. Migration **0084** redefines the function with the variable named `v_kind`, without any other change. A large "new sites" upload test was added that reproduces the error then passes.
- **Owner report:** "Master import and comparison" failed with the error `EACCES: permission denied, mkdir '/var/lib/gsdn-pmis/files/imports/2026/11'`. A folder inside the document store was not owned by the service user. `update.sh` now returns to `gsdn-pmis` the ownership of everything in the `STORAGE_DIR` folder that it does not own, without following links, without changing permissions, and without touching what is outside the folder.

---

## 2026-11-09 (122): Large template uploads are checked in the background, and speeding up Master file checking

### Decisions
- Owner report (2026-11-09): Uploading the "Master (all sheets)" template (TPL-MASTER version 61, about 469 sites) returned "Something went wrong" (500); the server log: the request transaction ended after 133 seconds and the limit is 30 seconds. On the same day, uploading the original Master (about 1 megabyte) on the "Matching" screen returned the same error.
- The technical decision "Decided 2026-11-09: big template uploads staged in the background" in `docs/spec/technical-decisions-2026-11-04.md`: every upload with data rows more than four times the `imports.async_rows` setting (that is 200 rows by default; the same setting for background submission and decision since 0074 and 0075) is checked in the background part by part, and what is below that remains immediate as it was, by the same mechanism (`ImportJobsService`) not a second mechanism. The same applies to original Master comparison.
- Master import application remains in the request: it became about 6 seconds for 470 sites after the fix (it was 87 seconds), and its large batches are submitted in the background as in 0075.

### Changed
- **Measurement (synthetic data, 470 sites with all their tasks):** Uploading TPL-MASTER with all sheets (34,077 cells) took 98.1 seconds, of which 96.7 seconds in the database and 1.4 seconds in reading the file. The cause: the staging functions built a JSON array by adding row after row, so the whole array is copied at each row (quadratic time: 74 seconds in `imp_insert_task_batch` alone). After the fix: **10.6 to 11.2 seconds**. Master import application: **87.1 ← 6.1 seconds**. Original Master comparison (470 rows, 187 columns): **7.8 ← 6.8 seconds**.
- Migration 0083 (and its matching copy `db/sql/082_import_upload_async.sql`): the same functions after splitting them into "checks before rows", "rows", and "end", and the old function combines them giving exactly the same result (batches, rows, errors, warnings and their order, and audit rows; an API test compares the same upload in the request and in the background row by row).
- Contract 0.15.3: `POST /import-batches` answers 202 with the state `parsing` and `progress` (file rows, checked of them, parts, percentage) for the large file, and `GET /import-batches/{id}` answers the upload then the batches it produced; `POST /master-import/runs` answers 202 with the state `staging` and `staging` for the large file; the new error code `upload_processing` (409).

### Added
- Interface: the upload window closes immediately and moves to the batch page which shows "Checking the file: X% (N of M rows, part P of Q)" from the real progress, then opens the batch or shows the Master file part batches with the alerts. A "Stop checking" button for the upload owner. The "Matching" page shows the comparison bar and hides "Apply" until it ends. In Arabic and English and right-to-left. MSW mocks (a file with a name containing `bigmaster469`).

### Security
- The request checks everything before anything is stored: import permission, the file guard (`guardXlsx`), the `_tpl` sheet, version and header rows, the historical load option, then the staging checks before rows.
- The read rows are saved in `import_uploads` with no permission for `pmis_app` (`app_grants.sql` withdraws it), and are erased at the end of checking; only its owner sees, follows, or stops the upload; a session without a signed person does nothing. Each step is in an independent transaction with a new signed context for the same person.
- The new functions are SECURITY DEFINER, their owner is `pmis_definer`, and `search_path = pg_catalog, public, pg_temp`, withdrawn from PUBLIC, and what is allowed for `pmis_app` is execution only. Database security cases in `tests/db-security/cases/C12_async_staging.sql`.

### Open
- One very large part (2,000 rows for a register or new sites file) is staged in one transaction (about 20 seconds of the 120-second step limit). The production server is about 1.4 times slower than the test server.

---

## 2026-11-09 (121): The "System log" screen under "Registers and monitoring"

### Added
- Owner request (2026-11-09): a new "System log" screen (`/admin/logs/system`) to read the reason for rejecting a template upload and other server errors and warnings. Columns: time in Tripoli time, level (badge), source, message, user with employee number, request identifier (and path and number optionally from the columns list). Filters: level, source, period, and searching in the message text or by request identifier, with removable badges, saved views, column control, "Load more", and CSV export of the current view from the browser. In Arabic and English, right-to-left, light and dark.
- Clicking a row opens a side panel with the full message and the saved context (`load_error`, `reason`, `detail`, file name and size ...) as a key/value list, and nested values in formatted JSON, with a "Copy" button that copies the whole row.
- A "System log" item in the side menu within "Registers and monitoring" immediately after "Security log" (the key `logs.system`).
- Migration 0082 (and its matching copy `db/sql/081_nav_system_log.sql`): adding `logs.system` to `nav_item_catalogue` (without duplication), so saving the menu order remains possible; and the order saved before it shows the screen at the end of the "Registers" heading automatically.

### Changed
- Contract 0.15.2: `GET /system-log` documented as built (the permission, searching in the message or by request identifier, and `from` inclusive and `to` exclusive); `SystemLogEntry.source` is open text instead of a list that does not match the actual sources (`mail`, `master-import`, `storage` ...); `SavedViewScreenKey` accepts `system-log`. No change in the service.

### Security
- The screen and item are for the system administrator or whoever holds `view` on `admin.system_log` only, which is the same API rule (403 for others). Context is always displayed as text and never interpreted as HTML.
- The screen's saved views are linked to the `admin.system_log` unit (`sv_screen_module` in 0082), so a shared view reaches only whoever has the right to read the system log. Decision details in `docs/spec/technical-decisions-2026-11-04.md` under "Decided 2026-11-09: System Log screen".

---

## 2026-11-09 (120): Accepting Excel files saved from other programs (SpreadsheetML with the x: prefix)

### Changed
- **Owner report:** The "Master (all sheets)" template was rejected, and the system log mentions the cause `Cannot read properties of undefined (reading 'sheets')`. The error was reproduced: the file was written by a program other than desktop Excel (such as OpenXML SDK tools) with prefixed elements (`<x:workbook xmlns:x="…">`). This is valid XML, but the template reader and the Master reader search for names without a prefix.
- **Fix:** `normalizeSpreadsheetPrefixes` rewrites the prefixed `xl/*.xml` parts to the form Excel itself writes, and changes nothing else. It works after the security check (`guardXlsx`) only.
  - **Template upload:** Reading is attempted a second time after normalization.
  - **Master import:** The file is normalized before reading.
- Tests in `test/xlsx-unreadable.test.ts`: reproducing the error, then reading after normalization with sheets and values, and leaving the normal file unchanged.

---

## 2026-11-09 (119): Ordering the side menu by drag and drop, and new main and sub headings

### Decisions
- Owner request (2026-11-09): changing the side menu order and moving items by drag and drop, and adding new main and sub headings from the main screen. The technical decision is detailed in `docs/spec/technical-decisions-2026-11-04.md` under "Decided 2026-11-09: editable side menu".
- One shared order for all users, edited by the system administrator or a delegate holding `settings` editing for all areas (editing settings = an administrative action). Each user sees only the screens allowed to them: the permissions and units filter did not change and is applied after ordering, and a heading all of whose screens are hidden from the user is hidden from them. Favourites and recent items are personal and remain as they are above the headings.
- There are no fixed items in the current menu: "My work", "Inbox", "Approvals", the follow-up dashboard, and others are normal items in the "Work" heading and can be moved.
- Depth: main heading ← sub heading ← screens, with no deeper level. The items are the existing screens only, and a new link cannot be added, so paths and permissions remain in code. Each screen appears once; a new screen added by a later release appears automatically at the end of its default heading (or in "Other" if it was deleted), and the saved key for a screen that no longer exists is ignored.

### Added
- An "Edit menu" button (pencil) at the bottom of the side menu for whoever holds the permission only. In edit mode: drag and drop with mouse and touch (`@dnd-kit` with pinned versions), and with the keyboard on each item's handle (space to pick up, arrows to move, space to drop, Escape to cancel) with screen-reader announcements in Arabic and English; "Add main heading" and "Add sub heading" with mandatory English and Arabic names (1 to 60 characters) and an optional icon from the icon set; renaming and deletion (deleting a sub heading moves its screens to its main heading, deleting a main heading moves its content to "Other", and no screen is deleted).
- "Save" and "Return to the default order" require a reason and send If-Match; "Cancel" ignores the edits.
- Contract 0.15.1: `GET /settings/nav-layout` (for each logged-in user: the order or null for the default, the screen keys list, who edited and when, ETag, `can_edit`) and `PUT /settings/nav-layout` (403 for non-administrators and non-all-area delegates, 412 for an old version, 409 for the same order, 422 with field errors, and `layout: null` to return to the default).
- Migration 0081 (and its copy `db/sql/080_nav_layout.sql`): the `nav.layout` setting, the `nav_item_catalogue` table for screen keys (for verification only), and the two functions `nav_layout_json` and `admin_set_nav_layout` which verify the tree and record in the audit log `nav_layout_update` / `nav_layout_reset` with the before and after values.

### Security
- The functions are SECURITY DEFINER with owner `pmis_definer` and `search_path = pg_catalog, public, pg_temp`, and execution was withdrawn from PUBLIC; `pmis_app` has execution on the two functions only and reading the keys table without writing (`db/sql/app_grants.sql`).
- The `nav.layout` key is protected from direct writing like the 0072 and 0075 keys: insertion, updating with the old or new key (no renaming), and deletion are rejected even for the system administrator's own session. Security cases in `tests/db-security/cases/C11_nav_layout.sql`.

---

## 2026-11-09 (118): A clear message when the template file cannot be read

### Changed
- **Owner report:** Uploading the "Master (all sheets)" template was rejected with the general message "The file could not be read as an Excel workbook" without a cause. The file passed the security check but the Excel reader could not open it.
- The message now mentions the cause and the solution: a file saved in "Strict Open XML" format (save it in "Excel Workbook (*.xlsx)" format), or formulas copied between cells (paste values only), otherwise the general advice (paste values only and save in xlsx format).
- The system log saves the reader's technical cause in `load_error` (first line, 200 characters, without cell values) to diagnose any rejected file.
- Test `test/xlsx-unreadable.test.ts`.

---

## 2026-11-09 (117): Opening the car booking and financial custody registers in the interface

### Changed
- The "Car booking and dispatch" and "Financial custody" registers appeared in the menu then their page showed "This register is coming in a later phase", because the active registers list in the interface (`lib/registerForms.ts`) was not updated when they were added (migration 0076). They were added to it, so each opens like the other registers: list, manual entry, template, two-level approval, and export.
- The demo display data (`mocks/registersData.ts`) now contains the two registers' definitions with their basic fields, and the project manager in the demo data was given their view permission.

## 2026-11-08 (116): "Registers and entries" appearing for the administrator, the "Site 360" name in Arabic, and displaying tasks horizontally

### Changed
- The navigation list the server sends to the system administrator (and to whoever was fully delegated) did not include the register keys, so the "Registers and entries" menu and the "Dismantle" sub-menu did not appear to him. The eighteen register keys were added to `NAV_KEYS` in `me.service.ts`. The normal user was not affected: he sees each register on which he has a view permission, as he did.
- Verifying that "the actual date is not in the future" now compares with today's date in Tripoli (`cal_today()`) not the server date. Whoever entered today's date between midnight in Tripoli and midnight UTC had their entry rejected in registers and in task dates. Migration 0080 redefines `reg_clean_cell`, `reg_clean_data`, `wf_start`, and `wf_save_entry` with no other change.
- The site page displays phases and tasks horizontally by default, like a row in Excel: phases are consecutive headings, under each phase its task columns, and in each column the status and the planned and actual dates. Clicking any task opens its window as it did. The vertical display remains available with a "List" button, and each user's choice is saved in their browser (`components/TaskRow.tsx`).
- The main menu name in Arabic became "Site 360" instead of "SITE 360" in all Arabic interface texts, and in the Arabic path template names (migration 0079). The English name remains SITE 360.

## 2026-11-08 (115): The Workspace name in all files

### Changed
- The old name was replaced in all repository files (documents, references, changelog, design, installation and backup scripts, migrations texts, tests, agent definitions, and the CI file), and `design/GSDN_Workspace_Prototype_v2.html` and `docs/reference/GSDN_Workspace_Blueprint_v1.1.html` were renamed.
- No functional effect: service names and paths (`gsdn-pmis`), the `pmis/` folder, and database roles did not change, and migrations are tracked by their names not their content.

---

## 2026-11-08 (114): Cleanup and security

### Security
- AES-256-GCM decryption enforces a 16-byte tag length explicitly (`authTagLength`) in encrypting files and their keys and the two-factor secret, so a truncated tag is not accepted.

### Changed
- The Workspace name in exported Excel files, templates, the demo email message, the API run log, the verification code issuer in mocking, and tests.
- `HANDOVER.md`: the old list whose items were implemented was deleted, and the reference is the changelog.
- Dead code check: no unused files in the interface or the API.

---

## 2026-11-08 (113): Task members in the procurement template, document rule test, and MSW handlers

### Added
- **Q519 (migration 0078):** The approved procurement template TPL-PO now carries the members (engineers) column as text the engineer writes by hand: `1234:supervisor:lead; 5678:executor` (the 4-digit employee number, then the role, then `lead` optionally for the person in charge). The API reads the text at upload, converts the employee number to the user identifier, and writes it in `members`; an unknown number, wrong role, or wrong format gives an error on the row in the usual form. Downloading the template with pre-filling writes the members in the same format. A new template version was issued in the usual way, and the same file is in `db/sql/077_procurement_members_template.sql`.
- A real test instead of a source-check test: a conditional document with a rule on the custody amount is judged from the raw register data even when the reader does not see the amounts (masked).
- Web: MSW handlers for `GET /fleet/availability`, `GET /registers/procurement/records/{id}/readiness`, `POST .../extend`, and `POST .../top-up` (`mocks/handlers.fleet.ts`). The local `rk` conversion remained in `RegisterDrawer` because the current `schema.d.ts` does not yet know the two new register keys.

### Open
- Regenerating `schema.d.ts` from the contract to include `car_dispatcher` and `financial_advances` in `RegisterKey`, then deleting the `rk` conversion.

---

## 2026-11-08 (112): Workspace, SITE 360, and deferred task decisions

### Decisions
- **Q521:** The system name became **Workspace** instead of Workspace, in the interface, email messages, two-factor verification code, contract, and documents. Programmatic names (the `pmis/` folder, database roles, and service names) did not change.
- **Q522:** The main "Sites register" menu became **SITE 360**, its first item is "All sites", and its sub-sections are without the word "Register" (CW view: Civil Works, and TE view: Installation (TE)). The "Registers and entries" menu includes the remaining registers in full.
- **Q517:** Open questions without an answer are approved with their proposed default value, by delegation from the owner.
- **Q518:** Financial entry is for Finance alone; site engineers and custody holders do not enter financial data.
- **Q519:** Assignment engineers are entered manually or via the approved procurement template.
- **Q520:** MOB tasks on previous sites remain locked until the administrator opens them.

### Changed
- Migration 0077: the CW and TE view names and the SITE 360 template names (displayed names only, and it does not change a name the administrator edited).

---

## 2026-11-07 (111): Implementing assignments, Car Dispatcher, and financial custody (migration 0076, contract 0.15.0)

### Added
- **Migration 0076:** New scope values (Survey, Acquisition Visit, Inspection, Maintenance, Emergency) and an "Assignment" section in the procurement register (members, field work dates, car/custody required with the reason, derived readiness and its date, and open custodies after closure) without a column in Master export. Two new registers `car_dispatcher` and `financial_advances` with two levels and a matrix row of their own (empty in the seed), two permission units and a template, and two normal roles "Fleet Dispatcher" and "Finance Officer".
- **The `vehicle_reservations` table** with an EXCLUDE constraint (btree_gist): a car is not booked twice for overlapping dates (409 `vehicle_already_reserved`). Second-level approval of a procurement register with field work opens, in the same transaction and once, a draft booking (if a car was requested) and an individual draft custody for each member (if custody was requested). Derived readiness: approval without actual disbursement is not counted.
- **Amounts (Q512):** Hidden from non-Finance, the project manager, the custody holder, and their direct manager, in the register, search, and template. The custody holder does not approve their own expenses (403 `self_approval_forbidden`).
- **Tasks MOB-1, MOB-2, and MOB-5:** Not counted in a milestone or gate, without a document (Q515), an SLA deadline of 2 to 3 working days from procurement register approval (Q513), the first level is the procurement team and the second is the phase leader (Q514), and applicability as in A2, B2, and all scenarios (Q516). Fed with the readiness date via `register_task_sources`.
- **Contract 0.15.0:** `POST /registers/car_dispatcher/records/{id}/extend`, `POST /registers/financial_advances/records/{id}/top-up`, `GET /fleet/availability`, `GET /registers/procurement/records/{id}/readiness`, and the error code `vehicle_already_reserved`.
- **Tests:** `apps/api/test/assignments-fleet.test.ts` (overlap, linking rule, readiness, "not required" reason, custody holder, hiding amounts, milestones and gates unchanged).

### Open
- The payment proof file and expense receipt are two file-type fields; no slots were seeded for them in the document library, so the administrator adds them, and the rule does not yet require the file's existence.
- The external person in charge of MOB tasks is empty (the administrator specifies them). The Inspection, Maintenance, and Emergency scopes do not feed any MOB task by default. The new tasks for existing sites are locked until the administrator opens them or makes them not applicable.
- A custody top-up request requires the requester to be the first-level holder in the custody row; the custody holder alone cannot request it.

## 2026-11-07 (110): Assignments within procurement, Car Dispatcher, and financial custody

### Decisions
- **The product owner approved the plan** `docs/plans/2026-11-07-assignments-fleet-advances.md` (decisions Q495 to Q512).
- **No separate assignments register (Q504):** The procurement register is the assignment, for companies (purchase order or work order) and for internal teams (internal work order). The proposed "Work Assignment" register was dropped, and routing engines, the coordination layer, the new operations box, and additional approval levels for Finance were dropped, because the matrix, inbox, and L1 and L2 levels cover them.
- **Assignment (Q495 to Q505):** Entered and approved by the Procurement department, the project manager, and team heads within the procurement matrix row. Several engineers per assignment, each a supervisor or executor. Several cars are allowed. "Car not required" and "Custody not required" are allowed with a mandatory reason. Late work is extended with a child record or a new request is opened. The assignment may be closed with open custodies, and they are marked "open after work closure". The purchase order or work order with the B2 document is the proof. Field work without an order (Survey, Acquisition Visit, Inspection, Maintenance, and Emergency) are new scope values, internal execution, without a purchase request.
- **Tasks (Q506):** MOB-1 (phase 1), MOB-2 (phase 2 after B2), and MOB-5 (phase 5), not counted in any milestone or gate condition. Existing milestones, gates, weights, and SLA are unchanged, and a regression test proves that.
- **Car Dispatcher (Q507, Q510):** A new register separate from warehouse issue. One booking is opened at assignment approval and the dispatcher adds others. Each car has a home area, and booking outside it is allowed with a warning. No double booking of a car on overlapping dates (409 `vehicle_already_reserved`).
- **Financial custody (Q497, Q508 to Q512):** A new register. Custody is individual by default, and collective with one named custody holder. Disbursement is recorded by Finance L1 with payment proof and approved by Finance L2. Expenses are approved by Finance L2 and never approved by the custody holder. The balance is calculated (disbursed − approved − returned). The daily allowance is manual currently. Libyan dinar only. Amounts are visible to Finance, the project manager, the custody holder, and their team head only. The two registers are outside Master format export and each has an export button.
- **Readiness:** "Ready to move" means register approval, car booking (or it not being needed), and actually disbursing custody (or it not being needed), and approval without disbursement is not enough.

### Changed
- Specification files: `open-questions.md` (Q495 to Q512), `registers-and-streams.md` (section 3.3 and the two new sections 3.20 and 3.21), `stories-registers.md`, and `task-catalogue.csv` (MOB-1, MOB-2, and MOB-5). No change in code, database, or contract.

### Open
- Implementation has not started: migration 0076 and contract 0.15.0 are planned. The MOB task SLA deadline, the person-in-charge destination, documents, and scenarios are not yet specified (TBD and ASSUMPTION marks in the catalogue).

---

## 2026-11-06 (109): The sites map is the first card in the indicators dashboard

### Changed
- **Owner request:** The map card (OV-12) became the first card in the indicators dashboard, above the heading indicators (weighted progress and site status). No change in data or permissions; dashboard filters still narrow the map. A test verifies the order.

---

## 2026-11-05 (108): Register and stream batches and Master import application in the background, and the processing limit in settings (migration 0075, contract 0.14.6)

### Decisions
- **Owner request:** "Start processing register batches in the background too". Register template batches (Procurement, Grid Power, Optical Fiber, Permits and Safety, Warehouse, Quality, Issues, Risks, Change Control, Readiness and Delivery, As-Built, Meetings, RF and Design, Acquisition, Contractors...) and site register stream batches (TPL-SITE-DA, CW, TE, and CL, and the stream parts of TPL-MASTER) were submitted and decided inside the request, so a few hundred rows reach the 30-second request transaction limit.
- **Decision (technical officer):** The same mechanism built in 0074 for new site batches, with no second mechanism. Submitting a register or stream batch whose rows exceed `imports.async_rows`, or approving, reviewing, or returning it (all rows or selected) for more than this number, answers **202** and the batch is `processing` with progress. Cancellation remains inside the request. Below the limit remains 200 as it is.
- **Parts:** 50 rows for a register batch (about 0.9 seconds), 25 rows for a stream batch (about 0.8 seconds with document synchronization), and 25 for new sites as in 0074. Each part is an independent transaction (its limit 120 seconds) under a new signed context for the same person.
- **Master import application:** Staging remains in the request (about 6 milliseconds per task cell), and each staged batch exceeding the limit is submitted in the background in the same administrator's name, batch after batch. The answer is 202 and the run is `applied` with its progress.
- **Limit location:** The `imports.async_rows` setting (default 50, range 10 to 500) now has a field in Settings ← Import. The system administrator or a delegate with `settings` editing for all areas changes it, with a reason and If-Match, without step-up (the calendar confirmation rule in 0072).
- Details and measurements in `docs/spec/technical-decisions-2026-11-04.md` ("Decided 2026-11-05 (6)").

### Added
- **Migration 0075** (and its copy `db/sql/074_register_stream_async.sql`):
  - Splitting register batch submission and decision (0037 and 0041) and stream batch (0073 and 0051) into a "rows" part and an "ending" part (status, the single audit line, and notification). The synchronous functions are the same composition.
  - `imp_async_start` accepts register and stream batches (`imp_async_start_rs`), `imp_async_step` and `imp_async_close` dispatch according to batch type, and `imp_async_chunk_tasks` gives the API the next part's tasks to synchronize their documents.
  - The columns `n_held` and `n_saved` in `import_batch_jobs`, and the actions `approve`, `review`, and `reject`.
  - `mi_apply_run` (the same signatures) submits large batches in the background and reads the step-up end from the session record not from the caller, and `mi_run_progress_json` for run progress.
  - `imports_async_json`, `admin_set_imports_async_rows`, and triggers protecting the key from direct writing.
- **API:** `ImportJobsService` synchronizes the part tasks' documents inside the part transaction itself, and submits Master application batches one after another. `GET` and `PUT /settings/imports`. A 202 answer in `POST /master-import/runs/{run_id}/apply`.
- **Contract 0.14.6:** 202, `processing`, and `progress` for register and stream batches and Master application, the new fields in `ImportBatchProgress` (`action`, `batch_kind`, `decided`, `held`, and `saved`), `MasterImportRun.progress` (`MasterImportRunProgress`), and `ImportsSettings`.
- **Interface:** The batch screen shows "Background processing: X of Y rows (Z%)" with "Approved records X of Y" for registers and "Submitted tasks X of Y" for streams, disables actions, and polls. The Master import and comparison screen shows background submission progress then a result line. An "Import" tab in settings. In Arabic and English, right-to-left, MSW mocking, and the real paths list in hybrid mode.
- **Tests:** `apps/api/test/register-stream-async.test.ts` on a dedicated database (`_async`, document library enabled): a 60-row register batch (self-approval, L1 submission then L2 approval of all, a failing row, rights re-derived for each part, bulk return), a 60-row stream batch (document synchronization for each part, L2 approval, a batch tagged "historical load" with each row checked), a 60-row Master application, and the setting (rights, range, reason, If-Match, audit, and using the new value). And database security cases `tests/db-security/cases/C10_async_register_batches.sql` (36 cases). And interface tests `pages/registerStreamAsync.test.tsx`.

### Changed
- **About twice as fast in checking holders and rights, with the same result:** 10 helper functions that were in SQL (`app_user_is_system_admin`, `app_user_delegations`, `wf_user_in_scope`, `reg_user_in_scope`, `reg_eligible_cell`, `reg_cell_row`, `wf_cell`, `reg_module`, `reg_row_key`, and `reg_cell`) became PL/pgSQL with the same statements, owner, and permissions, so they are not replanned at each call. Measurement of 300 rows (before / after): submitting the Issues register with self-approval 8.7 / 5.5 seconds, L1 submission 11.8 / 5.1, L2 approval of all 4.6 / 2.1, stream submission with self-approval 11.4 / 9.1, stream L1 submission 10.6 / 5.9, stream L2 approval 3.4 / 2.1, Master application 8.9 / 7.1.
- Synchronous stream batch submission still synchronizes all its tasks' documents before the call; in the background, each part's documents are synchronized inside it only.
- The processing note text no longer mentions "25 rows" because part size differs by batch type.

### Security
- No new permission for `pmis_app` on any table. Internal parts are closed, and the gates only: `imp_async_start`, `imp_async_step`, `imp_async_chunk_tasks`, `imp_batch_job_json`, `imports_async_json`, `admin_set_imports_async_rows`, and `mi_run_progress_json`.
- All checks in the request before 202, and step-up from the signed context stored at request time. Each row is rechecked in its part under a new signed context for the same person. Only whoever requested the run follows it or reads its part tasks, and a session without a signed context touches nothing.
- The `imports.async_rows` key is not written directly (insertion, editing with the old or new key, deletion) even for the system administrator; change is by the audited function only.

### Open
- Master application staging is still inside the request: it accommodates about 4,500 task cells in 30 seconds. A larger Master is split (by area or stream) or staging is moved to the background later.
- Register and stream functions trust the `p_stepup` parameter passed by the API (as before 0075); background running stores the verified step-up instead. It is proposed later to read step-up from the signed context in the synchronous path too.

---

## 2026-11-05 (107): The sites map in the dashboard (OV-12 and SC-10, contract 0.14.5, no migration)

### Decisions
- **Owner request (2026-11-05):** A map in the dashboard showing the project's sites and their information, each site a small tower above which is a light indicating the stream or phase it is in, flashing as long as the site is under execution in it, and becoming **steady green without flashing** once the site reaches the On-Air phase, with filters for status, area, sub-area, site owner, and others. Technical decisions in `docs/spec/technical-decisions-2026-11-04.md` ("Decided 2026-11-05 (5): site map").
- **No external maps:** The server is internal, station sites are private information, and the map must work without internet, so the browser fetches no map tiles or anything from outside the server. The map is drawn with the ECharts library (already present) on **Libya's borders embedded in the application** (the `LIBYA_RING` polygon from the old dashboard, the KPI reference, copied point by point; the old file does not mention its source, and its documented alternative if the owner requests it is Natural Earth 1:50m borders, which are public domain) with the main city names, zoom and pan, and a button to reset the view and full screen. A tile layer hosted on the internal server can be added later.
- **Light states:** Under execution = the current stream colour (or current phase with the "colour by" switch) with flashing; reached On-Air (phase MS6) or completed = steady green (`--done`) and prevails over "suspended"; suspended = steady amber; not started = grey; cancelled = hidden unless the status filter requests it, then dark grey. **Late** (tasks past their date or a phase past the baseline date) = a thin red ring and a slightly larger light. With the system "reduce motion" preference there is no flashing, but a steady halo.
- **New colours in the single tokens file:** Streams had no colours, so `--stream-design`, `--stream-cw`, `--stream-te`, `--stream-closure`, `--ms-1` to `--ms-10`, and map tokens (land, sea, tower, and others) were defined, avoiding green, red, and "suspended" amber, with contrast of at least 3:1 against land in light and dark modes (contrast test).
- **Who sees what (B3):** Sites of the areas in which the user holds **both the dashboard view permission and the sites register view permission**; whoever does not hold sites register viewing in any area receives 403 `module_forbidden`. Reading is normal via `pmis_app` as in `GET /sites` with the row filter in the database: **no new SECURITY DEFINER function and no migration**. No custom fields and no land owner or contact data. Reading is not audited (like `GET /dashboard`).
- The stream filter at the top of the dashboard means on the map "the site's current stream", and the dashboard filters (area, group, scenario, and stream) also narrow the map. The map always shows today's status (it does not follow the reference date).

### Added
- **`GET /dashboard/site-map`** (contract 0.14.5): a brief row for each visible site: number, both names, area, sub-area, group, coordinates and their validity (latitude 18 to 34.5 and longitude 8 to 26), status, scenario, tower owner, current stream and phase, last completed phase, `on_air_reached`, number of late tasks, lateness against baseline, and percentage of approved tasks, with stream and phase names and counts (total, cancelled, with coordinates, and without). Less than two seconds with 1000 sites (performance test).
- **Map card OV-12** in the dashboard: chip-shaped filters saved in the link (`map_*`): status, area, sub-area, **site owner / tower owner**, scenario, current stream and phase, group, "late only", and searching by site number or name, each option with its count; a colour key with its counts that hides and shows the colour with a click; the number of sites without valid coordinates with a link to the sites register filtered by them; an alternative "List" view for screen readers and keyboard.
- **Site card** in the drawer when clicking the tower: number, both names, area, sub-area, group, coordinates, scenario, status, tower owner, tower type and height, the site number with the owner, current stream and phase, current task and its holder (with employee number), late tasks, percentage of approved tasks, completed phase dates, and a button to open the site page.
- **Sites register (SC-10):** A "Map" button showing the same map, and in a stream sub-list it shows the sites whose current stream this is. `GET /sites?coordinates=missing|valid` is a new filter, and `SiteDetail` adds `tower_owner`, `tower_type`, and `tower_height_m`.
- MSW mocking with synthetic data distributed over Libya, and the path in the hybrid mode list.

### Open
- Section groups in SC-10 (CW: not launched … RFI ready; TE: before TE … HOTO/closed) were not built; colouring by phase covers them, and they are built if the owner requests them.
- The current borders are coarse (about 200 points); they are replaced with Natural Earth borders if the owner wants a more precise coast.

---

## 2026-11-05 (106): Large new site batches are processed in the background, and site creation is faster (migration 0074, contract 0.14.4)

### Decisions
- **Cause:** The owner submitted a "new sites" batch of 469 rows while holding L1 and L2 for the `site_creation` row, so submission was self-approval creating all sites in one request (about 0.31 seconds per site, that is about 145 seconds). nginx answered with error 504 after 120 seconds, and nothing was saved, because **every request runs in one database transaction that Prisma ends after 30 seconds** (`TxInterceptor`). Raising the nginx timeout alone never solves the problem.
- **Decision (technical officer):** Submitting a new sites batch or L2 "approving" it, if its rows exceed the `imports.async_rows` setting (default 50), **is processed in the background**: the server answers **202** and the batch is in the new state `processing` with progress. Smaller batches, return, and other templates remain as they are (200).
- **Processing in parts of 25 rows**, each part in an independent transaction committed alone (about two seconds per part, and an explicit 120-second timeout for the part), not in the request transaction. So the counts and the "Created sites X of Y (Z%)" bar move with each part.
- **What changes in the result:** A task that becomes "not applicable" in the same pass is no longer opened first then immediately closed. Therefore no transient `task_unlock` line is written for it, no "task ready" or "no holder" notification, and no document slot. For 40 new-build sites the number of openings became 52 instead of 384, and "no holder" alerts 52 instead of 384. Task statuses, lock reasons, gates, and SLA fields match, and each not-applicable task has its audit line.

### Added
- **Migration 0074** (and its copy `db/sql/073_bulk_site_async.sql`): the `import_batch_jobs` table, with no permission for `pmis_app` on it. And the functions `imp_async_start`, `imp_async_step`, `imp_async_pending`, `imp_async_abandon`, and `imp_batch_job_json`. And the calculated state `processing` in `imp_status_of`, and the `imports.async_rows` setting.
- **In the API:** `ImportJobsService` processes the parts after the request. It resumes batches left in `processing` after restart: once at start then every two minutes, and the run is recorded in `job_runs` under the name `import_batch_resume`. A running batch rejects a second submission, any decision, or cancellation with code 409 `batch_processing` (a new error code).
- **Contract 0.14.4:** A 202 answer in `submitImportBatch` and `decideImportBatch`, the `processing` state, and the `ImportBatchProgress` schema in `ImportBatch.progress`.
- **In the interface:** A "processing" stage in the progress bar with a note that the page can be left. Submission and approval are hidden and a disabled "Processing…" button appears. Polling continues until processing ends then rows are updated. A message is shown if processing stopped, and the number of failing rows. In Arabic and English, with right-to-left direction, MSW mocking, and tests.
- API tests (a 60-row batch: 202, progress after each part, resuming after interruption, 409, rights and step-up, audit lines and the self-approval mark, a failing row, and a person whose account was suspended), and database security cases `tests/db-security/cases/C8_async_batches.sql` (27 cases).

### Changed
- **Site creation about 4 times faster with the same final data:** On 40 synthetic sites, with self-approval submission via `pmis_app` with a signed context, the time became 3.0 seconds instead of 12.9 on a new database, and 3.5 instead of 10.4 on a database with 100 sites. The causes: applying applicability to the new site in one batch, opening successor tasks once at the end, calculating once for the site, `custom_validate` returning immediately for the new row without custom fields, and reading the audit context once for each line. L2 approval of the sites batch also benefits from that. Master import application does not create sites, and benefits only from reading the audit context once.
- **Installer:** `proxy_read_timeout 300s`. And `update.sh` raises the lower value in the existing nginx site: this line only, runs `nginx -t` before reloading, and restores the file as it was if rejected.

### Security
- **All checks in the request before 202:** visibility, If-Match, uploader, status, return note, and L1 and L2 for the matrix row with the network right. And step-up is read from the signed context not from a parameter; if absent nothing is recorded.
- **No escalation through the background:**
  - Each part runs under a new signed context for the same person. The database verifies that they are still active, extracts their areas and rights anew, and rechecks each row with the same functions.
  - Only whoever requested the run follows it.
  - The considered step-up is the one stored at request time, and `pmis_app` cannot write the table or pass it as a parameter. And the internal parts are closed to `pmis_app`.
- **The run stops:** If its owner's account is suspended, resuming stops it with an audit line, and no one else can stop an active person's run.

### Open
- Register templates and site register streams are still submitted and decided inside the request. A batch of them with hundreds of rows may reach the 30-second limit, and background processing can be extended to them if that appears.
- `imports.async_rows` has no field in the settings screens yet.

---

## 2026-11-05 (105): Decisions Q480 and Q485 to Q489 (by delegation from the owner, no code change)

### Decisions
- **Q480:** If no one holds a `reassign` grant in the new area, the site transfer notification goes to the active system administrators, and that is recorded in the audit. Naming leaders for each area cancels this alternative.
- **Q485:** Documents uploaded later for a tagged task do not go to L2 because the task is already approved; the slot appears "uploaded" and the mark is removed with an audit log, and the completion indicator remains incomplete until a reviewer approves it.
- **Q486:** No tagging after staging: the tag is chosen at upload, and an untagged batch is cancelled and uploaded anew.
- **Q487:** The loaded date is outside the SLA and on-time indicators by default (the current override rule), and is counted in project status progress.
- **Q488:** No alert before closure or at it; the screen shows the status and expiry date, and self-closure is audited.
- **Q489:** The cutoff date does not change and the exemption is open; it is closed and opened anew with a new 30-day window.
- Details in `docs/spec/technical-decisions-2026-11-04.md` ("Decided 2026-11-05 (3)").

---

## 2026-11-05 (104): Batch review screen: all rows and a percentage progress bar

### Changed
- **Fixed bug:** The batch review screen loaded only the first 200 rows and counted from them, so "200 valid" appeared for a file of 469 sites. Now all rows are loaded page after page, and all counts and messages are from the server counts (`counts`).
- Names instead of codes in the changes column: area name, yes/no/not applicable for flags, scenario name, and list label; and the code in the tooltip.

### Added
- **A percentage progress bar** at the top of the batch: during checking ("Checking the file: X%"), after checking (valid/invalid), and after submission (approved/returned/suspended/waiting, and "X of Y sites were created (Z%)" for the new sites batch), updating automatically every 4 seconds as long as rows are waiting. Arabic and English, and available to screen readers.

## 2026-11-05 (103): An offline helper tool to copy register sheets from Master to the approved templates, gap G3 (no change in database or contract)

### Added
- **`tools/master-import/fill-templates.py`** (Python 3 and `openpyxl` only, run by the owner locally): takes the Master file (values only) and one or more blank templates the owner downloaded from the system, and copies rows to the template columns according to **heading names** from a mapping file for each register in `tools/master-import/register-maps/` (RF, ACQ, PRM, PO, Grid Power, Optical Fiber, ASB, and RSK). It never creates a template: it rejects any template without a valid `_tpl` sheet, with a different heading checksum, non-blank, or of Master type, and does not touch `_tpl`, the heading row, or the grey columns, and does not write over its input files.
- **Automatic normalization only:** removing excess spaces, converting dates written as text (without day/month ambiguity), numbers written as text, emptying "N/A", "Pending", and "Cancelled" in date slots (G10), correcting letter case in lists, and "Open-ended" to "No" in permits. Everything else is copied as it is and mentioned in the report.
- **A report for each template** (CSV and Markdown summary): copied rows, modified cells (old, new, and cell address), empty cells, values outside their lists, and skipped rows and their cause (without a site number, a site not present in the Master sheet, a duplicate key). The summary is counts and cell addresses only.
- **Personal data (decision Q469):** Owner, contact, phone, and email columns are copied only with the explicit `--include-personal` option (default off), and their values are not printed in any report.
- **Handling the untrusted file:** Read-only and by values (`data_only`), without following external links and without macros (a file with a macro project is rejected), and package size checking.
- Synthetic data tests in `tools/master-import/tests/test_fill_templates.py` and a CI step in the installer task. Step-by-step running explanation in `tools/master-import/README.md`.

### Decisions
- **Q490 (as built):** Non-numeric text in a number slot is copied as it is and mentioned in the report for the system to reject it clearly.
- **Q491 (change):** A text date whose day and month are ≤ 12 is read **day first** (dd/mm/yyyy, Libya's convention), and each such cell is recorded in the report with the event `date_day_first_assumed` with the address and old and new values for L2 to review. The `--month-first` option reverses the assumption.
- **Q492:** `--include-personal` remains off and personal contact data is not loaded before the owner's written decision in Q469. After it, the system administrator alone runs it on the server or a Company device, not a personal device, and the tool prints a warning line when it is used.
- **Q493:** The owner's first run gives the list of missing headings (names only) and sends it for the mapping files to be corrected in a small follow-up.
- **Q494 (change):** The procurement register type is derived for each row: `po` if the PO / WO number is filled, otherwise `pr`. The delivery and team fields remain empty and each row is recorded with the event `needs_delivery_team` for the Procurement team to complete them in the system before submission.
- The decisions are in `docs/spec/technical-decisions-2026-11-04.md` (the data loading tool section).

### Changed
- Master loading plan: the G3 row says the tool was built.

---

## 2026-11-05 (102): The temporary document exemption for the one-time historical load (decision Q462, migration 0073, contract 0.14.3)

### Decisions
- **Q462 (technical officer decision by delegation from the owner):** The history tasks loaded from the owner's Master have no documents, and submitting a task requires its mandatory documents (obstacle 5 in the 2026-11-04 plan). The decision: **a temporary one-time administrative override, for the system administrator alone**, according to the owner-answers-2026-11-04.md rule "all administrative overrides are allowed … acceptance without a document or workflow: a reason, step-up, audit with values before and after the change, a badge, the possibility of undo, and exclusion from performance indicators or a tag in them".
- **The `load.historical_waiver` setting** = `{ open: false, cutoff_date: null }`. The system administrator alone opens or closes it, **and the delegate does not hold that** (403 `action_forbidden`). Opening requires a reason, step-up, and a cutoff date **not in the future**. It closes itself **after 30 days** or manually. Every change is audited with the values before and after it and with the administrative override mark. No other writer for the setting: a trigger rejects any writing not coming from `hw_waiver_set` and `hw_waiver_expire` whatever the permission network.
- **Scope:** While it is open, the system administrator can tag a batch as "historical load: acceptance without documents" at **P3 Master import application** (`historical_load` in the application request) or **uploading a stream template for the sites register** (`historical_load_reason`), with a reason and step-up. For that batch's rows, **the mandatory documents check is bypassed only if the task's actual date is on or before the cutoff date**. All other checks remain (dates, gates, predecessors, L1 and L2 holders, the two levels, and open defects (snags)). Rows after the date, untagged batches, and a batch tagged after the exemption closes **do not change** (the row is rejected for missing documents).
- **Tag:** Every task accepted this way carries `historical_no_documents` (with the batch and missing document codes) and an audit line `task_historical_no_documents` with the values before and after it, the batch and row reference, and the administrative override mark (`log_audit_write` from 0066), and an **"administrative override"** badge in the task, drawer, and tasks grid, and a chip on the batch.
- **Performance indicators (we say which):** The tagged task **is treated like the existing administrative override in the follow-up dashboard**: **excluded from SLA and on-time numbers when `dashboard.exclude_overrides` is enabled (the default)** and counted when it is turned off, and always marked in the description (`override_flagged_count` includes it and the new `historical_flagged_count` counts it alone), and the health indicator **always excludes it from document completion (D) and first-time approval (F)** as it excludes overrides. **Project status progress does not change** because the work was actually done.
- **Reversible:** Uploading the missing documents later is allowed for the tagged task even after its approval, and when the last mandatory slot is filled the mark is removed automatically and that is audited (`task_historical_no_documents_cleared`) and nothing else changes. And a task that returns to data entry (rejection or reopening) also loses the mark, so the normal condition applies to it at the next submission.

### Added
- **Migration 0073** (`db/sql/072_historical_load_waiver.sql` a byte-matching copy): the columns `import_batches.historical_*` and `task_instances.historical_*`, the setting, the functions `hw_waiver_state`, `hw_waiver_set`, and `hw_waiver_expire` (the three `pmis_app` gates) and the internal `hw_*`, and the triggers `hw_guard_settings`, `hw_guard_batch`, `hw_guard_task`, and `hw_slot_filled`. The following functions were redefined starting from their last definition (bodies as they are except the lines marked 0073) and the old signatures remained a thin wrapper so no caller changes: `wf_complete` (became a wrapper for `wf_complete_hw` which takes the batch row), `imp_stage_task_row`, `imp_stage_stream_batch`, `imp_stage_batch`, `imp_stage_master_core`, `mi_apply_run`, `imp_submit_stream_batch`, `doc_slot_owner_for_write`, `dash_build_tasks`, `dash_core`. The new functions are all SECURITY DEFINER with search path `pg_catalog, public, pg_temp`, their owner is `pmis_definer`, and PUBLIC is withdrawn from them; and `pmis_app` is read-only on the tables.
- **Contract 0.14.3** (addition only): `GET/PUT /settings/historical-waiver`, the form field `historical_load_reason` in `POST /import-batches`, the `historical_load` field in `POST /master-import/runs/{run_id}/apply`, `ImportBatch.historical_load`, `TaskSummary.historical_no_documents`, `TaskDetail.historical_load`, `KpiMeta.historical_flagged_count`, and the `historical_no_documents` warning in the preview row.
- **API:** `settings/historical-waiver.*` (reading for any logged-in user, writing for the system administrator only), a `historical_waiver_expire` task every 5 minutes in `JobRunsService`, the batch option in `ImportService` and `MasterImportService`, the badge in task display, and uploading documents to a tagged task in `DocumentsService`.
- **Interface (English and Arabic):** A "Historical load" tab in settings (open toggle with cutoff date), a "Historical load: acceptance without documents" option in the stream template upload window and the Master import application window, shown only to the system administrator while the exemption is open, the batch chip and row warning, an "administrative override" badge in the grid and drawer, MSW data, and adding the two paths to the hybrid mode pass list and to the literal list test.
- **Tests:** `apps/api/test/historical-waiver.test.ts` (a new `_hw` database with the effective document library), `tests/db-security/cases/C7_historical_waiver.sql` (48 cases), and `apps/web/src/pages/historicalWaiver.test.tsx`. `run.mjs` was amended to accept `\ctx NAME stepup=300` (signature options after the name).

### Security
- Neither `pmis_app`, a delegate, nor an `admin.settings` holder can write the setting, tag a batch, or mark a task directly, or forge the context (a fictitious user or forged step-up), or call the internal functions. The triggers read the signed context alone (`app_actor()` and `app_ctx_stepup()`).

### Open
- Q485 (reviewing late documents), Q486 (tagging after staging), Q487 (confirming the date's exclusion from SLA), Q488 (alerting system administrators before closure), Q489 (changing the cutoff date while open). See `docs/spec/open-questions.md`.

---

## 2026-11-05 (101): The two settings screens (official calendar confirmation and email notification kinds) and decisions Q476 and Q477 (migration 0072, contract 0.14.2)

### Decisions
- **Q440 (official calendar confirmation):** In Settings ← Work calendar, "Confirm the official calendar" and "Withdraw confirmation" buttons. Used by the system administrator or a delegate with the `settings` (edit) permission for all areas; the reason is mandatory, If-Match is mandatory, and the change is audited with the value before and after it. According to the Q440 recommendation, confirmation is rejected as long as the current or coming year has no holidays or has a holiday still tentative (the reason appears on the screen), while withdrawing confirmation is always allowed. At confirmation, the "The official calendar has not been confirmed" banner is removed and who confirmed and when is shown. The automatic reset on 1 January (Q245) remains.
- **Q441 (notification kinds sent by email):** An editor in settings (the "Mail kinds" tab) for the system administrator alone: a selection list of the notification kinds present in code, and the six launch kinds are tagged "recommended" (`task_assigned`, `register_assigned`, `snag_review`, `task_rejected`, `register_rejected`, and `snag_rejected`). Saving needs a reason, re-verification (step-up), and If-Match, and is audited. An unknown kind, a security-reserved kind (`security_*`, `integrity_*`, `audit_integrity_*`, `break_glass_*`, and `retention_*`), and duplication are rejected. "Task ready to start" is covered by `task_assigned` as it is.
- **Q476 (owner decision):** The RF & Design feed writes the site coordinates **only when they are empty**. Once coordinates exist for the site, they change only by a proposal in the Change Control register (migration 0071).
- **Q477 (owner decision):** When a site is transferred to another area by an approved decision, open tasks remain with their holders and with the same SLA rule (B12b: no automatic reassignment), **and an in-system notification immediately reaches the new area's leaders**, that is, the holders of a `reassign` grant in it who see the site, listing the site, its open tasks, and each one's holder so they use the B12b options (keep, reassign, or act themselves).

### Added
- **Migration `0072_settings_screens`** (a byte-matching copy in `db/sql/071_settings_screens.sql`): `settings_etag` (a 28-bit version number derived from the setting row, so it also moves with the annual reset and any change in the database), `cal_confirmation_json`, `admin_set_calendar_confirmation(confirmed, reason, version)`, `mail_kind_catalogue`, `mail_kind_reserved`, `mail_kinds_json`, `admin_save_mail_kinds(kinds, reason, version)`, `ss_holds_reassign`, `ss_notify_region_move`, and redefining `p4a_feed_rf` (from the 0062 definition preserving everything in it) and `si_apply_identity` (from the 0071 definition). All are SECURITY DEFINER with search path `pg_catalog, public, pg_temp`, their owner is `pmis_definer`, and PUBLIC is withdrawn; the actor is from `app_actor()` and step-up from `app_ctx_stepup()` only. `pmis_app` calls four functions only (reading and saving each of the two settings) and the tables remain for reading.
- **Contract 0.14.2** (addition only): `GET/PUT /settings/calendar-confirmation` and `GET/PUT /settings/mail-notification-kinds`; `HolidaySummary` adds `official_confirmed_at` and `official_confirmed_by`; `NotificationKind` adds `site_region_moved`. Field error codes: `no_holidays`, `tentative_remaining`, `unknown_kind`, `reserved_kind`, and `duplicate`.
- **Q476 in the migration:** Coordinates are filled (a complete pair within range) when the site has no coordinates and the filling is audited with the action `site_coordinates_fed`; and if an RF register carries coordinates different from what the site carries, they are not applied and that is audited `site_coordinates_kept`. The rest of the feed (owner number, sub-area, type, scenario, and tower data) is as it was.
- **Q477 in the migration:** The notification of kind `site_region_moved` (appears in the inbox, links to the site page) lists up to 25 open tasks (open, in entry, review, or approval, rejected, or suspended) with their holder; and its sending is audited `site_region_move_notified` in the new area with the number of recipients and tasks.
- **Interface (EN/AR with RTL, and MSW data):** The confirmation card in "Work calendar" (status, who confirmed and when, blocking reasons, and the confirm or withdraw button with a reason window), and the "Mail kinds" page (selection list, an "Add the six recommended kinds" button, a warning about unknown values in the setting, saving with a reason and step-up). The tab does not appear to non-system-administrators. The `src/mocks/realApi.ts` list and its literal test `src/pages/localSignIn.test.tsx` were updated with the four paths.
- **Tests:** `apps/api/test/settings-screens.test.ts` (a dedicated `_ss` database: confirmation, withdrawal, blocking, permissions, audit, checking that the kinds catalogue covers what the migrations write, and the area transfer notification to leaders and the delegate, the fallback to system administrators, and tasks remaining as they are), `apps/api/test/register-feeds.test.ts` (Q476: the existing test confirms filling when the site has no coordinates, and three new cases), `apps/web/src/pages/settingsScreens.test.tsx`, and cases `tests/db-security/cases/C6_settings_screens.sql` (34 cases).

### Changed
- `tools/install/README.md`: the notification kinds step at launch became from the screen (an SQL command remained an alternative for the server on which the application has not yet run). `docs/spec/rules.md` mentions the confirmation screen.
- The decision `docs/spec/technical-decisions-2026-11-04.md`: a new heading "Decided 2026-11-05 (2)" containing Q440, Q441, Q476, and Q477; and the four questions were marked resolved in `open-questions.md`.

### Security
- **Amendment after the security review:** The update trigger guards the row if its old or new key is guarded, so the setting cannot be renamed to circumvent the guard (case SCR-05R).
- **The two settings change only by their two audited functions.** The `settings` table has row policies allowing the administrator to write, so an administrator with their own session could update the row directly without a reason, step-up, version check, or audit log. A trigger `b_settings_guarded_keys` was added on the two keys `calendar.official_confirmed` and `mail.notification_kinds` rejecting (42501) every writer other than `pmis_definer` functions and the migration role (so the installer command and the annual reset function keep working).
- `ss_holds_reassign`, `ss_notify_region_move`, `settings_etag`, and the catalogue helpers are closed to `pmis_app`, and an area transfer notification cannot be sent manually or a notification of this kind written directly.

### Open
- **Q480:** When no one holds a `reassign` grant in the new area, the transfer notification goes to the system administrators (a built default, because B12b allows them the decision too). Is notifying others wanted (such as the project manager)?
- The RF feed fills coordinates only with a complete pair: a register with latitude alone fills nothing (new behaviour; it used to write the single value).

## 2026-11-05 (100): Changing site identity after its creation only via a proposal in the Change Control register (decision Q473, migration 0071, contract 0.14.1)

### Decisions
- **Q473 (technical officer decision by delegation from the owner):** Site identity changes only by a proposal in the Change Control register (the same Q225 path): L1 proposes, L2 approves, and the change is audited with the values before and after it, and no direct editing ever. Thus no exceptions remain to the rule.
- **New fields in the proposal:** The English name (`site.name`), the Arabic name (`site.name_ar`, and emptiness erases it), and coordinates (`site.coordinates`: latitude and longitude as one pair replaced in full and not erased, with the same site creation ranges: -90..90 and -180..180). Each field is one draft in the Change Control register (data correction, scope: field), and the site remains on its values until L2 approves.
- **Area and cluster for the system administrator alone:** Because they change who sees the site. The delegate and team head receive 403 `action_forbidden` at proposal, at submitting a manual record, and at approval. The cluster must belong to the target area or be general (`cluster_other_region`) and must exist (`unknown_cluster`: a cluster is created with the first site in it, Q471, not by a change). Changing the area carries the cluster in the same draft, so approval does not get stuck between a new area and an old cluster. At approval the site transfers (and its tasks and registers follow it by composite keys), is recalculated, and is audited with the values before and after it, with a second audit row `site_region_moved_out` in the old area for its team head to see. Open tasks keep the SLA rule they started with (B12b).
- **The site number never changes:** A proposal mentioning `site.site_code` is rejected with the field error `immutable` (in the proposal and at submitting a manual record), and the database rejects any update of `sites.site_code` for other than the migration role (trigger `b_sites_identity_guard`).

### Changed
- **Migration 0071** (`db/sql/070_site_identity_changes.sql` a byte-matching copy): `p4a_site_current`, `p4a_site_change_errors`, and `p4a_apply_site_change` were redefined starting from the last definition (0062), and `p4a_site_parse(uuid,text,text)`, `si_check_item`, `si_apply_identity`, `site_propose_identity`, and their helpers were added (all SECURITY DEFINER with a fixed search path, their owner is `pmis_definer`, and PUBLIC is withdrawn; the two trigger functions work with the executor's permissions deliberately because they need `current_user`).
- **Closing direct paths:** `pmis_app` had an `UPDATE` right on the whole `sites` table, so it was withdrawn and re-granted on the remaining columns only (the column list is built from the table), and it now does not update `site_code`, `name`, `name_ar`, `region_id`, `cluster_id`, `latitude`, and `longitude` (in `db/sql/app_grants.sql` too). The `admin_transfer_site_region` function (0009) was dropped, and it was a second direct path `pmis_app` could call. `PATCH /sites/{id}` and `site_save_custom` write custom values only (as they did) and a test was added proving that.
- **Contract 0.14.1** (addition only, no new path): `SiteChangeProposal` accepts `identity` (`SiteIdentityProposal`) alongside `custom` (became optional, and the reason is mandatory); field codes: `immutable`, `pair_required`, `unchanged`, `unknown_region`, `unknown_cluster`, and `cluster_other_region`. The interface pass-through paths list (hybrid passthrough) did not change because it is the same path.
- **Interface (EN/AR):** On the site page, a "Site identity" section showing the site number with a "never changes" badge and a "Propose a change" button (the same form reused from the Q225 proposal: mandatory reason, and field errors beside the field); area and cluster appear to the system administrator alone. With MSW mocking and tests.
- **Tests:** `apps/api/test/site-identity.test.ts` (each new field as proposal and approval, area and cluster by the system administrator and their rejection for the team head and delegate, a cluster in the wrong area, the site number, no direct writing path, rejection leaves the site as it is), `tests/db-security/cases/C5_site_identity.sql` (30 cases), and `apps/web/src/pages/siteIdentity.test.tsx`.

### Open
- **Q476:** The approved RF & Design feed (P4a, 0062) still writes the site coordinates at approval of an RF & Design register (a two-level approved path audited `site_identity_fed`). It was left as it is because deleting it changes RF & Design work. The options: keeping it, or it filling empty coordinates only (the recommended), or stopping it.
- **Q477:** Open tasks when a site is transferred to another area keep the SLA rule and their holders, and are not automatically relinked to the new area's matrix; the new area's team head reassigns them (B12b). Is automatic relinking wanted?

## 2026-11-05 (99): The main menus: "Sites register" with its six menus and "Registers and entries"

### Decisions
- **Owner decision 2026-11-05:** "Sites register" is an independent main menu: "All sites" and six sub-menus, each showing the site data within its limits only: Design and Acquisition (phase 1), Civil Works (2–4), TE Installations (5–8), Delivery and Closure (9–10), Dismantle (the Dismantle register E1–E3), Operation and Maintenance (after HOTO). "Delivery and Closure" overlaps with "Operation and Maintenance" in final closure and TE FAC, and this is acceptable.
- All registers are under the main "Registers and entries" menu (Registers & Logs), including the Issue Log and the Change Control Log.

### Changed
- Interface only (`navItems.ts`, `Sidebar.tsx`, `Shell.tsx`, and the sites page title): each sub-menu uses the existing filter or view (`?stream=`, `?view=OM`, and the Dismantle register), and no change in the API, database, or permissions. The old links `?view=CW` and `?view=TE` work.

## 2026-11-05 (98): Site creation (manually and in bulk), gap G1 from the Master loading plan, and loading fixes G2, G8, and G9 (migration 0070, contract 0.14.0)

### Decisions
- **Q460: The system creates the sites (technical officer decision by delegation from the owner).** Site identity is from the Master sheet: site number, area, cluster, delivery scenario, scope flags (AA:AF), names, and coordinates. The RF & Design register enriches the site later via its current feed (P4a) and is not the creation source.
- **Two entry methods ending at L2.** (a) Manually: `POST /sites` creates a **site draft** (not a site), then L1 submits it and L2 approves it or returns it with a note. (b) In bulk: the approved template **TPL-SITE-NEW** ("New sites") with the hidden `_tpl` sheet, so the upload becomes a batch, and L2 decides row by row or all at once. There is no site except after L2 approval; and approval needs step-up.
- **Who creates and who approves.** There is no suitable matrix row (phase rows are linked to workflow version tasks, and the site has no tasks before its creation), so a **"Site creation"** row was added (`site_creation`, not an enabled register but carrying cells only) with L1 and L2 levels assigned by default to the **System Admins** group, and editable like the other rows (decision B11). Regional permissions apply: `sites create` in the area and L1 for the row, and `sites approve` in the area and L2 for the row. Whoever holds both levels approves their submission immediately (B5: step-up and a tag in the audit).
- **At approval** (`site_create_apply`, the sole writer): creating the site on the effective workflow version with all its tasks (the `admin_migrate_sites_to_workflow` pattern), opening the first-phase tasks with no predecessor by the engine's own function `wf_open_locked`, applying applicability according to the scenario (P1, `wf_apply_applicability_core`), recalculating, and auditing creation with the draft or batch and row reference. The small function `wf_apply_applicability(uuid)` that `p4a_hook` was searching for was added (it does not touch a site with a conflict between scenario and scope, and P4a remains who reports it).
- **Validation** (one function for both methods): the site number is unique and never reused (even for a cancelled or void site, and even for a waiting draft); the area via alternative area names (P3); the delivery scenario from the DeliveryScenario list; scope flags yes/no/empty; valid dates and coordinates. **Cluster:** if it does not exist it is created in the site's area at L2 approval (a warning for the reviewer), and another area's cluster is rejected. A Hot/Cold Swap scenario conflict with a "yes" scope flag is rejected at entry.
- **Q466: The cancelled row.** A row whose general status is Cancelled creates the site first then sets it cancelled, so it retains a history (audit `site_cancelled`).
- **Q469: Personal data.** No owner or contact columns (names, phones, email) in the template or form, and any unknown field is rejected (`unknown_field`). The site name is loaded in English and Arabic.
- **G9:** The `sites.name_ar` column for the Arabic name (English remains as it is), and it appears on the site page and sites register.
- **G8:** The `site_scenario` field in RF & Design was linked to the DeliveryScenario list while the file values are indoor/outdoor, so every row was rejected. It now has a dedicated **SiteScenario** list (Indoor and Outdoor, awaiting owner confirmation, Q470). Clear saved values were converted, and the rest remained readable inactive values (as was done with the Severity list in 0068).
- **G2:** Old Master import (P3) accepts a known alternative name for an entered column: CL3 "IP Router" equals "Indoor IP Router". A small list in the `master_header_aliases` table, not a relaxation of checking, and what was used is mentioned in `structure.aliased`; any other renamed heading remains rejected.

### Added
- Migration `0070_site_creation` (a matching copy in `db/sql/069_site_creation.sql`): the `site_drafts` table, the functions `site_draft_create/save/submit/decide/discard` and `imp_stage_site_batch/imp_submit_site_batch/imp_decide_site_batch`, and the matrix row and seeding its cells (a trigger on the System Admins group). All functions are SECURITY DEFINER with a fixed search path, owned by `pmis_definer`, and PUBLIC is withdrawn from them. `pmis_app` remains read-only, and can no longer insert sites (`db/sql/app_grants.sql`).
- Contract 0.14.0: `POST /sites`, `/site-drafts` (list, read, edit, cancel), and `/site-drafts/{id}/submit` and `/decide`; `ImportBatch.entity`; `template_kind: sites`; `name_ar`; `MatrixRowKey: site_creation`.
- Interface (Arabic/English, RTL): a "New site" screen, "New site", "Download template", and "Upload" buttons in the sites register, L2 batch review with the current batches screen, MSW data, and `realApi.ts` lists.

### Changed
- Existing tests affected by intended changes: the number of matrix rows (a new row), and the `site_scenario` value in RF & Design register tests (indoor/outdoor instead of the delivery scenario, and the field no longer changes the delivery scenario).

### Security
- New db-security cases in `tests/db-security/cases/C4_site_creation.sql`: `pmis_app` does not insert sites, tasks, or drafts, internal functions are closed to it, available functions reject without permission, a level holder, or step-up, and the context is not forged.

### Open
- Owner questions Q470 to Q475 in `docs/spec/open-questions.md`: the Indoor/Outdoor list, creating the cluster with the first site, L1 and L2 holders for site creation, editing site identity after creation (including the Arabic name), the cancelled row by one approval or by cancellation via Change Control, and the site number form.

---

## 2026-11-04 (97): The signed session context verified in the database, closing P1-DB-03 (migration 0069, no contract change)

### Decisions
- **Implementing item 6 of ADR 0003.** The database no longer trusts the text settings `app.user_id`, `app.region_ids`, `app.stepup`, `app.mfa`, `app.session_id`, and `app.auth_method`. `pmis_app` could set them itself, so any SQL running with this role (injection or a bug) could impersonate a user, expand their areas, or claim a confirmation step (step-up). Now only a context started by `app_begin(ctx, sig)` and signed with a secret key that `pmis_app` does not hold is accepted.
- **Storage: option (b), that is, transaction settings with MAC, not a temporary table (TEMP).** `app_begin` writes the derived context in `app.ctx` with `app.ctx_mac` (HMAC with the key over the text and the transaction identifier), and the helper functions recalculate the MAC. The reason: a temporary table is created in each pooled connection and every querier must prove who owns it (because `pmis_app` can create a temporary table with the same name first), it makes queries non-parallelizable, and adds catalogue rows for each connection. MAC checking has one failure state (the context is void so nothing is seen) and no state to save.
- **What is derived from data not from the API:** the area set (all areas for the system administrator, otherwise the union of the user's active assignments), system administrator status, effective delegation, and whether step-up is still valid (from the signed `stepup_until` against the database clock). Without a valid context: the actor is NULL, the area set is empty (no visible row and no writing passes the policy), and step-up does not exist.
- **One exception:** A session whose login role is a member of `pmis_migrator` (migrations, initial data, and the database general administrator) and is not a non-administrator member of `pmis_app` keeps its text settings trusted (`app_ctx_legacy`, on `session_user`); these sessions own the tables originally. `pmis_app` does not reach this path.

### Added
- **Migration `0069_session_context`** (and its copy `db/sql/068_session_context.sql` matching byte for byte): the `pmis_context_keys` table (for the `pmis_definer` role only, with support for several keys for rotation), and the functions `app_ctx_key_install`, `app_ctx_key_purge`, `app_begin`, `ctx_eq` (constant-time comparison), `app_ctx_canon`, and the helper functions `app_ctx`, `app_ctx_user`, `app_ctx_rset`, `app_ctx_regions`, `app_ctx_is_admin`, `app_ctx_stepup`, `app_ctx_on_behalf`, `app_ctx_on_behalf_user`, `app_ctx_via`, `app_ctx_get`, `app_ctx_pause`, and `app_ctx_legacy`. All are `SECURITY DEFINER`, their paths are without `pg_temp`, their owner is `pmis_definer`, and PUBLIC is withdrawn; and `app_begin` is for the `pmis_app` role alone.
- **`app_begin` rejects:** a wrong signature (the signature is linked to the transaction identifier so it is not valid for another transaction), `issued_at` older than 30 seconds or in the future (more than 5 seconds), an unknown, suspended, disabled, or deleted user, a delegation the user does not hold, and any unknown field. A user with `pending_assignment` status is accepted (sees nothing).
- **API:** One helper `apps/api/src/db/session-context.ts` (reads `txid_current()`, signs with the `PMIS_CONTEXT_KEY` key, and calls `app_begin` as the first statement in the transaction) via `applyContext`. Used by the interceptor (`TxInterceptor`), login transactions, the side reading in the indicators dashboard (starts the same context for the same user), and the zip, register export, integrity check, mail worker, job runner, and session expiry log functions. A function without a user takes a context without a user (no actor and no area), as it did.
- **Key:** `PMIS_CONTEXT_KEY` in `/etc/gsdn-pmis/pmis.env` (32 bytes in hex format); the `install-ubuntu.sh` installer generates it once, loads it into the table, keeps it at update, and does not print or log it. Rotation guide in `infra/RUNBOOK.md` section 9.
- **Tests:** A new file `tests/db-security/cases/C3_session_context.sql` (32 cases: forged `app.region_ids`, `app.user_id` naming an administrator, forged step-up, `app.ctx` or `app.ctx_mac` tampered with or copied from another transaction, a temporary table with the same name, a replayed signature, expired or future `issued_at`, a wrong key, a disabled, deleted, or unknown user, a foreign delegation, and the keys table closed to `pmis_app`). Cases RL-02 and RL-03 now succeed and were removed from "known limits". And API tests in `test/session-context.test.ts`.
- **Security tests runner:** `@actor` cases start a real context (signing with the test key then `app_begin`); `@region N` means a session whose data-derived areas are N only (the runner temporarily amends the actor's assignments then restores them); and the `\ctx NAME` line switches the actor inside the case with a new signed context instead of `SET app.user_id`.

### Changed
- Functions redefined to read the verified context: `app_actor`, the functions `app_region_check`, `app_region_read`, `app_region_write`, `app_regions_check`, `app_is_full_access`, and `app_has_session` (they remain inlinable SQL functions so no policy changes), `log_ctx`, `wf_audit` and `reg_audit` (the `via` label), the self `auth_*` functions, namely `auth_local_own_hash`, `auth_local_set_own_password`, `auth_pending_create`, `auth_pending_consume`, `auth_self_guard`, `auth_session_create`, and `auth_totp_*`, and `idm_self_actor`, `idm_request_email_change`, `idm_cancel_email_change`, `idm_set_employee_id`, `admin_repoint_sla`, `admin_add_task_to_open_sites`, and `hlc_legacy_to_drafts` (pauses the actor with `app_ctx_pause` instead of erasing `app.user_id`).
- **Performance** (one machine, sequential measurement, branch versus original): sequential measurement on the same machine (load is variable because other agents work on it, so the numbers are estimates), median of 7 requests in milliseconds on 1000 sites, each two columns a sequential original/branch pair:

  | Request | Original | Branch | Original | Branch |
  |---|---|---|---|---|
  | `/dashboard` (administrator) | 2444 | 2328 | 1929 | 3900 (outlier) |
  | `/dashboard` (two areas) | 845 | 867 | 803 | 820 |
  | `/dashboard` with a filter | 648 | 683 | 482 | 469 |
  | `/dashboard` with a reference date | 2278 | 1932 | 1625 | 1518 |
  | `/project-status` by area | 1069 | 866 | 775 | 669 |
  | `/project-status` by site | 2651 | 1453 | 1520 | 1367 |
  | `/dashboard/export` | 5113 | 2773 | 3973 | 2532 |

  Saving 1000 records (`logs-core`): 100.9 milliseconds per save in the original and 116.9 in the branch (the difference between saving with the trigger and without it: 9.2 then 0.15). Context verification costs about 40 microseconds per call; therefore **139 security policies in 44 tables** were rewritten (including `app_actor()` in the notifications and follow-up table policies and others) to carry the same expression `(SELECT app_ctx_rset())` so it becomes an InitPlan calculated once for each statement, not once for each row. Before this rewriting, the indicators dashboard took 3.0 to 4.3 seconds and failed the two-second budget. The original itself exceeds two seconds for some requests under today's machine load (administrator dashboard 1.9 to 2.4 seconds), so the sequential comparison is the reference, not the absolute budget.
- `db/sql/app_grants.sql`: withdrawing everything on `pmis_context_keys` from `pmis_app`.
- ADR 0003 item 6: implemented, with a description of how it was implemented; `tests/db-security/README.md`: RL-02 and RL-03 were deleted from the known limits.

### Security
- SQL injection and any SQL running with the `pmis_app` role without the key are closed: no user impersonation, no area expansion, no claiming step-up or MFA, and no forging audit labels (IP address, request identifier, and session).
- A fully compromised API process (holding the key) is not closed; detection remains by the hash-linked audit chain (ADR 0006) and by the email sent to system administrators at every change in administrators or delegations.
- The key is not printed or logged, and does not appear in the command line (it reaches `psql` via standard input).

### Open
- Two migration-specific functions (`levels_convert_two` and `permit_drafts_recheck`) still call `set_config('app.region_ids', '*')`; `pmis_app` does not hold their execution and they work in the migration session.
- The server and database clocks must be close (a 30-second window for the past and 5 seconds for the future); if the API is separated from the database on two machines, NTP adjustment is required.

## 2026-11-04 (96): Follow-up of group C of the technical decisions: severity degree in the Quality register, verification step for accepting evidence, cancelling the wrong observation record, external attendance, task fields, and the weekly certificate reminder (migration 0068, contract 0.13.2)

### Decisions
- **The technical decisions 2026-11-04 (binding)** as in `docs/spec/technical-decisions-2026-11-04.md`, the eight "change" rows: Q260, Q265, Q267, Q291, Q296, Q349, Q393, and Q330. No new decision; this is building what was decided.

### Added
- **Migration `0068_followup_qc_registers`** (and its mirror `db/sql/067_followup_qc_registers.sql` matching literally). All functions are SECURITY DEFINER with a fixed search path, their owner is `pmis_definer`, and the public permission is withdrawn (except one guard function needing the actual user), the application role `pmis_app` reads the tables only, and audit rows pass via `log_audit_write`.
- **Q260, severity degree in the Quality register:**
  - The Severity field in the Quality register reads the quality inspection defect codes `CRITICAL`, `MAJOR`, and `MINOR`, which are the same `snag_severities` list (migration 0056).
  - The `Severity` list (migration 0057) became a mirror of it: values, Arabic and English names, order, and activation come from the defects list, and any code the administrator adds there appears in the register, and deactivating it removes it from the list.
  - Direct writing in `Severity` values via the lists screen is rejected (422 `mirrored_list`); change is done from the defect severity degree settings, and the lists screen shows this note and hides the add and edit buttons for this list. The list status (`pending`) did not change, and the owner confirms it from Settings, Lists.
  - **Old records remain readable:** The old values Critical, Major, and Minor became the codes in their place (the same identifier), and saved records are rewritten to the code when their text matches a code or English name unambiguously. Any other text (such as High) remains a readable deactivated value, and is recorded in one audit row.
- **Q265, verification step (step-up) for accepting pending evidence:**
  - `POST /snags/{id}/photos/{photo}/evidence` with an `accept` decision needs the verification step like closing the defect (401 `step_up_required`); rejection does not need it.
  - The `qc_decide_evidence` function now takes the step flag, and the old four-parameter version was deleted; and the flag's default is false, so any call without a flag does not accept the evidence. Whoever uploaded, discovered, or repaired the defect is rejected before the password question (403 `self_approval_forbidden`). Audit records `stepup_verified`.
- **Q267, cancelling an approved quality observation record entered by mistake:**
  - A new path `POST /registers/quality/records/{record_id}/cancel-snag` (the `qc_cancel_snag_record` function): for the system administrator alone (the delegate is not enough: 403 `action_forbidden`), with a mandatory reason and verification step, and `If-Match` with the record version.
  - The record becomes `voided` and is not deleted, and the quality inspection observation linked to it is cancelled with it and with its reason, so it no longer prevents PAC/FAC. Audit `register_record_cancel_snag` with the before and after values, and a `void` step in the history log.
  - Rejected (409): a record that is not the effective approved version, or with a newer open version (cancelled first), or whose linked inspection observation is closed (its history remains). `RegisterRecord.allowed_actions` adds `cancel_snag`.
  - Web: a "Cancel observation record" button in the record drawer for the system administrator only, requesting the reason then the verification step, in Arabic and English, with MSW mocking and a passthrough path in hybrid mode.
- **Q291, attendance from outside the system:** An optional text field `external_attendees` in the Meetings register beside `attendee_users` (for suppliers, Grid Power, Optical Fiber, and site owners), up to 2000 characters, and it appears in the approved Meetings template (a new version of it).
- **Q296, template task fields read `CompletionStatus`:** The new column `template_task_fields.list_catalogue`; each list field whose options were Done / Pending / N/A (fields B10, B11, D6, and others) reads the list, and its options are its effective codes and follow them (a value added or deactivated issues a new template version), and options contradicting it are not saved. `GET /template-mapping` shows `list_catalogue`. Other field lists (analysis type, conversion result...) are as they are.
- **Q349, the site page follows the pipeline pattern:** `SiteDetail.pipeline_variant` (A or B) from the same `dashboard.pipeline_variant` setting that the indicators dashboard follows; the site page shows the rings (A) or the flat path (B) accordingly. Phase and gate order and calculations do not change.
- **Q393, SLA rules with `pending_confirmation` status outside the performance card:** In `dash_sec_delay`, the late task days whose rule is pending remain within the total delay and items, but leave `delay.scorecard`; and the two new fields `scorecard_excluded_working_days` and `scorecard_excluded_tasks` show what was excluded. The task colour does not change. (No penalties are built yet; when they are built they read the same flag.)
- **Q330, weekly reminder of safety certificate expiry:** The certificate alert (before expiry, and after it) repeats every 7 days until the expiry date is renewed (the columns `contractor_alerts_sent.last_sent_on` and `times`); the repeated alert's subject starts with "Reminder:" and its message mentions the reminder number. A renewed date outside the alert deadline stops repetition, and a new date inside it starts a new alert immediately. It does not prevent an order or assignment (D145b).
- **Tests:** `documents-snags-p6.test.ts` (Q260, Q265, Q267, and Q296), `contracts-parties.test.ts` (Q330), `dashboard-p2.test.ts` (Q349 and Q393), `field-types.test.ts` (Q291), and on the web `followupC.test.tsx`, and database cases `tests/db-security/cases/C2_followup_c.sql` (15 cases).

### Changed
- Contract **0.13.2**: the new path `cancelQualitySnagRecord`, `SiteDetail.pipeline_variant`, `DashboardDelay.scorecard_excluded_*`, `TemplateTaskField.list_catalogue`, the `cancel_snag` value in `RegisterRecord.allowed_actions`, and the verification step description in the pending evidence path.
- The existing web test for accepting pending evidence (`p6DocsSnags.test.tsx`) now prepares a recent verification step before acceptance, because the rule changed; no assertion was weakened. The severity list mock became the three codes, and a new approved Quality register in the mock data (`recId(17)`).
- `docs/spec/rules.md` and `docs/spec/registers-and-streams.md`: a reference to what was built.

### Security
- Accepting pending evidence needs a verification step (Q265), and cancelling the observation record is for the system administrator alone with a verification step, reason, and audit (Q267). The old function without the step flag no longer exists, and any call without a flag is treated as without a verification step, so there is no way to circumvent it.
- Writing in the `Severity` list from the application path is rejected even for the system administrator: the source of truth is the defect severity degree list. The migration role and database supervisor are not affected.

### Open
- No new questions for the owner. The `Severity` list status remains `pending` until the owner confirms it in Settings, Lists (Q293).

## 2026-11-04 (95): Follow-up of group B of the technical decisions: stock exiting quarantine, re-confirming the calendar every year, and the log integrity fingerprint outside the database (migration 0067, contract 0.13.1)

### Decisions
- **Q270 (warehouse).** Quarantined stock exits quarantine by three movements, each a warehouse document with a reason approved by the second level (L2) like other warehouse documents: "Repaired and returned to stock" (ADJ: from quarantine to available), "Written off" (ADJ: from quarantine to destruction), and "Returned to supplier" (delivery note to supplier: from quarantine to outside).
- **Q281.** A site whose overall status is "cancelled" is excluded from the TE dispatch list and need totals; and remains visible on its page.
- **Q245.** The `calendar.official_confirmed` setting returns to false on 1 January (Tripoli time), so the "The official calendar has not been confirmed" banner returns until the system administrator confirms the new year's dates.
- **Q253.** The new default for `mail.retention_days` is 30 days instead of 90. A value a person set remains as it is.
- **Q257.** The log integrity reference is saved outside the database in two places: the nightly file backup includes `LOG_ANCHOR_DIR`, and each completed integrity check emails the chain head fingerprint to the system administrators.
- **Q250.** The `mail.notification_kinds` value at launch is documented in `tools/install/README.md`: the kinds requesting a person to act (an approval awaiting them, and an item returned to them with a note): `task_assigned`, `register_assigned`, `snag_review`, `task_rejected`, `register_rejected`, and `snag_rejected`. The development default remains empty.

### Added
- **Migration 0067** (`0067_followup_operations`, and its mirror `db/sql/066_followup_operations.sql` matching byte for byte):
  - `cal_official_confirmed_reset()` called by the daily task only (rejects any logged-in person), returns the setting to false if it was confirmed in a previous year (so it catches up a missed night), and writes an audit row `calendar_official_confirmed_reset` via the `followup_audit` helper (uses `log_audit_write` when a person exists, otherwise writes a task row without an actor: `via = job`).
  - `wh_movements.exit_kind`, the `quarantine_exit` movement type, the `sup_dn` document type (delivery note to supplier) and its sequence `DN-SUP-WH`, and the warehouse register fields `exit_kind` and `exit_reason`. The `wh_create_quarantine_exit` function verifies permission, the unreserved quarantined quantity, and serial numbers; `wh_stock_levels` deducts the quarantine exit at approval and reserves the pending quantity in `quarantine_pending`; `wh_on_state` transfers serial numbers from "Returned" to "In Stock", "Written Off", or "Returned to Supplier" and writes an audit row at posting; and `reg_validate_warehouse` requires the reason and prevents changing the exit type.
  - `log_integrity_finish` puts in the P9 mailbox a mandatory system message (kind `integrity_head`, not reached by the hourly cap) to each system administrator containing the head fingerprint; and the kind is reserved in `mail_send_to_user` and `mail_send_to_address` so a user cannot forge the reference message.
  - `mail_purge` reads 30 days when the setting is absent, and the setting itself changes from 90 to 30 only if no one saved it.
- **Contract 0.13.1:** `POST /warehouse/quarantine-exits` (`QuarantineExitInput`), the fields `exit_kind` and `exit_reason` in `StockMovement`, the two types `quarantine_exit` and `sup_dn`, the `StockLevel.quarantine_pending` field, and the filter `kind=quarantine_exit`.
- **API:** The daily task runs a `calendar_year_reset` step with its own `job_runs` row; and the `GET /warehouse/dispatch-status` list excludes cancelled sites.
- **Interface (EN and AR):** In the "Stock balance" tab, a "Remove from quarantine" button for each item with a free quarantined quantity, and a dialog with movement type, quantity, serial numbers, and reason; pending quarantine appears in the quarantine column, and documents appear in the movements tab. MSW mocking, and the pass list in `realApi.ts`.
- **Backup:** `infra/backup/files-backup.sh` copies `LOG_ANCHOR_DIR` in the same snapshot with the store files; and a new test `infra/backup/test-files-backup.sh` (fake restic), and in CI. Documentation in `infra/RUNBOOK.md` and `tools/install/README.md`.
- **Tests:** `followup-b-ops.test.ts` and `followup-b-warehouse.test.ts` (API), `warehouseQuarantineExit.test.tsx` (interface), and database security cases `tests/db-security/cases/C1_followup_b.sql`.

### Security
- Calendar re-confirmation happens in a task without a person only, and each reset is audited (before and after) with the trace `via = job`.
- The head fingerprint is sent only from the database: the `integrity_head` kind is reserved, and a user or `pmis_app` cannot write the mailbox.
- Quarantine exit is done only by a document L2 approves; no direct writing on movements or serial number status (`pmis_app` is read-only).

### Open
- There are no separate "need totals" in the API today; the exclusion (Q281) is applied to the dispatch list, which is the only place aggregating sites.
- No screen for setting `mail.notification_kinds` yet; setting at launch is a deployment step (an SQL command in `tools/install/README.md`).
- No screen for confirming the official calendar (`calendar.official_confirmed`) in the interface yet; it is set from the database until built.

---

## 2026-11-04 (94): Follow-up of group A of the technical decisions: overlap in the database, email change sessions, administrator override mark, company statuses, specializations source (migration 0066, contract 0.13.0)

### Decisions
- **The technical decisions 2026-11-04 (binding, `docs/spec/technical-decisions-2026-11-04.md`):** Q300, Q303, and Q307 (package P8) and Q294 and Q292 (package P5). No new questions for the owner.

### Added
- **Q300, overlap in the database.** A deferred constraint (constraint trigger) on `user_role_assignments` and its area and unit rows rejects at saving two rows for the same person and role with overlapping dates, a shared area, and a shared parent unit (`split_part(key, '.', 1)`, and `all_regions`/`all_modules` share with everything), with error code `23P01`, with a lock for each person and role so two concurrent transactions do not succeed. Ended rows are not checked. The interface converts the error to 409 `already_assigned`. **Nothing existing is rejected:** the `assignment_overlaps_log()` function writes each existing overlapping pair (up to 500) in the system log (warning, source `assignments`); and checking works only when writing the row's dates, person, role, or scope rows, so ending an old row or changing its level remains possible.
- **Q307, administrator override mark.** `log_audit_write` now has a tenth parameter `p_admin_override boolean DEFAULT false`: every old call (6 or 9 parameters) works as it did. Only the system administrator or a delegate sets the mark (otherwise 42501). The mark returns to email and phone decisions and every two-step verification change an administrator performs on another's account.
- **Q292, one source for specializations.** `team_specializations` is the source; a specialization may belong to two groups (`func_groups` instead of `func_group`): Tower RT, Tower GF, and Adaption to CW, TE to TE, Dismantle to CW and TE, and Grid Power, Fiber, and Survey without a group. The `TeamSpecialization` list in P5 is a mirror of it (`team_spec_sync_list`, run by a trigger on the table and saving the matching table) and the value keeps its first code (`list_code`). `admin_save_list_value` rejects the list (422 `managed_elsewhere`) and a trigger prevents any other writer. The old text specialization `CW` remains an ineffective value and is not converted (Q320).
- **Tests:** `apps/api/test/followup-a.test.ts`, additions in `contracts-parties.test.ts` (Q292 and Q294), `tests/db-security/cases/C0_followup_a.sql` (36 cases), and a new case in `teamScopeMatch.test.tsx`.

### Changed
- **Q303.** Accepting the email change (login mark) ends all the user's sessions (`revoke_reason = email_changed`) and writes a `security_notice` in their box as disabling two-step verification does; the email text sent to both addresses mentions that. Changing the phone keeps the sessions. Rejection keeps them.
- **Q294.** A Suspended or Blacklisted company status in the Contractors register deactivates the external party like Terminated, Inactive, Expired, and Closed (`catalog_on_approved`), and parties previously approved with these two statuses are deactivated in the migration. An order naming a deactivated party is rejected by the existing checks (`party_inactive`).
- **Contract 0.13.0:** `TeamSpecialization.groups` (input and output, and `group` is the first), the 422 `managed_elsewhere` description for `TeamSpecialization` values, 409 `already_assigned` at overlap, and the email acceptance sessions description. The matching table screen reads `groups` (Dismantle appears CW + TE and is taken by either group).
- **Existing tests changed because the rule changed:** `contracts-parties.test.ts` restores the matching table after each test; it now sends `groups` instead of `group` so Dismantle does not lose the TE group (the `Match` type now carries `groups`). No test was deleted or weakened.

### Security
- All new functions are `SECURITY DEFINER` with `SET search_path`, their owner is `pmis_definer`, and public (PUBLIC) is withdrawn; none of them is granted to `pmis_app`, and `pmis_app` does not write any new table.
- The override mark is not set by a normal user: no one can dress a normal row in a privileged row's clothing.

### Open
- No new questions. The `TeamSpecialization` list can later be shown read-only in the lists screen with a link to the matching table (now rejection appears with its message at the attempt).

## 2026-11-04 (93): Database backup with pgBackRest: continuous log archiving, point-in-time restore, and alerting on delay (P12, infrastructure only, no migration)

### Decisions
- **Database (Q196).** The basis is nightly full backups with continuous WAL log archiving (point-in-time restore), and nightly `pg_dump` as an additional logical copy. Every copy is encrypted, off-server, and a copy in another building. Backup tool: **pgBackRest** (local, SFTP, and S3/MinIO repositories in one tool, encryption per repository, retention per repository, and archiving follow-up when one repository fails). WAL-G was not chosen.
- **Backup keys (Q198).** An encryption key for each repository in `/etc/pgbackrest/conf.d/secret.conf`, created once and not regenerated. A copy of it off-server according to the documented custody procedure.
- **Retention.** 14 full backups daily for each daily repository. Weekly (8) and monthly (12) are applied only after repositories 3 and 4 are specified by the owner (question Q370).

### Added
- **Scripts** in `infra/backup/`: `db-common.sh` (settings and helpers, recording `job_runs` with the existing functions `job_run_start` and `job_run_finish`), `db-backup.sh` (full, differential, weekly, or monthly backup), `db-backup-check.sh` (checking every 15 minutes), `db-dump.sh` (pg_dump to a separate restic repository), and `db-restore.sh` (point-in-time restore to a test folder and server only, and rejects port 5432 and the live data folder).
- **Installer** `tools/install/install-db-backup.sh` (optional, asked at the end of `install-ubuntu.sh`): installs pgbackrest, writes `/etc/pgbackrest/`, sets `archive_mode` and the archiving command (`archive_timeout` five minutes, and the threshold 15 minutes), runs `stanza-create` and `check`, and installs the timers. It does not restart PostgreSQL except with explicit approval (`DB_BACKUP_RESTART=yes`).
- **Timers:** `gsdn-pmis-db-basebackup` every night 02:00, `gsdn-pmis-db-check` every 15 minutes, `gsdn-pmis-db-dump` at 03:00, and `...-weekly` and `...-monthly` when their repositories are specified.
- **Alerting** on delay: a system log (source `backup`, level `error`) when archiving stops for more than 20 minutes, or fails, or a daily full backup is absent for 26 hours, or the weekly backup (8 days), monthly (32 days), and pg_dump (26 hours) are late, or a repository status is unhealthy. Repeated every 6 hours at most, and an information line is written when it clears.
- **Test** `infra/backup/test-db-backup.sh`: creates a temporary cluster `pmisbk` on port 55440 and removes it, and tests backup, checking, non-repeated alerting, point-in-time restore (1500 rows before the target, and 500 after it excluded), and rejecting port 5432.
- **Documents:** `infra/RUNBOOK.md` section 8 (installation, restore, custody keys, restore drill, owner list), `infra/restore-drill.md` (database section), `infra/README.md`, and `tools/install/README.md`.

### Changed
- `.github/workflows/ci.yml`: `bash -n` and `shellcheck --severity=error` checking for all new backup scripts in the installer task.
- `tools/install/install-ubuntu.sh`: a new optional step for database backup, after file backup.

### Security
- Keys are not written in settings or logs, and are not printed. The secrets file is `root:postgres` with permission 640, and the folder 750.
- Restore never writes over the production database; the test server disables archiving and rejects any non-empty folder.

### Open
- **Q370** weekly, monthly, and the alert channel, **Q371** the archiving timeout (5 minutes versus RPO 15 minutes), **Q372** names, destinations, and key keeping (empty slots in the guide, nothing resolved), **Q373** pg_dump copy retention, and **Q374** the conversion procedure after a real restore.
- No restore drill was performed on the owner's servers: the test is on a test cluster only. The first drill is recorded in `infra/restore-drill.md`.

## 2026-11-04 (92): Procurement, Optical Fiber, Grid Power, and Dismantle, package P4c from the owner's answers (migration 0063, contract 0.12.11)

### Decisions
- **Owner answers 2026-11-04 (binding, D0):** Q114, Q139, Q148, Q150, and Q151, as in section P4c of `docs/plans/2026-11-04-owner-answers-gap.md`.

### Added
- **Migration `0063_p4c_procurement_hlc_gecol`** (and its mirror `db/sql/062_p4c_procurement_hlc_gecol.sql` matching literally). All functions are SECURITY DEFINER with a fixed search path, their owner is `pmis_definer`, the application role `pmis_app` remains read-only, and new audit rows are written via `log_audit_write`.
- **Q150, several Optical Fiber purchase requests for the site:**
  - The Optical Fiber implementation register names the requests covering it (the `hlc_pr_links` table, and the path `PUT /registers/hlc/records/{id}/purchase-requests`). The L1 holder names them during entry only, the new version starts with the same links, and the approved version keeps its links for history.
  - If the register names no request, what is required is every Optical Fiber request submitted at least once. A cancelled request (its status starts with Cancel) and a request whose entry was voided are not counted.
  - **C3 does not close except when all required requests are approved with an Optical Fiber approval date**, and closes on the last of these dates. It no longer closes with the first request or the latest request alone, and as long as it waits an audit row `hlc_c3_waiting` is written.
  - The derived link in the Optical Fiber register (request number, Optical Fiber approval date, register) follows this set. And in register display `purchase_requests` with the two warnings `hlc_prs_incomplete` and `hlc_prs_not_linked`.
- **Q148, implementation needs the approved request:**
  - Draft and survey are allowed with a warning.
  - An Optical Fiber register with an installation date, TX link inspection, or service entry is rejected at submission and at final approval (`no_approved_hlc_pr`), until the required requests are approved by Optical Fiber. This is where Optical Fiber purchase applies, that is, scope AD = yes and C3 is not N/A.
  - **The emergency exception** is an explicit field (`pr_exception` with `pr_exception_reason`), presented only by whoever holds `administer` on Optical Fiber in the area or the system administrator (`pr_exception_forbidden`). The reviewer sees the `pr_exception_used` warning, and approval writes an audit row `hlc_pr_exception_approved` with the reason.
- **Q139, migrating old Optical Fiber requests:**
  - The `hlc_legacy_to_drafts(p_dry_run, p_reason)` function and the path `POST /registers/hlc/legacy-migration`, for the system administrator or a delegate with `administer` on Procurement.
  - Preview writes nothing. Running needs a reason and additional verification (step-up).
  - Each old request becomes a procurement draft with Optical Fiber scope, with the existing number and date only, without an approver or Optical Fiber approval date.
  - A request existing in Procurement with the same request number is linked and not duplicated, and the second run creates nothing (the `hlc_legacy_migrations` table).
  - The old request remains counted in `v_purchase_requests` until its replacement is approved.
- **Q114, Dismantle contractor FO / FT:**
  - The new Dismantle fields: `execution_mode` (Outsourced / In-House), `procurement_order_id`, and `internal_team`.
  - In external work, the contractor is taken from the approved effective procurement order for the site and scope (CW Dismantle or TE Dismantle). The order is filled automatically if it is the only one, explicit choice is required if there are several (`order_choice_required`), and the contractor is not written manually (`contractor_from_order`).
  - In internal work, the internal team is named and there is no contractor or order.
  - The derived contractor is saved in each approved version, and any change passes through a new version and review.
  - A part without an execution method remains on the previous behaviour with the `execution_mode_missing` warning.
  - The path `GET /registers/dismantle/order-options` lists the effective orders.
- **Q151, Grid Power order alerts are configurable:**
  - The `gecol.order_warnings` setting and the paths `GET` and `PUT /settings/gecol-order-warnings`, for the system administrator or a delegate with `admin.settings`, with a reason, If-Match, and audit.
  - The setting is chains of Grid Power date fields in their order, and a step without a date is skipped. The two warnings `gecol_order` and `billing_before_event` carry `related_path`.
  - **The setting is disabled by default (the current behaviour remains)** until the Grid Power team confirms the order and billing event (item 8 of list C).
  - The negative C-2 rule remains blocking.
- **Composition:** `reg_validate`, `reg_warnings`, and `reg_complete_task` were wrapped and not rewritten. Each function was renamed to `*_pre_0063`, and a new function with the same name calls it, so what other packages added before it is not lost.
- **Contract 0.12.11:** The paths and schemas `HlcPurchaseRequests`, `HlcLegacyMigration`, `DismantleOrderOption`, and `GecolOrderWarnings`, the `RegisterRecord.purchase_requests` field, and the `related_path` field in warnings.
- **Interface (EN/AR, with MSW mocking):**
  - The Optical Fiber requests panel in the Optical Fiber register, with request selection.
  - Procurement order selection in Dismantle.
  - The old requests migration window (preview then run).
  - The settings tab "Grid Power order alerts".
- **Tests:**
  - `apps/api/test/p4c-procurement-hlc.test.ts`: 10 cases for each Q.
  - Cases `tests/db-security/cases/B2_p4c.sql`: 14 cases.
  - `apps/web/src/pages/p4c.test.tsx`.

### Changed
- `hlc-procurement.test.ts` and `registers.test.ts`: an Optical Fiber register with an implementation date now needs an approved Optical Fiber request (Q148).
- `dismantle.test.ts` and `registersRealShapes.test.tsx`: the three new Dismantle fields.

### Open
- Questions Q360 to Q368 in `docs/spec/open-questions.md`, and the Grid Power order and billing event awaiting the Grid Power team.
- Grid Power contract checking (Q146) from package P4b.

## 2026-11-04 (91): Importing the old Master and the comparison report for parallel operation, template linking, and draft mode (package P3, migration 0060, contract 0.12.8)

### Decisions
- **Owner answers Q1, Q8, Q10, Q11, Q205 to Q209, Q211, and decision D112 (2026-11-04)** were implemented as they appeared in `docs/plans/2026-11-04-owner-answers-gap.md` (package P3).
- **D112:** A file from an older template version is accepted if, between its version and the current version, only non-entry columns changed (grey, informational, calculated, or register-owned), and is rejected if any entry column changed, with a message naming the changed columns.

### Added
- **Migration `0060_p3_master_import`** and its mirror `db/sql/059_p3_master_import.sql` (matching literally).
- **Q1 / Q211: An administrative path for importing the real Master (without a `_tpl` sheet)** for the system administrator or a delegate with `templates.administer`:
  - The file is recognized from its sheet names and the three heading rows, and its structure is checked against the 187 Master columns. Rejection with `not_a_master`, `structure_mismatch`, or `is_pmis_template`, and each rejection is recorded in the system log (source `master-import`).
  - The same package check remains (macro, embedded objects, external links, size, zip bomb). The file is read with a small OOXML reader because the templates library does not open Excel tables in the real Master.
  - The original file is saved as uploaded with its SHA-256 fingerprint, and each use is recorded in the audit log and system log.
  - **Difference preview before any application:** `mi_stage_run` compares each cell with what is in the system (site, field, both values, `Sheet!row`, type, reason, resolution) and changes nothing.
  - **Application** (`mi_apply_run`: reason and step-up) enters the entered task columns via TPL-MASTER template staging and the normal batches path (`source = master_import`), so the L1 holder, gates, dates, and documents then L2 decide each row as for a person on the task. The same file is not applied twice, and the comparison run is repeated during the parallel operation month.
  - **Comparison report:** The "Master import and comparison" screen with filters, recording each difference's resolution with a note (audited), and XLSX export.
- **Q8 / Q10:** The tables `role_aliases` and `region_aliases` are editable (reason, audit). Unlinked and ambiguous values are import exceptions, and the imported title grants no permission. The fifteen StaffRole values were seeded unlinked awaiting the owner's linking, and "Site Engineer" and "Other" are ambiguous.
- **Q11:** `mx_issue_cells` projects the Issues register onto GA:GE: the oldest open issue, otherwise the latest closed, tie-breaking by record identifier, and "(+N more)" in the note. The rule is written in `docs/spec/registers-and-streams.md` §3.12.
- **Q205:** A Master column shared by two tasks became according to scenario and applicability (`template_task_fields.scenarios` and `projection`): AY/AZ for B8 or B9, and BK:BN for B10 or B11 with a documented projection (earliest start, latest end). An ambiguous column prevents the row (`ambiguous_mapping`).
- **Q206:** Two template modes: "Submit for review" and "Save draft / planning". The draft saves planning and values without an actual date or documents, and no L2 decision, and the batch ends `applied`.
- **Q207:** The "Template linking" screen (`tpl_mapping_save`: `templates.edit`, reason, a test showing the effect then rolling back, a new version with the reason). A calculated or register-owned field does not become an entry field (`calculated_field`).
- **Contract 0.12.8:** The paths `/master-import/*`, `/template-mapping`, and `/import-aliases`, `mode` in upload, and `saved`, `gate_locked`, and `file_template_version`.
- **Tests:** `master-import.test.ts` (a synthetic Master file built in the test, and the real Master for recognition), `templates-p3.test.ts`, `templates-compat.test.ts` (D112), cases `tests/db-security/cases/B1_p3.sql`, and the interface test `masterImport.test.tsx`.

### Changed
- **Q208:** A row locked by a closed gate is held (`gate_locked`) instead of rejected, and is not applied automatically when the gate opens: the uploader resubmits the batch so all checks are repeated.
- **Q209:** Starting a suspended task from a file needs the actual start date from the row or from the task, and today's date is never used (`actual_start_required`). A task without an Actual Start column in its template is a single-event task, so its actual date is its start.
- The TPL-SITE-CW template became a new version (B10 start and end columns), and the TPL-MASTER template likewise.

### Security
- The application role `pmis_app` reads the new tables only. Every write goes through SECURITY DEFINER functions with a fixed `search_path` verifying the actor's own permission. Functions exposed to the application role do not answer about a site outside the user's areas.

### Open
- Questions Q350 to Q358 in `docs/spec/open-questions.md`: creating sites from the old Master (after P1), the historical dates loading path, register sheets in Master, the "because of an added task" tag (B8), the single-event task definition, draft for registers, role linking (owner data), BK:BN projections, and the entry column definition in D112.

## 2026-11-04 (90): The follow-up dashboard, project status, and delay attribution, package P2 from the owner's answers (migration 0059, contract 0.12.7)

### Decisions
- **D186:** The follow-up dashboard weekly snapshot is taken on **Thursday** (the last working day) instead of Sunday. The `dashboard.snapshot_weekday` setting became 4 (the default value in the function and in the migration), with the month-end snapshot and 7-day catch-up window remaining. Only the old value 0 is updated, and a value the administrator changed himself remains.
- **D16:** The "draft" mark appears on unapproved health indicator factors only (all factors except D and I), in the API (`components[].draft`, `draft_factors`) and in the interface, and the indicator itself is without a mark (Q121). The approved factors list is a setting: `dashboard.health_approved_factors`.
- **Q116:** Two actual previews of the pipeline shape were built: **A** (rings, the default) and **B** (a divided flat path). A remains preliminary until the owner chooses; the approved shape is the `dashboard.pipeline_variant` setting changed by the system administrator or whoever holds `dashboard` administer, with a reason, and audited.

### Added
- **Migration `0059_p2_dashboard`** and its mirror `db/sql/058_p2_dashboard.sql` (matching literally). All functions are SECURITY DEFINER with `search_path`, their owner is `pmis_definer`, the application role reads only, and audit is via `log_audit_write`.
- **Q7:** Delay days not covered by an approved period became **"unattributed delay"** (`kind = unattributed`), and the task's R party (its external party or the default party type) appears as a **suggestion only** (`suggested_party`). The days remain in the project's total delay and do not enter contractor evaluation (`delay.scorecard` for approved periods only). A day is not counted twice, and the attributed and unattributed percentages appear (`attributed_pct`, `unattributed_pct`).
- **Q180 (delay side):** Suspension days are calculated from effective dates: suspension start `coalesce(suspension_start, approval_date)` until the first resumption after it `coalesce(resumption_date, approval_date)`, and the window is [start, resumption), from approved or applied Change Control registers only. The gates side (gate_eval) is from package P1 and was not touched.
- **Q181:** A late task without a due date has its window rebuilt from the SLA start and its maximum on the work calendar. If the window does not accommodate one day, its days appear as unattributed **missing data** without a suggested party (`data_gap`).
- **Q182:** The period is **proposed** first (status proposed, with party, reason, and optional evidence) without effect, by L1, L2, the administrator, or the holder of `dashboard.delay`, then **approved or rejected** by L2, the administrator, or the delegate (`POST .../decision`), and no one decides on their own proposal (not even the administrator). Rejection needs a note. Periods recorded before 0059 remained approved as they were.
- **Q184:** Approving a contractor or external type period needs naming the external party (the approver specifies it at approval if it was not in the proposal); and an old approved period without a party is not counted and appears in `pending_party_count`.
- **Q175:** The central manual value enters **the project's general percentage only**. In area, site, or any filtered view, central items are excluded (`central_hidden`) and the values appear in a **separate central line** (`central_line`) outside the local completion percentage.
- **Q176:** Each manual value carries **its source** (`source` mandatory), with before/after in the audit.
- **Q177:** An approved plan for each manual item (the `ps_manual_plans` table, with versions and not edited): a target date (with an optional start date) or cumulative points. With it the item has a "planned", so the planned and the indicator work when the plans of all measured items are complete. The indicator was named **"Progress versus plan index"** (`progress_vs_plan_index`, and `spi` remains with the same value for old clients), and a **partial index** appears with its coverage percentage (`partial_index`).
- **Q178:** Entering a value with a date inside the current month is available with a reason; a date in a closed month is a **historical correction** needing the `dashboard.historical_correction` permission and tagged `historical_correction`. Future dates are rejected as they were.
- **Q186 (part B):** Blocked gates that cannot be known for a past date, or in a snapshot rebuilt after its date, appear **"historically unavailable"** (null) not 0 (`gates.status`, `blocked_available`), and the rebuilt snapshot is tagged (`rebuilt`, `taken_at`) and does not replace an original snapshot.
- **Q187:** An Excel file with Project Overview, CW, and TE sheets and detail sheets (late tasks, delay attribution, project status items, areas) and About (filters, date, definitions, and versions), with print-suitable formatting. Flat CSV remains.
- **Contract 0.12.7** with the versions line: `PUT /dashboard/pipeline-variant`, `POST /project-status/manual-items/{item_code}/plan`, `POST /tasks/{task_id}/delay-periods/{period_id}/decision`, and the new fields above. Redocly lint is clean, and `schema.d.ts` was regenerated.
- **Interface (EN/AR, light and dark):** The follow-up dashboard (partial index, central line, draft mark for each factor, historically unavailable gates, unattributed delay with the suggestion, pipeline shape A/B preview), the manual items page (source, month limit, plan), and the delay periods panel (proposal, evidence, approval, and rejection). Updated MSW mocking.
- **Tests:** `apps/api/test/dashboard-p2.test.ts` (21 manually calculated cases on a dedicated database), updating `dashboard-owner-answers.test.ts` and `dashboard.test.ts` for the new rules, cases `tests/db-security/cases/B0_p2.sql` (13 cases), and `apps/web/src/pages/dashboardP2.test.tsx`.

### Changed
- `POST /tasks/{task_id}/delay-periods` became a **proposal** not an effective recording, `source` became mandatory in manual values, the categories `external`, `default_type`, and `unassigned` are no longer sent in delay attribution, and manual values no longer enter the area percentage (Q175). These are non-additive changes documented in the contract.
- The weekly snapshot in mocking is on Thursday (2026-10-29, 2026-10-22).

### Open
- Owner questions Q340 to Q393 in `docs/spec/open-questions.md` (the plan curve between points, who approves the plan, historical correction review, window rebuilding calendar, missing data, old periods without a party, suggested party source, central line weight, gate reasons in the snapshot, pipeline shape choice, export sheets, and the `pending_confirmation` rules from P1).

## 2026-11-04 (89): Change Control and feeding approved registers to calculations and gates, and the two As-Built parts (package P4a, migration 0062, contract 0.12.10)

### Decisions
- **Owner answers 2026-11-04 (binding, D0):** Q103 (except Quality) "a register is not considered complete if its approval does not reach calculations and gates", Q108 (linking item types to the Warehouse catalogue, and RF Height is a number in metres with an optional note according to D108b and the field type remains for package P5), Q113 (splitting As-Built into CW and TE parts with two independent approvals; BU is CW part submission and EF is TE part submission date, not the approval date), and Q225 (rule-affecting attributes such as near_airport pass through a change proposal and L2 approval, and the approved value remains until the decision).

### Added
- **Migration `0062_p4a_change_control_feeds`** (and its mirror `db/sql/061_p4a_change_control_feeds.sql` matching literally). Each feed works at final approval only (trigger `zz_p4a_feed`), and its key is the logical register (`entity_id`), so re-approval or a new version updates the same row without duplication, and draft, rejected, and cancelled feed nothing.
- **Change Control ← `change_requests`:** All change types are written (Suspension ← suspension, Resumption ← resumption, Scope Change ← scope_change, Baseline Re-plan ← date_change, and the rest other). Suspension and resumption are written **with both dates** in coordination with P1 (Q180): `approval_date` is the approval date, and `suspension_start` / `resumption_date` is the actual date (two new fields in the register, and when they are empty the approval date is written with `effective_from_approval = true`), and `paired_change_id` links the suspension to the resumption ending it. The gates reading method was not changed (P1's competence). New columns: `register_record_id`, `record_version`, `change_type`, `withdrawn`, `effective_from_approval`, `applied`, `previous_overall_status`.
- **Withdrawal:** A new version with the field `withdrawn = Yes` makes the row `rejected` and `withdrawn = true` so no reader counts it; and a suspension ended by a resumption is not withdrawn before withdrawing the resumption. Approved **Cancellation** makes the site status `cancelled` (rules.md 2.4), and withdrawing it restores the previous status.
- **Q225:** The column `field_definitions.requires_approval` (enabled for near_airport, and changed only via an audited path). `PATCH /sites/{id}` rejects these fields with the code `approval_required`, and the new path `POST /sites/{id}/change-proposals` (the `site_propose_change` function) opens a Change Control draft for each field (old and new values and reason). At L2 approval the value is applied to the site (audit `site_change_applied`), the site is recalculated, and the two P1 functions `wf_apply_applicability` and `scope_scenario_conflicts` are called if they exist (conflict prevents approval). The six scope flags and site scenario can also be changed in the same way. An old proposal is rejected at submission (`old_value_changed`).
- **Other feeds:** RF & Design ← `rf_design_records` and site identity (Master C:Q, and the scenario with `delivery_scenario`); Acquisition ← `acquisition_candidates`, `sites.acquisition_date` (Master T), and task A3 source; Readiness & Handover ← `readiness_handover` and the source of tasks D17 (so MS9 follows it) and Z1 (gate G6 without a condition according to Q77); Issues ← `issues` (the number of open issues in site details) and Risks ← `risks` (a risk without evaluation is not projected so its score does not appear zero).
- **Q113, the two As-Built parts:** The register types `cw_part` and `te_part`, one register for each site and part, and each has its approval. BU (`cw_as_built_submitted`) is filled at CW part submission (Yes, or N/A for a not-applicable part with its reason) with `cw_submitted_date`, and EF (`as_built_date`) is the TE part submission date (or the date L1 writes for the previous supplier's submission). Current registers are migrated (audit `as_built_part_split`). `as_built_records` is one row for each site with both parts, submission and approval dates, quantities, and RF Height as a number.
- **Q108:** Antenna and router type fields show the active Warehouse items from their group (`as_built_type_sources`: WL, MW, and IP, following the catalogue automatically), and quantities in qty unit are integers.
- **Interface:** The near_airport field on the site page carries a "needs approval" badge, and changing it opens a proposal with a mandatory reason instead of direct saving (Arabic/English, and MSW mocking updated). System-filled fields in the tasks grid appear read-only.
- **Tests:** `apps/api/test/register-feeds.test.ts` (approved suspension and resumption write the rows and the gate follows them, rejected, cancelled, and draft do nothing, safe repetition at the new version and withdrawal, cancellation, site proposal, other feeds, the two As-Built parts), updating `write-through.test.ts` and `documents-registers-snags.test.ts`, and cases `tests/db-security/cases/A9_p4a.sql`.

### Security
- The application role `pmis_app` is read-only on `change_requests`, `rf_design_records`, `acquisition_candidates`, `readiness_handover`, `as_built_records`, `issues`, `risks`, and `as_built_type_sources` (`db/sql/app_grants.sql`); only the functions owner `pmis_definer` writes them. All functions are SECURITY DEFINER with `SET search_path`, and audit rows are via `log_audit_write`.

### Open
- Owner questions Q380 to Q391 in `docs/spec/open-questions.md` (actual dates, withdrawal, cancellation, changeable fields, proposal owner, BU/EF for historical data, parts migration, Warehouse groups, D17/Z1, A3, site identity, risks without evaluation).

---

## 2026-11-04 (88): Contractors, contracts, and team and scope matching (package P4b, migration 0061, contract 0.12.9)

### Decisions
- **Owner answers Q110 and Q142 to Q147 (2026-11-04) are binding (D0),** and owner decision **D145b:** The team safety certificate expiry date is **for information only** with an alert as expiry approaches and at expiry, and never prevents any assignment or order.

### Added
- **Migration `0061_p4b_contractors`** (and its mirror `db/sql/060_p4b_contractors.sql` matching literally). No previous migration is amended; the 0043 functions the package owns are replaced with the same signature, and `reg_validate_catalog` is renamed `reg_validate_catalog_base` and wrapped so what any previous migration put in it remains. The general lists and field types code was not touched: the new values are data.
- **Q143, specializations catalogue:** The `team_specializations` table (code, EN/AR label, functional group CW or TE, aliases, active). The seed: Tower RT, Tower GF, and Adaption (CW), TE (TE), Dismantle, Grid Power, Fiber, and Survey. Matching is by code, label, or alias without letter case, spaces, and punctuation, not by text comparison. A team has several specializations (`external_team_specializations`, and the `more_specializations` field beside the main specialization which became a selection list from the catalogue). The matching row accepts a whole group (`team_scope_match_groups`). Converting the 0043 table: the CW column became the CW group (meaning remains), and TE became the TE code.
- **Q142:** A team is saved as a draft without a specialization, and needs at least one specialization at submission (`specialization_required`) unless its status is inactive. Old teams without a known specialization appear in the completeness report and do not accept new orders.
- **Q144:** An unlisted scope does not accept a team. Optical Fiber is exempt from naming a team only; a named team is always checked (Fiber) and needs an effective contract for its party.
- **Q110:** The company type is converted explicitly (`external_party_type_map`); an unknown type becomes other with `type_review` and a review alert to system administrators, and the original text is saved. Team and contract are linked to the party by identifier (`external_party_id`) and the name is used only when it matches one party; an ambiguous name is not linked (`ambiguous_contractor`) and a name contradicting the chosen party is rejected (`contractor_mismatch`). A new register type `contract` in the Contractors register (reference, scopes from the matching table, start, end, status) is projected at approval into `external_party_contracts`. Party status is separate from its contracts' validity: the contract covering the scope on the order date determines eligibility. The old company register contract becomes a contract without a scopes list (covers every scope, and appears in the completeness report).
- **Q147, civil works execution model:** An external order (Outsourced), once it has a PO / WO, needs its contractor and an effective contract for the scope (`party_required`, `no_active_contract`); an internal execution order (In-House) names a qualified internal team (`internal_team_required`, `not_internal_team`); the warehouse is not imposed. An order naming a team is rejected at submission if the team's party has no effective contract covering the scope.
- **Q146:** A Grid Power register is approved only with its party (or a Grid Power Contractor name matching one party), an active party, and an effective contract covering the Grid Power scope on the request date (`gecol_party_required`), and is linked to the party by identifier thereafter. No team is required.
- **Q145:** Approved orders are not amended, and a draft is rechecked at submission and the matching table version it was checked with is saved (`team_scope_checks`). The report `GET /reports/team-scope-mismatch` shows current orders that are no longer matching (specialization, inactive team or party, no contract today, work suspension on the site) with the corrective action, and the Procurement team is alerted once for each order and reason. The report `GET /reports/contractors-completeness` shows the completeness data.
- **D145b:** The team fields `safety_cert_expiry` and `team_lead_user`. The daily task (`contractors_daily_alerts`) alerts the team person in charge and Procurement inside the system before expiry by the number of days in the setting (default 30) then at expiry, and no check reads this date.
- **"Contractor rules" settings** `GET/PUT /settings/contractor-rules` (the `contractor_rules` table): alert days, alerted roles (default PROC_TEAM), execution model scopes, internal team types, ended order statuses. Saved with a reason, If-Match, and audit via `log_audit_write`.
- **Contract 0.12.9** with the versions line, and `npm run gen:api`. Interface: the matching table with codes and groups in Arabic and English, read-only mode for Procurement and Contractors, a "Contractor rules" tab, a "Contractor reports" page (`/reports/contractors`) with a menu entry for whoever holds Procurement or Contractors, and MSW mocking for the new paths.
- **Tests:** `apps/api/test/contracts-parties.test.ts` (each Q, and the certificate alert and that it never prevents), updated `gates-scope-match.test.ts`, cases `tests/db-security/cases/A8_p4b.sql` (P4B-01 to P4B-18), and `apps/web/src/pages/teamScopeMatch.test.tsx`.

### Changed
- `GET /settings/team-scope-match` is read read-only by whoever holds Procurement or Contractors viewing, and `can_edit` shows who has the right to save. Saving audit became via `log_audit_write`.
- Existing tests now register a party and contract where required: Grid Power approval in `registers.test.ts` and `hlc-procurement.test.ts`, a CW order with PO in `registers.test.ts`, and team specialization and the `contract` register type in `registers-catalog.test.ts`.

### Security
- The application role `pmis_app` reads the new tables and does not write in them (`db/sql/app_grants.sql`), and `team_scope_checks` and `contractor_alerts_sent` are completely closed to it. `external_parties` and `external_teams` became read-only for it: approved register projection is the sole writer.
- **Q147:** Saving the matching table that changes eligibility, and changing execution model scopes or internal team types, require recent re-verification (`step_up_required`) checked by the database.

### Open
- Owner questions Q320 to Q332 in `docs/spec/open-questions.md`.

## 2026-11-04 (87): Follow-up of conversion to two levels and permits for each stream, work package P11 (migration 0054, contract 0.12.2)

### Decisions
- **Owner answers Q215, Q216, Q217, Q220, Q221, and Q222 (2026-11-04) and decision D220b** (`docs/spec/owner-answers-2026-11-04.md`, `docs/plans/2026-11-04-owner-answers-gap.md` section P11):
  - Q215: The previous reviewer and the entry owner are notified of the conversion once, stating the party required now.
  - Q216: Old review actions appear in history with the mark "previous path before conversion".
  - Q217: Open single-level items are converted to L1/L2 after an impact report; when an L2 holder is absent they are held with a setup alert and no approver is invented.
  - Q220 and D220b: The permit stream follows the activity; and for types whose stream depends on the purpose, **the permit enterer chooses the stream** and it is a mandatory field for them.
  - Q221: The eligibility of open permit drafts is rechecked at each save and submission, and an ineligible draft is transferred to a qualified administrator with a notification.
  - Q222: The catalogue returns the permit types the user has the right to enter, and the server rechecks.

### Added
- **Migration `0054_p11_levels_permits`** (and its mirror `db/sql/053_p11_levels_permits.sql` matching literally):
  - The `levels_conversions` table: a record for each item that moved from an old path (3 levels in 0050, or one level now): time, migration, reason, old path snapshot, who was notified and when, and holding the item without L2. Filled for 0050 items from their audit rows. The application role reads only.
  - Expanded `levels_convert_two`: converts single-level items (the dry run shows their list `one_level_items`, and the migration writes the impact report `levels_conversion_impact` in the audit log before conversion), and sends a `levels_converted` notification once for each item (`levels_conversion_notify`). The `b_levels_hold` trigger rejects submitting a held item with 422 `empty_cell` until the matrix names an L2 holder, then releases the hold and audits (`levels_hold_released`).
  - `permit_types.stream` accepts CW, TE, ACQ (Acquisition / Design), and OM (Operation and Maintenance), the new column `stream_options` for purpose-based types, and the new register field `permit_stream`. Two new matrix rows: `permits_hse_acq` (L1 Acquisition team and RF engineer, and L2 RF and Design / Acquisition team leader) and `permits_hse_om` (without a default holder). City Council and Civil Aviation are on the Acquisition / Design stream.
  - The entry trigger `b_reg_scope_entry` checks the permit at each save and rejects `stream_required`, `stream_not_allowed`, and `stream_fixed`, and the new trigger `b_reg_permit_submit` rechecks at submission.
  - Draft transfer: `reg_permit_transfer` (for the application) and `permit_drafts_recheck` (run by the migration on all open drafts), with a `transfer` step, a `permit_transferred` notification, and an audit row via `log_audit_write`.
  - `reg_entry_permit_types()`: the permit types the user has the right to enter with the streams they choose from.
- **Contract 0.12.2:** `POST /registers/{register_key}/records/{record_id}/transfer`, `RegisterDefinition.entry_permit_types` (`PermitEntryType`), `previous_path` in `WorkflowStep` and `RegisterRecordStep`, the `transfer` action and step, the notification types `levels_converted` and `permit_transferred`, and `permits_hse_acq` and `permits_hse_om` in `MatrixRowKey`.
- **Interface (Arabic/English):** The permit form shows allowed types only, and shows the stream field when choosing a purpose-based type limited to the user's streams; a "Transfer draft" button with an alert; the "previous path before conversion" mark in task and register history; the two new matrix rows in mocking.
- **Tests:** `apps/api/test/levels-permits-p11.test.ts`, updating `levels-permits.test.ts`, `registers.test.ts`, and `matrix.test.ts`, cases `tests/db-security/cases/A7_p11.sql`, and `apps/web/src/pages/permitsP11.test.tsx`.

### Changed
- A City Council or Civil Aviation permit is no longer entered by the CW team: it became on the Acquisition / Design row. And purpose-based types no longer fall on the CW row automatically.

### Open
- Q310 to Q316 in `docs/spec/open-questions.md`: O&M row holders, Acquisition / Design row holders, stream lists for each type and real-estate permits, holding the item even for the system administrator, who is the "entry owner", rechecking after later matrix changes, and who is notified of transfer.

---

## 2026-11-04 (86): Identity and profile: changing the phone by a request an administrator approves, verifying the new email, ending sessions when disabling two-step verification, and assignment overlap by area and unit (package P8, migration 0058, contract 0.12.6)

### Decisions
- **D156 (owner decision 2026-11-04):** The phone is a login identifier, so changing it is a **request an administrator approves** like email, and the user no longer edits it himself from "My profile".
- **Q158:** The new email is verified before its activation, the old and new emails are alerted, and email failure does not drop verification but a documented administrative procedure is used.
- **Q161:** Disabling two-step verification by oneself or by the administrator ends the other sessions and sends a security notification, and recovery codes are invalidated.
- **Q18:** Duplicate or overlapping assignment for the same user and role is prevented when area and unit are shared in an overlapping period, independent assignments for different areas or units are allowed, and bulk assignment skips the overlapping and shows the conflicts.

### Added
- **Migration `0058_p8_identity`** (and its mirror `db/sql/057_p8_identity.sql` matching literally), all its functions are SECURITY DEFINER owned by `pmis_identity_owner` with `SET search_path`, and all audit rows are via `log_audit_write`:
  - The `phone_change_requests` table (one pending request for each user, a unique pending number, and E.164 format or null to delete the phone) and the functions `idm_request_phone_change` (requires password success within a minute), `idm_cancel_phone_change`, `idm_decide_phone_change` (system administrator or a `users.edit` delegate for all areas, with a reason, not on their own account, and the delegate does not decide for an administrator or delegate, and uniqueness is rechecked), `idm_my_phone_changes`, `idm_phone_change_list`. The notifications `phone_change_requested` to the deciders and `phone_change_decided` to the user.
  - Verification columns in `email_change_requests` (code hash only, its expiry according to the `email_change.verify_hours` setting, default 24 hours, five attempts, `verified_via` = `code` or `admin_check`, and `identity_check`) and the two functions `idm_email_change_set_verification` and `idm_email_change_verify`. `idm_decide_email_change` with four parameters rejects approving an unverified email (`email_not_verified`) unless the administrator records the identity verification procedure, and the old three-parameter form from 0044 remains and rejects by the same rule. The `email_change_approved_verified` constraint on new requests.
  - `auth_totp_self_disable` returns the number of ended sessions and ends the other sessions (`two_factor_disabled`), and `idm_set_two_factor` at disabling ends all the user's sessions, and both write a `security_notice` notification.
- **API:** `POST /me/phone-change`, `DELETE /me/phone-change`, `GET /phone-change-requests`, `POST /phone-change-requests/{id}/decide`, `POST /me/email-change/verify`, `POST /me/email-change/resend`, and `identity_check` in the email decision. The mail port `apps/api/src/mail/mail.port.ts` (`MailPort`) with a provider that sends nothing until it is linked to the mail service in package P9 at merging; sending failure does not fail the request and is written in the system log. Messages carry no reason or password.
- **Q18 in API:** Overlap checking in `bulk-assign`, `bulk-update`, and `copy` compares dates, areas, and units, and `BulkItemIssue.conflicts` lists the conflicting assignments.
- **Interface:** The "Phone" section in "My profile" becomes a request (with password, with cancellation and the decision result), entering the email code and resending it, a "Phone changes" tab on the users page, and an "Identity verification procedure" field when approving an unverified email. In Arabic and English, with MSW mocking and the hybrid mode pass.
- **Tests:** `apps/api/test/p8-identity.test.ts` (phone request cycle and its rights, email verification, ending sessions, and overlap by area and unit), updating `self-profile.test.ts`, cases `tests/db-security/cases/A6_p8.sql`, and interface tests in `profile.test.tsx`.

### Changed
- **Contract 0.12.6 (non-additive for phone):** `PATCH /me/profile` no longer accepts `phone` (403 `field_read_only`), and `editable_fields` became `display_name`, `locale`, and `theme`. `EmailChangeRequest` carries the verification status, `MyProfile.phone_change` is new, and the error code `email_not_verified`.
- Cases `SP-10` and `SP-OK2` in `tests/db-security/cases/93_self_service.sql` were updated for the new rule (phone is not self-edited, and approving an unverified email needs a verification procedure).
- `owner-answers-2026-11-04.md`: the "My profile" line (phone by request, email verification, and ending sessions) and the role assignment line (Q18).

### Security
- `pmis_app` has no right on `phone_change_requests` and `email_change_requests` (the P8 block in `db/sql/app_grants.sql`), and the internal functions `idm_self_actor`, `idm_on_behalf`, `idm_email_verify_hours`, and `idm_security_notice` are not granted to it. The email code is stored as a keyed hash linked to the request.

### Open
- Owner questions Q300 to Q308 in `docs/spec/open-questions.md` (enforcing the overlap rule in the database, a different level on the same scope, deleting the phone by request, sessions after identifier change, email code lifetime, who is notified by email, M365 sessions at administrative disabling, the administrative override mark in audit, and staff register phone and contact phone).

## 2026-11-04 (85): Register framework: managed lists, new field types, and meetings (package P5, migration 0057, contract 0.12.5)

### Decisions
- **Owner answers Q12, Q104, Q111, and D108b (binding, 2026-11-04):** Lists are data with fixed codes, EN/AR labels, and deactivation instead of deletion, with migrating existing values without losing them; a meeting has an organiser, attendance, linked sites (or at project level), attached minutes, and structured follow-up actions; free text is a transitional solution only and is converted explicitly after review; RF height is a number in metres with an optional note.

### Added
- **Migration `0057_p5_register_framework`** (and its mirror `db/sql/056_p5_register_framework.sql` matching literally):
  - **Lists catalogue (Q104):** The tables `list_catalogues` (code, EN/AR name, `critical`, `status` under review or approved, `allow_other`) and `list_values` (a fixed code which is the text saved in registers, EN/AR labels, synonyms for old names, groups, order, deactivation). Each list field in registers is linked to a list (`register_fields.list_catalogue`), and `options` saves the effective codes so every old reader remains sound.
  - **Seeds:** Each list's values as the system uses them today (the field's closed list, otherwise the Setting list in Master with the same name, and every value saved in a register). **Approved by the owner:** the eight team specializations (Tower RT / Tower GF / Adaption / TE / Dismantle / Grid Power / Fiber / Survey, and the old text CW is a deactivated value because CW is a group), employee status Active/Inactive, and implementation status Done/Pending/N/A. **All other lists are under review** and work as they are.
  - **A critical list** accepts only its values, and if it has no effective value, final approval of every record in a register using it is rejected (`list_not_configured`). A non-critical list that was free text accepts another value as written and shows a `list_other` warning.
  - **Writing** is only via `admin_save_list_catalogue` and `admin_save_list_value` (system administrator or a `fields.edit` delegate for all areas, reason, If-Match, before-and-after audit via `log_audit_write`); the code does not change, code, label, and synonym do not repeat in the list, and a critical list keeps an effective value. Changing values issues a new template version.
  - **New field types:** `multi_user`, `multi_site`, `file`, `child_list`, `warehouse_item`, and `list_code`. A value is entered by code, label, or synonym, people by identifier, employee number, or email, sites by identifier or code within the user's areas, warehouse items by code, and each line in the sub-list takes a fixed identifier. At submission: a file field must point to a current file in the same register's documents (a written reference is not an upload), and a deactivated value remains only if it was in the previous version. `custom_check_value` accepts a catalogue list for custom fields.
  - **Meetings (Q12, Q111):** The fields `organiser`, `attendee_users`, `linked_site_ids` (empty = a general meeting), `minutes_file`, and `action_items_list` (action, person in charge, due date, status from ActionStatus, closing date, task link; a closed status requires the closing date). Date and title alone are mandatory. Old text fields are read-only until the explicit conversion `reg_meeting_convert`: once for each register, without duplicating an existing action, and audited (`meeting_legacy_convert`). Nothing converts to a task automatically.
  - **D108b:** The `rf_height_note` field (optional text) beside the numeric `rf_height` in As-Built; saved values are as they are.
  - **Templates:** `tpl_columns` outputs the new types (multiple values separated by ";", and file and sub-list columns are grey and not read), and a list accepting another value only warns in Excel.
- **Contract 0.12.5:** The `lists` tag, `GET/POST /list-catalogues`, `GET/PATCH /list-catalogues/{catalogue_code}`, `POST /list-catalogues/{catalogue_code}/values`, `PATCH .../values/{value_id}`, and `GET/POST /registers/{register_key}/records/{record_id}/legacy-conversion`; `RegisterField.list` and `columns`, the types `multi_user`, `multi_site`, `child_list`, and `warehouse_item`, `RegisterRecord.refs`, and the error code `list_not_configured`.
- **Interface (EN/AR):** The **Settings ← Lists** screen (lists, their status and sensitivity, values, addition, editing, and deactivation with a reason), new type inputs in the register form (people and site chips, choosing the minutes file from register documents, actions table), a "draft list" badge, and a window to review converting the meeting's old text. MSW mocking and hybrid pass for the new paths.
- **Tests:** `apps/api/test/field-types.test.ts`, cases `tests/db-security/cases/A5_p5.sql`, and `apps/web/src/pages/p5Registers.test.tsx`.

### Changed
- The contractors test uses the agreed specialization `Tower RT` instead of `CW` (CW became a group and a deactivated value), and the Optical Fiber test ignores the new `list_other` warning (the test values Open and Exchange are not in the lists under review) and keeps order warning checking as it is.

### Security
- The application role `pmis_app` is read-only on `list_catalogues` and `list_values` (`db/sql/app_grants.sql`). Resolution, update, trigger, and file checking functions are not granted to it.

### Open
- Q290 to Q296 in `docs/spec/open-questions.md` (mandatory minutes, attendance from outside the system, specialization groups, list values under review, critical lists, action statuses, task field lists).
- **Delivery to the documents package P6 (Q228):** The minutes file works when document slots are built for registers without a site; the check `reg_record_file_ok(entity, file)` needs only `document_slots.register_entity_id`.

---

## 2026-11-04 (84): Saved views on the server and sharing them, and server drafts (P10, migration 0065, contract 0.12.12)

### Decisions
- **Owner answer Q117 (binding according to D0):** Each user has private views no one else reads, not even the system administrator. Sharing a view with others needs the `views.share` permission (the grant `views`/`create`), seeded for the system administrator, team leaders, and project manager, and delegable. The creator chooses the audience within their scope only: "everyone" needs the permission for all areas, and a permission holder limited by areas shares with specific roles, groups, and people only, and the shared view does not carry an area filter outside their areas. The shared view does not grant access to masked data or columns.
- **Owner answer Q115:** View preferences remain local, and unsaved data is in memory with a leaving warning. Work data is not stored in localStorage. Saving a draft on the server is added with the user's permissions, with a "last saved" indicator and optional restoration. The draft is not a submission, approval, or input to any calculation.

### Added
- **Migration `0065_p10_saved_views`** (and its mirror `db/sql/064_p10_saved_views.sql` matching literally): the tables `saved_views`, `saved_view_targets`, `saved_view_versions`, and `user_drafts`, and the functions `sv_list`, `sv_get`, `sv_save`, `sv_set_active`, `sv_transfer`, `sv_versions`, `sv_import`, `dr_get`, `dr_save`, `dr_discard`, and `dr_list` (SECURITY DEFINER, owner `pmis_definer`, with `SET search_path`).
  - **View content:** Filters and columns (order, hidden, width, and density) and sorting, for each screen (`screen_key`): sites register, stream sections, each register (`register-<key>`), audit log, field changes, and security log.
  - **Column masking on the server for each reader:** A field column (`f:<code>`) that is unknown, deactivated, or masked by a field rule from the reader is removed from columns, filters, and sorting, and its count is returned in `stripped_columns`.
  - **Life cycle:** Each view has versions (who, when, what, and why), and each creation, editing, sharing, deactivation, restoration, ownership transfer, or import is written in the audit log via `log_audit_write` with before and after values. A view is deactivated and never deleted (a trigger prevents deletion, and the versions table is addition-only).
  - **Managing others' shared views** (editing, deactivation, and ownership transfer) needs `views.manage` (`views`/`administer` for all areas) with a reason.
  - **Ownership transfer on leaving:** When the owner becomes suspended, disabled, or deleted, their shared views transfer to their active direct manager, otherwise they remain with the mark "owner left" until the holder of `views.manage` transfers them.
  - **Import from the browser:** Old views saved in localStorage are transferred to the server as private views at first use, once for each local identifier, then deleted from the browser.
  - **Drafts:** For their owner only, saved 30 days after the last save (the `drafts.retention_days` setting), with a limit of 64 KB and 200 drafts for the user. Saving from a newer other window is rejected with 412. The API verifies at each save and read that the user still reads the task or register.
- **Contract 0.12.12:** The `saved-views` tag, the paths `GET/POST /saved-views`, `POST /saved-views/import`, `GET/PATCH /saved-views/{view_id}`, `POST .../deactivate`, `.../restore`, `.../transfer`, `GET .../versions`, `GET /me/drafts`, and `GET/PUT/DELETE /me/drafts/{draft_key}`. `views.share` and `views.manage` were added to `DelegableRight`, and `views` to `ModuleKey` examples.
- **API:** The unit `apps/api/src/views` and the permissions catalogue (the `views` unit and the two delegable rights).
- **Interface:** One component `components/SavedViews.tsx` for each list screen (sites register, all registers, audit log, and field changes), saving and applying filters and columns, showing "My views" and "Shared with me" with the owner's name, a sharing window (everyone, people, roles, or groups) and ownership transfer, and the marks "masked columns" and "owner left". The component `components/DraftBar.tsx` saves the draft automatically in the task drawer and register drawer, and shows the last save time and restoration. In Arabic and English, MSW mocking (`mocks/handlers.views.ts`), and the new paths in the hybrid mode pass list.
- **Tests:** `apps/api/test/saved-views.test.ts` (including that a user does not read another user's private view, nor does the system administrator), cases `tests/db-security/cases/A4_p10.sql` (SV-01 to SV-15), and `apps/web/src/pages/savedViews.test.tsx`.

### Security
- `pmis_app` reads the four tables only, and row security confines it to its own rows. Others' shared views reach it only via `sv_list` and `sv_get` after column masking. A package-specific line was added to `db/sql/app_grants.sql`.

### Open
- Owner questions Q420 to Q427 in `docs/spec/open-questions.md`: the permission and assignment units list, the meaning of "within their scope", who manages others' views, the view heir on leaving, masking fixed screen columns, importing old views, draft duration and scope, and the seeded grant.

## 2026-11-04 (83): Warehouse, work package P7: quarantining faulty returns, numbering service and fixing the document number, need status, and the two TE dispatch completion values (migration 0053, contract 0.12.1)

### Decisions
- **Owner answers Q105, Q106, and Q107 (2026-11-04, binding by decision D0), and decision D6 "both together":** The TE dispatch completion date is the date of the last approved TE DN for the site (Q65) and is used for comparison with Master, and a separate Workspace status (complete / short) is calculated against the site's approved need, and both values are shown together on the site page and in the warehouse screen.

### Added
- **Migration `0053_p7_warehouse`** (and its mirror `db/sql/052_p7_warehouse.sql` matching literally). All functions are SECURITY DEFINER with `SET search_path`, their owner is `pmis_definer`, and every settings write is with a reason and audited via `log_audit_write`.
- **Q105, quarantine:** A return with Faulty or Damaged status does not return to available stock; it is held in a new `quarantine` column outside `on_hand` and `available`, and a Good return alone returns to stock. The actual status for each return line is written (line status, otherwise document status, otherwise Good) on the line at posting time. A return note with the reason "Faulty or Damaged" is rejected at submission (`condition_required`) until each line's status is mentioned. Faulty return serial numbers remain "Returned" and do not become "In Stock".
- **Q106, numbering:** A numbering service independent of PDF: the tables `doc_sequences` (a pattern for each type and area, reset rule, area code), `doc_sequence_counters` (a counter for each year), and `doc_number_issues` (each number issued, and it is not issued twice even if its document is cancelled). The Q32 seed for Tripoli (`DN-CW-TR`, `RN-CW-TR`, `PAC-CW-TR`, `FAC-CW-TR`, `SL-CW-TR`) and assumptions for TE DN / RN and PL / OPEN / ADJ. A new movement without a number takes the next number for its type and area sequence (and issuance is audited `doc_number_issue`), and a unique manual number is still accepted. **After posting, the document number is fixed:** any editing or new register version changing it is rejected (`doc_no_locked`). The interfaces `GET/POST/PATCH /number-sequences` (system administrator or a `settings.edit` delegate for all areas; unknown keys are rejected; the next number does not go down).
- **Q107, need and codes:** `warehouse_item_need_rules.status` (`confirmed` / `pending_configuration`) and `warehouse_items.code_source` (`master` / `internal_provisional`). Confirmed is only what the owner mentioned (LPU Kit 2, Router 1, Cabinet 1, Battery 2), and the rest keeps its default value but is "awaiting configuration" and is never counted in "complete". A documented form for `quantity_rule` (unit counting method: for each TE site, for each RF sector for a WL supplier, for each MW link half; and the alternative group such as the three router models) and for `applies_when` (scope te_full / router_only according to Q6, delivery scenario, areas). The `warehouse_region_vendors` table (Setting tblRegionVendor, empty in Master) and `GET/PUT /warehouse/region-vendors`.
- **D6:** The `wh_site_dispatch(site)` function and the two interfaces `GET /warehouse/dispatch-status` and `GET /warehouse/dispatch-status/{site_id}`: the date (last approved TE DN) and need status (complete / short / pending_configuration / not_applicable) line by line.
- **`GET /warehouse/config-gaps`:** A list of the owner's missing data (needs awaiting configuration, temporary internal codes, regions without a WL supplier, regions without a numbering sequence).
- **Interface (EN/AR):** In the warehouse screen, two new tabs "TE dispatch" and "Missing settings", a "Quarantine" column in stock balance, "temporary internal code" and "need awaiting configuration" badges in the items list, editing need quantity, its status, and code source in the item window, and locking the posted document number in movements. On the site page, a "Warehouse" section with both values and need lines. MSW mocking, and hybrid mode pass for the new interfaces.
- **Tests:** `apps/api/test/warehouse-p7.test.ts` (faulty return unavailable, damaged in quarantine, numbering and locking, need status, DN date), cases `tests/db-security/cases/A3_p7.sql`, and `apps/web/src/pages/warehouseP7.test.tsx`.

### Security
- The application role `pmis_app` reads the new tables only (a new block in `db/sql/app_grants.sql`). It cannot issue a number outside movement creation (`doc_next_number` is not granted to it), zero a counter, remove a return from quarantine, confirm a need, or unlock a document number.

### Open
- Questions Q270 to Q281 in `docs/spec/open-questions.md`, including owner data (list C number 4): sector need quantities and MW link half, WL supplier for each region, manufacturer codes for generated items, and the other six area codes for numbering.

---

## 2026-11-04 (82): Documents, quality observations, and storage, work package P6 from the owner's answers (migration 0056, contract 0.12.4)

### Decisions
- **Owner decision D230b:** Self-approval is forbidden for QC snags alone: whoever recorded, found, or fixed a snag may not approve its closure. Rule B5 remains as it is for every other task and register.
- **Binding owner answers (D0):** Q195, Q199, Q226 to Q234, and the quality part of Q103, as in `docs/spec/owner-answers-2026-11-04.md`.

### Added
- **Migration `0056_p6_documents_snags`** (and its mirror `db/sql/055_p6_documents_snags.sql`, identical verbatim). Every write is a SECURITY DEFINER function with a fixed search path, and audit rows go through `log_audit_write`.
- **Q195 (scanning):** A file stored while the scanner is down (`pending_rescan`) stays in quarantine: download returns 409 `file_pending_scan`, and the ZIP bundle excludes it and lists it in `manifest.csv` (`storage_scan_states`). Register CSV export is internally generated content stored without the scanner (`putGenerated`), so a scanner outage does not stop all exporting. The installer enables scanning by default in a production installation (`PMIS_VIRUS_SCAN=off` or `MALWARE_SCAN=off` to turn it off explicitly).
- **Q199:** No byte leaves before verification of the GCM tag, and now also of the original plaintext size and SHA-256, in memory and in the encrypted temporary file (there is no plaintext temporary file).
- **Q226:** Rule B1 reads only approved, in-force purchase orders (neither draft nor cancelled). Outsourced in any order makes the PR email required; absence of an approved order, an empty delivery, or mixed values = "pending determination" (`determination_pending`), not "not required", and prevents task approval (422 `document_rule_pending`) unless the data entrant declares that the document applies.
- **Q227:** One document requirement per purpose: the document type placed on the task and on its source register is satisfied by a single file in either location (`shared_with`).
- **Q228:** Document slots on global registers (contractors, risks, meetings) without a dummy site; visibility comes from the register and the register module (`document_slots.is_global`, RLS policy `app_region_read`).
- **Q229:** The setting `documents.new_version_inherit` (default false, as built). When enabled, the new version retains approval of its unchanged slots with an audit record, and replacement returns them to L2. Cancelling a correction draft restores the previous approved files, keeps actual withdrawals, and does not fabricate an approval.
- **Q230:** Recording of the finder, fixer, and approver each separately (`found_by`, `fixed_by`, `approved_by`), and the new matrix row `quality_te` ("Quality - TE stream"), copied from the quality row.
- **Q231:** An L2 cell with the "all members" rule is respected for snags: every eligible approver votes (except the recorder, finder, and fixer), and the last vote closes the snag.
- **Q232:** The setting `qc.exif_tolerance_hours` (default 24) via `GET/PUT /settings/documents-qc`, and EXIF reading in Africa/Tripoli time. A fix photo with a future date beyond the margin is saved as "pending evidence" and is not counted until L2 accepts it with a note (`POST /snags/{id}/photos/{photo_id}/evidence`).
- **Q233:** The snag-type catalogue is fully editable: the stream (CW or TE or both) and the blocking rule (`always`, `by_severity`, `never`), and the severity catalogue `GET/PUT /snag-severities` (CRITICAL and MAJOR are blocking, MINOR is non-blocking, can be disabled but not deleted). Severity is mandatory when recording a snag, and a legacy snag without severity is conservatively treated as blocking, with a warning. QC_GENERAL remains the default type and always blocks.
- **Q234 and Q103 (quality):** The snag-type quality register and the QC snag are a single work entity with a managed 1:1 link (`snags.register_entity_id`): final approval of the register creates or updates the snag without duplication, and it closes only through the QC photo path; a register that no longer has an approved version cancels its open snag. `qc_link_backfill` links legacy registers, detects duplicates, and refers incomplete ones for review.
- **Contract 0.12.4:** The new routes and fields (`determination_pending`, `shared_with`, `inherited_approval`, `RegisterRecord.qc_snag`, the new snag fields, `quality_te`, error codes `self_approval_forbidden`, `document_rule_pending`, and `file_pending_scan`). UI in Arabic and English, MSW mocks, and hybrid-mode passthrough for the new routes.
- **Tests:** `apps/api/test/documents-snags-p6.test.ts`, updates to `documents-registers-snags.test.ts` and `storage-protection.test.ts`, cases `tests/db-security/cases/A2_p6.sql`, and `apps/web/src/pages/p6DocsSnags.test.tsx`.

### Changed
- Submitting a QC snag no longer ever closes it (B5 used to close it when the person held L1 and L2), and the function `qc_raise_snag` now has eight parameters (severity and finder).

### Security
- The application role `pmis_app` is read-only on `snag_severities`, `snag_level_voters`, and the new columns; the internal functions (linking, backfill, audit helper, twin-slot core, excluded-list) are not granted.
- Quarantine is permanent as before, no plaintext before verification, register files require the register module, and snag photos require the quality module.

### Open
- Q260 to Q268 in `docs/spec/open-questions.md`: the severity list, CW/TE type catalogues, precedence of the `quality_te` row, the directly recorded snag, the meaning of "unchanged" in inherited approval, acceptance of pending evidence, the other unresolved rules, cancellation of a register snag, and the ZIP bundle with files in quarantine.

---

## 2026-11-04 (81): Logs, monitoring, and mail service (work package P9, migration 0055, contract 0.12.3)

### Decisions
- Applying the binding owner answers (decision D0) to questions Q165, Q167, Q168, Q169, Q170, and Q171 from the 2026-11-04 file.

### Added
- **Migration `0055_p9_logs_mail`** (and its mirror `db/sql/054_p9_logs_mail.sql`, identical verbatim); all writing is through SECURITY DEFINER functions with `SET search_path`, and the application role neither reads nor writes the new tables directly (a new block in `db/sql/app_grants.sql`).
- **Q165: Role capabilities.** The column `roles.capabilities` with two values: `audit_full_reader` (reads the full audit log; seed PM) and `team_lead` (reads the audit log for their modules and regions while their assignment is in force; seed RFD_ACQ_TL, CW_TL, and TE_TL). Neither grants the security log. Only the system administrator sets them, via `PATCH /roles/{id}` (reason and fresh verification, audited as `role_capabilities_set`), and a delegate is rejected with `delegate_forbidden`. The two code-list settings are now fallback only as long as no role holds the capability.
- **Q167: Outbound mail service** (`apps/api/src/mail/`): a small dependency-free SMTP client (STARTTLS mandatory when requested with no downgrade, or direct TLS, and AUTH PLAIN/LOGIN), a `mail_outbox` queue retrying after 1, 5, 15, 60, and 240 minutes, then abandoning the message and notifying system administrators in-system, a `job_runs` row (`mail_send`) for every run containing mail, a system-log row for every message (address masked and body never logged), and an hourly limit per address. Security alerts are emailed to every active system administrator from severity `email_min_severity` upward; other notification kinds are in-system only unless listed in `mail.notification_kinds` (empty during development). Without `SMTP_HOST`, messages are recorded and not sent. New "Mail delivery" screen: channel status (not described as working before a successful test message with the current settings), a test message, and the outbox and resend with a reason. An external monitoring route `GET /health` with no session and words only.
- **Mail interface for package P8:** `MailService.sendToUser(userId, msg)` and `MailService.sendToAddress(address, msg)`, where `msg = { kind, subject, text, sensitive?, dedupKey? }`, and they write inside the request transaction.
- **Q168:** A configurable severity for every alert rule (the two mandatory rules are always critical), a new severity `info`, and trusted networks `trusted_networks` that soften the new-address alert by one severity without cancelling it and without affecting the other detectors, and a new rule `break_glass_used` (critical). Login rate limiting per address is now progressive: only failures count, 10 free within 15 minutes, then a wait doubling from two seconds up to 60 seconds, and a correct login does not count.
- **Q169:** `GET /reports/activity?format=xlsx` produces a workbook with six sheets (Summary, User Activity, Module Activity, Exports, Exceptions, and About) within the audit-log reader's scope, without the security log, text never becomes a formula, and it is audited as `report.activity_export`. An "Excel workbook" button on the report screen.
- **Q171:** Integrity checking as a monitoring job with progress (`log_integrity_runs`, and `POST /admin/log-integrity/runs`): nightly at 03:00 Tripoli time for both chains and on demand; the result, its scope, and the chain head are saved, and the head is appended to an anchor file outside the database (`LOG_ANCHOR_DIR`) against which the next check is compared (`anchor_mismatch`). Any break raises the mandatory alert `audit_integrity_failure`. New "Integrity checks" screen.
- **Installer:** `SMTP_*` and `LOG_ANCHOR_DIR` lines in `pmis.env` (written empty the first time and kept as they are on every update), the anchors directory, and documentation in `tools/install/README.md`.
- **Tests:** `apps/api/test/mail.test.ts` (a fake SMTP server inside the test), `apps/api/test/logs-p9.test.ts`, cases `tests/db-security/cases/A1_p9.sql` (27 cases), `apps/web/src/pages/logs/p9.test.tsx`, and MSW mocks and hybrid-mode passthrough for the new routes.

### Changed
- **Q170:** An audit-log or security-log export matching more than 100000 rows is rejected with 422 `too_many_rows` with the count (and the rejection is audited), and nothing is silently truncated; if the rows increase between start and execution, the job fails for the same reason.
- The in-request integrity-check button rejects a scope larger than `logs.integrity.sync_max_rows` (200000) with 422 `integrity_too_large` and directs to the job.

### Security
- No secrets in logs: the SMTP password is neither written nor displayed, server errors do not quote the AUTH line, message bodies enter no log, and a "sensitive" message (verification link) has its subject hidden on screen. Message headers are rejected if they contain a newline (no Bcc injection).
- Weakening any protection (lowering a severity, raising the mail limit, adding a trusted network) requires fresh verification and raises the alert `alert_settings_weakened`.

### Open
- Questions Q250 to Q259 in `docs/spec/open-questions.md` (notification kinds sent by mail, an external alert recipient, the retry schedule and hourly limit, message-body retention period, trusted-network softening, progressive-limiting numbers, splitting a large export, copying anchor files off the server, who sets role capabilities, exception-sheet content).

---

## 2026-11-04 (80): Package P1: SLA, calendar, gates, and scenario-based task applicability (migration 0052, contract 0.12.0)

### Decisions
- **Owner answers 2026-11-04 are binding (D0):** The P1 items were implemented: Q2, Q3, Q9, Q13, Q14, Q15, Q136, Q180 (the gates side), and the Q135 flag.
- **D4b:** Tentative holidays **are now counted as holidays**, and affected due dates show a **"Tentative date"** badge (an API field and a UI badge), corrected upon confirmation.
- **ADR 0015** (`docs/adr/0015-gate-date-conditions.md`): The gate date is the latest of the previous milestone and all applicable conditions, a gate log keeps the previous opening date, and suspension windows use effective dates. `docs/spec/rules.md` was updated (sections 2.2, 2.3, 3, and 4).

### Added
- **Migration `0052_p1_sla_calendar_gates`** (and its mirror `db/sql/051_p1_sla_calendar_gates.sql`, identical verbatim). All writing functions are SECURITY DEFINER with a fixed `search_path` and owned by `pmis_definer`, and the application role `pmis_app` is read-only on the new tables (the P1 block in `db/sql/app_grants.sql`).
- **Scenario-based task applicability (Q15, Q3):** The table `scenario_task_rules` (for each workflow version, task code, and scenario: `applies`, `na`, `sla_not_measured`, or `flag` with the flag expression). Seed: A1 and A3 are not applicable in Hot/Cold Swap (and in Expansion as agreed), Site RFI is not applicable in Hot/Cold Swap, D-1 is not measured in Swap, and flag rules from the task catalogue (CW, Tower, Adaption, Grid Power, Optical Fiber, and TE). Approved exceptions in `site_scope_exceptions` (reason, an optional approved Change Control record, and revocation without deletion).
  - `admin_apply_applicability(site, reason)`: Makes tasks not applicable or applicable again according to the scenario, flags, and exceptions, **does not touch an approved task or one under review or approval** (listed in `kept`), and is audited per task. No task is falsely marked complete: a restored task is opened through the normal opening path (predecessors and gate).
  - `scope_scenario_conflicts(site)`: Swap with any of AA:AD = Yes is a conflict that stops scope application (422 `scope_scenario_conflict`) until the flags are corrected or a scope exception is approved. The Master equation value (flags only) appears in the comparison only (`master_rfi`), and `baseline_proposal` follows the scenario.
- **D-1 (Q2):** A new start-event form `A|B` (the first not-applicable code is skipped): D-1 starts from `MS4|MS1`. A missing date is a data deficiency (the clock waits, never starts today). No SLA clock for D-1 in Swap (`SlaInfo.measured = false`).
- **Q135:** The column `pending_confirmation` on `sla_rules` and rule-set items; C-3 is marked "Awaiting SLA confirmation" (the inherited value 0/1 working day), and is excluded from the scorecard and penalties (read by package P2).
- **Q13 and Q136:** The end event is now editable in a rule-set draft (`end_event`): `gecol.installation_finish`, `hlc.installation_date`, `hlc.in_service_date`, and `task.layout_submitted_date`. A **Layout Submitted Date** field on B6 (`values.layout_submitted_date`, a written date not filled from another date, not in the future). The actual conversion of C-4 to the in-service date will be through a new rule version after parallel running (owner data C-7).
- **Q14:** The table `sla_master_columns`: the 45 SLA columns (D:AV) with the task code; B-10a and B-10b are both on B10 per Master O (RT/GF), and B-6 is marked "inherited value".
- **Q9:** The table `site_gate_events` (opened, closed, date_moved), written by `calc_gate_watch`; the previous opening date remains in the log.
- **Q180:** `cc_suspension_windows(site)` with effective dates (and approval dates in their absence), and the window [start, resumption). `gate_eval` uses it.
- **Q4:** The setting `calendar.official_confirmed` (default false, awaiting owner data C-1) shows the banner "The official calendar has not been confirmed".
- **Contract 0.12.0** (additive): `GET /sites/{site_id}/applicability`, `POST .../applicability/apply`, `POST .../scope-exceptions`, `POST .../scope-exceptions/{exception_id}/revoke`, `GET /sites/{site_id}/gate-events`, `GET/PUT /settings/scenario-rules`, and `GET /settings/sla-master-columns`; the new `SlaInfo` fields (`end_event`, `pending_confirmation`, `measured`, `tentative_holidays`, `due_date_tentative`), `SlaTaskRule.end_event`/`pending_confirmation`, `HolidaySummary.official_calendar_pending`, and error code `scope_scenario_conflict`.
- **UI (EN/AR):** A "Scope" section on the site page (RFI decision with the Master value, conflicts, tasks by scenario, scope application, exceptions, gate log), "Tentative date", "Awaiting SLA confirmation", and "SLA not measured" badges in the task table and drawer, the Layout Submitted Date field in the B6 drawer, end-event and suspension columns on the SLA screen, and the official-calendar banner. MSW mocks and hybrid-mode passthrough for the new routes.
- **Tests:** `apps/api/test/scenario-applicability.test.ts` (16 cases, in a dedicated `_p1` database), updates to `calc-calendar` and `calc-admin` for the new D-1 rule, cases `tests/db-security/cases/A0_p1.sql` (P1-01 to P1-20), and UI test `apps/web/src/pages/p1SlaScope.test.tsx`.

### Changed
- `gate_eval` uses suspension windows by effective dates instead of approval dates. `sla_resolve_start`, `sla_task_open`, `sla_task_close`, `admin_save_sla_rule_set`, `admin_publish_sla_rule_set`, `sla_item_changed`, `calc_gate_watch`, and `baseline_proposal` were redefined (CREATE OR REPLACE), and no earlier migration was modified.
- The D-1 rule was updated in place (`MS4` to `MS4|MS1`) as 0018 and 0042 did: a task whose clock has started keeps its start date. An audit row `sla_rule_migrated` for D1 and C3.

### Open
- Owner questions Q240 to Q248 in `docs/spec/open-questions.md` (who applies scope, seeded flag rules, what a Swap conflict stops, tasks in progress, activating the new B-6 rule, official-calendar confirmation, the gate log before 0052, suspension/resumption pairing, pending rules in the scorecard).
- Owner data is still required: the official Libyan calendar (C-1), the C-3 target and limit (C-6), and the C-4 conversion date and values (C-7). Current values remain as editable settings marked pending.

## 2026-11-02 (79): Converting three-level paths to L1/L2, and each stream's permits entered by its team (migration 0050, contract 0.11.4)

### Decisions
- **Owner decision (table "Three-level paths → L1/L2"):** Every item still open on a three-level snapshot moves to the two fixed levels: **the old final approver becomes L2 and the old review level drops away.**
- **Owner decision (table "Who enters permits (L1)" and Q90):** CW permits are entered by the CW team and TE permits by the TE team, and L2 is the team lead in the same stream.

### Added
- **Migration `0050_levels_convert_permits`** (and its mirror `db/sql/049_levels_convert_permits.sql`, identical verbatim) and the function `levels_convert_two(p_dry_run, p_sites)` (SECURITY DEFINER, not granted to the application role):
  - A task or register waiting at level 2 (review) moves to L2 (under approval), one at level 3 stays at L2, and one returned to L1 after rejection stays at L1 with a two-level snapshot.
  - L2 holders are the old final approvers only: the reviewer pin is cleared, review votes are deleted, and an "all members" constraint receives its votes from the L2 holders in a new round. L2 holders are notified.
  - No approved, cancelled, N/A, or bypassed item is touched. One audit row per converted item (before and after, and the reason "owner decision: two levels"). The version number rises, so whoever holds a stale screen gets 412.
  - The result does not repeat on re-running (idempotent), with a count-only option `p_dry_run`.
  - The old level-2 cell is now **retired** (`matrix_cells.retired_at`) with its data kept for history, and every new level-2 cell retires upon insertion.
- **Permits & HSE permits per stream:** The column `permit_types.stream` (CW or TE), the new matrix row `permits_hse_te` ("Permits and safety - TE stream") in the pattern of the scope rows in 0042 (`rules.scope_rows` with `scope_from = permit_stream`), and the current row `permits_hse` covers CW. Default holders: L1 site engineers (CW) or (TE), and L2 the CW or TE team lead, written only where the cell is missing, empty, or still the unmodified 0035 seed.
- **The engine in the database:** The trigger `b_reg_scope_entry` now includes permits: entering a TE-type permit (Access - TE, PTW - TE) by someone not holding L1 for the row `permits_hse_te` is rejected with `not_eligible_holder`, and the system administrator bypasses this only if the row has no holder.
- **Contract 0.11.4:** `permits_hse_te` in `MatrixRowKey`, and `used_levels` always `[1, 3]`. The matrix screen shows the new row in Arabic and English (mocks and tests updated).
- **Tests:** `apps/api/test/levels-permits.test.ts` (conversion at levels 2, 3, and 1 and approved, safe repetition, audit rows, rejection of a TE permit for someone CW-only and its acceptance for a TE user and TE-lead L2), cases `tests/db-security/cases/99_levels_permits.sql`, and `apps/web/src/pages/permitsStream.test.tsx`.

### Changed
- The dead "three levels" branch was removed from `usedLevels` in the matrix API. Support for displaying the history of old "review" steps remained in the engine, and nothing was deleted from history.

### Open
- Owner questions Q215 to Q222 in `docs/spec/open-questions.md` (default L1 roles for permits, the stream of types without a stream such as dismantle permits, single-level items, and others).

## 2026-11-02 (78): Site-register stream templates and the full Master template (migration 0051, contract 0.11.5)

### Added
- **Four templates for the site-register streams (Q73):** `TPL-SITE-DA` (design and acquisition), `TPL-SITE-CW` (civil works), `TPL-SITE-TE` (installation), and `TPL-SITE-CL` (handover and closure). One row per site: site number, then name, region, and delivery scenario in grey, then the stream's task fields in Master column order and with its names wherever a Master column exists (planned and actual dates, and written values such as the AAT engineer name, tower and conversion item status, and EIR and PAT checks, with the Master's dropdown lists). Every task has a planned date and an actual date, and dismantling (E1 to E3) enters no stream because it has its own register. The download can be prefilled with current task values in the caller's regions, and includes a "Columns" sheet stating for each column the Master column, the task, and whether it is read or not.
- **Grey columns are never read:** computed values, what the workflow sets itself (submission and approval dates), milestone dates, and fields owned by another register (as implemented for BU and EF, the supplier, and dates of tasks whose source is a register such as B1 to B3, C1 to C4, and D1). No writing through the template into registers: enter them in their register. A differing value in a grey column is reported with a warning and not read.
- **Upload passes through the same manual-entry rules:** Every cell is assigned to its task at its site. The database runs the real "save task" on the task itself inside a savepoint that is rolled back (the designated L1 entrant, edit permission, region, task status, date bounds, and the actual date not being in the future), then submission checks (actual date and mandatory documents). A task locked by a closed gate is rejected (Q81), one waiting for its predecessor or under review is held "awaiting prior approval", and an approved or not-applicable one is rejected. Non-blocking warnings: a negative duration (Q82), a date past the SLA limit, or a start after the end. The preview is one row per touched task with field-level differences, and errors per cell with the column header.
- **Submission to the normal L1 then L2 path:** The entrant (uploader) starts the held tasks and saves and submits each task with the same functions the task screen uses, so "via batch" appears in the task log and audit. L2 decides each row separately or all at once (`wf_approve`, `wf_review`, and `wf_reject`) with the same permissions, entrants, additional verification, gates, and successor tasks; return with a note sends the task back to L1. Held rows are skipped by "approve all" and released by a second submission. Self-approval requires the additional verification.
- **`TPL-MASTER`: The full Master layout as one approved template:** A "Master" sheet (187 columns in Master order and with its names) and a sheet for every register the caller is entitled to view, with the Master sheet names. On upload the file is split into a batch per stream and a batch per register sheet, grouped by `group_id`, each part with its own path. A column or sheet the system does not own is ignored with a warning (`UploadWarning`), and a part the caller is not entitled to import is skipped with the reason. Columns are matched by name, so adding a column does not break the file. Every row keeps its source (`Sheet!row`) and its differences, and is the input to the comparison report in parallel running (Q211).
- **Versions:** The database issues a new template version when something concerning it changes (a custom field, task, phase, or row in the mapping tables), an old-version file is rejected with a message naming both versions, and every download is audited.
- **Tables (data, not code):** `master_columns` (the 187 Master columns and their owner), `template_task_fields` (task fields and Master column number), `template_task_rules` (excluding E1 to E3, and B14 and D4b are computed), and `template_parts` (TPL-MASTER sheet names). Three new columns for upload batches: `stream_code`, `group_id`, and `part_sheet`, and six for their rows: `task_instance_id`, `task_code`, `warnings`, `ord`, `source_ref`, and `task_submitted_at`.
- **UI:** The templates page shows the Master template and the four stream templates before the register templates, with their kind and version, and a stream filter in batches. The upload dialog explains the task and Master-template rules, and after a Master upload shows its parts and warnings before opening the first batch. The batch review screen handles task rows: the difference with the field label, warnings, hold reasons (task under review or waiting for its predecessor), opening the task, the sibling-batch strip for the Master file, and the row source. Arabic (RTL) and English. MSW mocks for stream and Master upload, batch submission, and its decisions.
- **Contract 0.11.5:** No new route (so no change to hybrid-mode passthrough). `Template.template_kind`, `ImportBatch.stream`, `group_id`, `part_sheet`, `parts`, and `warnings` in the upload response, `ImportRow.task_code`, `task_id`, `site_id`, `warnings`, and `source_ref`, `UploadWarning`, new hold reasons (`open_submission` and `predecessor_open`), the `stream` and `group_id` parameters in `GET /import-batches`, and the source `master_template`.

### Security
- `pmis_app` reads the new mapping tables only. The register preparation, submission, and decision functions were renamed and `pmis_app` execution was revoked from them (called through a dispatcher that chooses by batch kind), and the stream-task functions (row preparation, entry, submission, and decision) are not executed by `pmis_app`. `wf_step` saves a batch row only if it belongs to the same task. The API does not write to `audit_log` directly: download goes through `log_audit_write`. Cases `tests/db-security/cases/98_templates_streams.sql` (32 cases).

### Open
- Questions Q205 to Q212: mapping Master columns to tasks where there are two, the template row's need for the actual date because it is submitted, a mapping-table management screen, the difference between gate-locked and waiting-for-predecessor, starting a held task, what the Master does not write (scope and baseline), the comparison report in parallel running, and writing through registers.

## 2026-11-02 (77): Stored-file protection: encryption at rest, malware scanning (ClamAV), purging expired export bundles, and encrypted backup (migration 0048, contract 0.11.2)

### Decisions
- **Stored files are encrypted at rest (Q134).** Every file written (documents, blank forms, compressed export files) is encrypted with AES-256-GCM using a random data key per file, and the master key `FILE_ENC_KEY` is not stored in the database. Legacy unencrypted files remain readable until encrypted by a one-time command.
- **Virus scanning before storage (Q134).** Every upload passes through clamd. An infected file is rejected with 422 `file_rejected` with reason `malware`, nothing is stored, and a system-log record and a `malware_upload` security alert for system administrators are written. When clamd is unavailable: `fail_closed` (the default) rejects with 503 `malware_scan_unavailable`, and `fail_open` accepts the file and marks it for nightly rescan.
- **File backup: restic, not rsync.** It encrypts the repository itself, applies the retention policy (14 daily, 8 weekly, 12 monthly) with one command, and sends to another building by path or SFTP. rsync copies without encryption and without version history.

### Added
- **Migration 0048 (`storage_protection`)**, and its mirror `db/sql/047_storage_protection.sql` (identical byte for byte). The table `stored_object_meta` (the envelope: wrapped key, master-key number, nonce, GCM tag, SHA-256 fingerprint of the original content, scan state), all read and written through `storage_*` functions owned by `pmis_definer`, with `pmis_app` having no direct access to the table. The alert rule `malware_upload` was added to `security_alerts`. The column `document_export_jobs.purged_at`.
- **Purging expired export bundles (item 3).** A nightly job at 03:00 (Tripoli time) deletes the stored object for every compressed export past `expires_at`, and the row remains with `purged_at`. Download afterwards returns 410 `export_expired` as before. Recorded in `job_runs` as `storage_purge`.
- **A nightly rescan check** at 04:00 for files marked `pending_rescan` (job name `malware_rescan`).
- **Maintenance tools** (`storage-cli.js`): `encrypt-legacy` (one-time encryption, repeatable, with SHA-256 fingerprint verification), `rewrap` (key rotation: re-wrapping data keys only), `rescan`, `purge-exports`, and `verify` (decrypting all objects and comparing fingerprint and size, for the restore drill).
- **Installer**: `FILE_ENC_KEY` is generated and kept as `TOTP_ENC_KEY` is kept. And two optional steps: `install-clamav.sh` (clamav-daemon, clamav-freshclam, the service unit, and startup ordering) and `install-file-backup.sh` (restic and a nightly 02:30 timer). Updates preserve their settings.
- **Tests**: 21 unit tests (encryption and decryption, tamper detection, legacy file, key rotation, EICAR, fail_closed and fail_open, export cleanup, re-encryption, verification) with a fake clamd server on a unix socket, and two envelope-table tests through the database functions; 7 database-security cases in `tests/db-security/cases/97_storage_protection.sql`.
- **Documents**: `infra/RUNBOOK.md` (activation, backup repository, re-encryption, rotation, restore drill), and `infra/restore-drill.md` (drill record).

### Changed
- **Contract 0.11.2**: The new error code `malware_scan_unavailable` (503), the new reason `malware` in 422 `file_rejected`, and downloading a quarantined file returns 404.
- `StorageService.store` keeps the functions `put`, `putFile`, `get`, and `remove` as they were; `putStream` was added. Scanning runs on `put` (user upload) only; generated files (`putFile`) are not scanned.
- `apps/api/.env.example`, `tools/install/README.md`, and ADR 0008 (amendment 2026-11-02).

### Security
- The master key is required at startup (`FILE_ENC_KEY`). Losing it makes stored files unreadable even from backups, so a copy is kept off the server (procedure in RUNBOOK section 1).
- The rejection log contains the object path, signature name, and fingerprint, and does not contain file content.
- Streaming encryption with a single GCM tag at the end: modification is detected at the end of the stream, so bytes may arrive before detection (Q199).

### Open
- Q195: The default for malware scanning and export and register exemption from scanning.
- Q196: The full database copy (pg_dump) and WAL archive do not exist in the repository.
- Q197: A second copy of objects in another building (MinIO replication).
- Q198: Keeping the master key off the server, and who holds it.
- Q199: Single-tag streaming encryption design versus a chunked format.

---

## 2026-11-02 (76): Documents follow-up from owner answers Q130, Q131, and Q132 (migration 0047, contract 0.11.1)

### Added
- **Q130, conditional documents govern alone:** A new yes/no field in the site register `near_airport` (near an airport), a site custom field edited under the ordinary custom-field rules via `PATCH /sites/{id}` (site-edit permission in the region and the field rule, with ETag and before/after audit), shown on the site page ("Site data"). The civil-aviation permit rule in A3 (`site.custom.near_airport`) now reads it, and the B1 rule (`procurement.delivery`) reads the execution method of the site's procurement register (B1 source scopes), so the two documents alone appear, and the manual "this document applies" remains available.
- **Q131, document slots on register records:** The slot is linked to the logical register (`entity_id`) so it follows all its versions, and is built from document-library placements whose target is `register` (and the record type when the placement specifies it: `record_type`). A trigger on `register_records` rejects submission while a mandatory slot is missing or rejected (`mandatory_slots_missing`), slot states move with review and approval as with tasks (under review, approved with approval date, rejection returns them uploaded, and slots the reviewer names are rejected with their reason), and a new version reopens approved slots with their files. Upload, withdrawal, versions, download, and audit use the same code (`doc_attach_file` and `doc_withdraw_file`), and a register linked to a task stays on its task's slots. New endpoints `/registers/{key}/records/{id}/slots...`, a "Documents" section in the register drawer reusing `DocSlots`, and the submit button disabled until mandatory slots are complete.
- **Q132, QC snag fix photos:** The snag endpoints present in the contract were built: snag types with photo rules (minimum, shot types, formats, size), recording the snag, uploading and withdrawing fix photos, submission, approval (closes the snag, with re-verification), rejection with a mandatory note returns it to level one. The two levels come from the quality-register row in the responsibility matrix, with B5 self-approval. A photo taken before the snag was recorded is rejected by EXIF date with a one-day allowance (no timezone in EXIF), and a photo with no date is accepted with an "capture date unknown" mark for level two. The rule remains that an open snag prevents preliminary and final acceptance of its stream. A "QC snags" tab on the site page, and a default type `QC_GENERAL`.
- UI in Arabic and English and in light and dark modes, MSW mocks (`src/mocks/handlers.qc.ts`), and the new routes in the passthrough list to the real server.

### Security
- `pmis_app` is read-only on the new tables and on `snags`, `snag_photos`, and `snag_types` (closing a snag or lifting an acceptance block by direct write is no longer possible), and every write is through SECURITY DEFINER functions with `SET search_path`. A stored snag photo is neither deleted nor does its content change. New security cases in `tests/db-security/cases/96_documents_registers_snags.sql`.

### Changed
- Contract 0.11.1: `DocumentPlacement.record_type`, `DocumentListItem.register_key` and `register_entity_id`, `SiteDetail.custom_fields`, `Snag.scope`, `allowed_actions`, `photos_missing`, `self_approval`, and the `cancelled` state, `RejectRequest.rejected_slots` works on register-record rejection, and the snag `review` endpoint is unused (two levels).
- The site version (ETag) now depends on the last-change time in milliseconds.

### Open
- Questions Q225 to Q234 in `docs/spec/open-questions.md` (who edits the site field and whether it is approved, the B1 rule with several procurement registers, documents of a task-linked register, global registers without a site, the new version, who records the snag, "all members" voting, the future-dated photo, the default snag type, the relationship between the snag-type quality register and the QC snag).

## 2026-11-02 (75): Dashboard after owner answers Q118 to Q127 (migration 0046, contract 0.11.0)

### Decisions
- **Q118:** The central project-status items (1.3, 1.5, 3.2 to 3.9, 6.1, 6.6, 7.7, and 8.1) take a **manual percentage** entered by the project manager, counted in the headline figure at its weight.
- **Q121:** Factors D (mandatory-document completeness) and I (critical issues) were adopted in the project health index, and the "draft" mark was removed.
- **Q122:** **Delay-attribution periods** on the task (from, to, party) recorded by the reviewer, and suspension days are subtracted from the delay.
- **Q126:** A **view** filter (civil works / installation / operation and maintenance) beside the stream filter.
- **Q127:** Export in **Excel** format, the weekly snapshot **every Sunday**, and the **month-end** snapshot on the last day of every month.

### Added
- **Manual values (Q118):** Table `ps_manual_values`: for each entry a percentage from 0 to 100, an effective date (today or before), and a reason, and a version number per item. An entry is neither edited nor deleted; correction is a new entry, and the record is kept in full. Every entry is written to the audit log via `log_audit_write` with the value it replaced. The value in force on a date is the entry with the latest effective date on or before that date. A manually measured item is counted at its weight in all project-status figures, and `meta.central_items_hidden` counts only weighted items with no value, becoming 0 when all values are entered. A saved snapshot reads the values known when it was taken, so a later backdated entry does not move it. **Who enters:** the project manager (role codes in the setting `dashboard.manual_items.roles`, default PM, on an all-regions assignment), the system administrator, or whoever holds `dashboard.project_status` edit for all regions (grant or delegation). New screen `/dashboard/manual-items`, and a "Manual items" button on the dashboard. Routes `GET /project-status/manual-items` and `POST /project-status/manual-items/{item_code}/values`.
- **Delay-attribution periods (Q122):** Table `task_delay_periods` and the functions `delay_period_add` and `delay_period_void`. The period is recorded by the task reviewer (L2 holder), the system administrator, or whoever holds `dashboard.delay` edit in the task's region. The party: GECOL, HLC, the client, the contractor, an external party (with the party name optional), or the internal party. Two periods on the same task do not overlap, a period is voided with a reason and not deleted, and all of this is audited. **Delay attribution is now day by day:** working days after the due date, minus approved suspension days in the change register (from the suspension approval date to the day before resumption approval), are attributed to the party of the period covering them, otherwise to the 0039 rule. New fields: `suspended_working_days`, `period_working_days`, `periods_count`, and item type `period`. A "Delay" panel in the task drawer. Routes `GET/POST /tasks/{task_id}/delay-periods` and `POST /tasks/{task_id}/delay-periods/{period_id}/void`.
- **View filter (Q126):** The parameter `view` in `GET /dashboard` and its export, from the existing `workflow_views` definitions: it keeps sites having an in-force task from the view, the view's milestones in the production line, and the view's tasks in SLA and delay attribution. `filters.views` gives the list.
- **Snapshot scheduling (Q127):** Table `dash_snapshot_runs` records (date, kind) once, and the functions `dash_snapshot_kinds`, `dash_snapshot_due`, and `dash_snapshot_scheduled`. The weekly snapshot is on Sunday (setting `dashboard.snapshot_weekday`, 0) in Tripoli time, and the month-end snapshot on its last day. A date is not captured twice even if it is both a Sunday and month-end. The daily job captures what it missed within 7 days (`dashboard.snapshot_catchup_days`). `ProjectStatusSnapshot.kind` and `basis.snapshot_kinds`, and the snapshot chips on the dashboard show the kind.
- **Excel export (Q127):** `GET /dashboard/export` writes an xlsx file by default with the exceljs library (a `Dashboard` sheet and an `About` sheet), and text cells are always text, never a formula. `format=csv` keeps the CSV file. A format selector beside the export button.
- Tests: `apps/api/test/dashboard-owner-answers.test.ts` (hand-calculated figures for manual values and attribution periods, and scheduling with fixed dates, in its own `_dash2` database), security cases `tests/db-security/cases/95_dashboard_owner_answers.sql` (DA-01 to DA-17), and `apps/web/src/pages/dashboardOwnerAnswers.test.tsx`.

### Changed
- Contract 0.11.0. The default export format is now xlsx instead of CSV.
- `health.draft` and `meta.health_draft` are now false, and the "draft" badge was removed from the health-index card. The delay-attribution card remains "draft".
- `dash_snapshot_weekly()` (called by the daily job) follows the new scheduling instead of "7 days since the last snapshot"; the setting `dashboard.snapshot_every_days` is no longer used.
- Pre-migration snapshots were recorded as weekly.
- UI in Arabic (RTL) and English, light and dark. MSW mocks for the new routes, added to the hybrid passthrough list (`src/mocks/realApi.ts`) and to the test that matches the list.

### Security
- `pmis_app` reads the three new tables only (`db/sql/app_grants.sql`); writing is through SECURITY DEFINER functions owned by `pmis_definer` with `SET search_path`. The three tables are append-only: a trigger prevents update and deletion (for a period, only stamping its voiding once is allowed). The API does not write to `audit_log` directly.

### Open
- Q175 to Q187 in `docs/spec/open-questions.md`: manual values in region and site figures, who enters them, plan and SPI with manual items, backdated entry, suspension precedence over the period, suspension dates, a late task with no due date, who records periods, the "draft" mark for delay attribution, contractor naming, view milestones, snapshot catch-up, and the Excel file shape.

---

## 2026-11-02 (74): UI: logs and monitoring (audit log, field changes, online users, alerts, jobs, deployments, activity report)

### Added
- **A new "Logs and monitoring" section in the administration menu** comprising: audit log, field changes, login and security log, online now, security alerts, job runs, deployments, and the monthly activity report. Each person sees only what they are entitled to: audit log, field changes, and the report for whoever holds `view_audit` (or the system administrator), the security log for whoever holds `view_security_log`, and the rest for the system administrator only. A badge with the open-alert count beside "Security alerts" (fetched without counting it as activity).
- **Audit log:** A table with filters (who, action, entity, site, region, date, via, IP, text search), column control, saved views, and a row drawer showing before/after with highlighting of changed fields, device, IP, session, login method, MFA, "on behalf of", and the self-approval mark. An "Export" button (route `/audit-log/exports`) and an "Integrity check" button showing chain breaks.
- **Field changes:** One row per changed field (who changed it, from what to what, when, from which device) with the same filters plus "field".
- **"This field's history" button:** A small icon beside the field value in the task drawer and register drawer opens a dialog with the changes (old ← new, who, when, device icon, via). It appears only for whoever reads the audit log (B4), and data is fetched only on opening.
- **Online now:** Active sessions with device and login method, and ending a session with a mandatory reason and step-up re-verification, with optimistic update and rollback on failure. **Security alerts:** filtering open/acknowledged and acknowledgement with a note. **Job runs** and **deployments:** two read-only tables. **Monthly activity report:** month selection, a table per user, a list of sensitive changes, and CSV export from the browser (with formula disabling).
- **Security log:** Device and session columns, and moving it to the new section.
- UI in Arabic (RTL) and English, light and dark, and suitable for phones. MSW mocks in `src/mocks/handlers.logsWeb.ts` with synthetic data (different devices, IP addresses, and vias, and self-approval). Vitest tests for every screen, and `e2e/logs.spec.ts` (en/light and ar/dark).

### Open
- The following routes are not yet in `contracts/openapi.yaml`, and their types are hand-written in `src/api/logs.ts`: `/audit-log/field-changes`, `/audit-log/field-history`, `/admin/sessions`, `/admin/sessions/{id}/end`, `/admin/job-runs`, `/admin/deployments`, `/admin/security-alerts`, `/admin/security-alerts/{id}/ack`, and `/reports/activity`.
- The current `/audit-log` contract lacks: the parameters `region_id`, `via`, and `ip` (sent by the UI), and the fields `via`, `device`, `user_agent`, `session_id`, and `auth_method` in `AuditEntry` (read by the UI if present). And the `/audit-log/exports` contract lacks the same filters. The `actor_id` filter description needs the user identifier (uuid).
- `SecurityLogEntry` does not carry `device` (the UI infers device type from `user_agent` until it is added).
- The old "Online users" screen inside "Users and roles" (`/sessions/active`) remains as it is until merging it with the new screen (`/admin/sessions`) is decided.

---

## 2026-11-02 (73): Institutional logs core (migration 0045, contract 0.10.0)

### Added
- **Request context reaches the database:** In every transaction the API sets `app.ip`, `app.user_agent`, `app.request_id`, `app.session_id`, `app.auth_method`, `app.mfa`, `app.stepup`, `app.via`, and `app.device` beside `app.user_id`. A BEFORE INSERT trigger on `audit_log` fills from them the address, browser, request number, session, login method, MFA, channel (`manual`, `template`, `bulk`, `api`, and `job`), device (browser, system, type), and module, so every current or future SECURITY DEFINER function records the device without modification (including the migration 0044 functions and the `email_change_requests` table). Background jobs record `via = job` and the job name.
- **Field-level change log:** Table `audit_field_changes`, filled by an AFTER INSERT trigger: one row per changed field, with one level of flattening (`data.x` becomes `x`) and the field label in Arabic and English from register fields and custom fields, ignoring technical keys (a list in the setting `logs.field_changes.ignore_keys`). A register record is identified by its logical identifier `entity_id`, not the version identifier. Append-only. New endpoints: `GET /audit-log/field-changes` and `GET /audit-log/field-history`.
- **Hash chains:** The audit log and security log are sealed on commit (`audit_log_chain` and `security_log_chain`, hash = sha256(previous || canonical row)) under an advisory lock; existing rows were linked in identifier order. `GET /audit-log/integrity` and `/security-log/integrity` verify and list breaks, every check is audited, and a break raises the alert `audit_integrity_failure`.
- **Login and security log:** Table `security_log` (append-only, chained), written by `sec_log_write` (owner `pmis_identity_owner`) and triggers on sessions, passwords, 2FA, and recovery codes: successful and failed login, lockout, logout, session expiry and administrator termination, 2FA success and failure, recovery-code use, registration, additional verification, password change and reset. The written identifier is stored masked only (`?x***#<12 hex>`) and the database rejects raw text. A `SecurityLogService` service for the new login endpoints.
- **New endpoints:** `GET /admin/sessions` and `POST /admin/sessions/{id}/end` (beside the existing `/sessions/active`), `GET /admin/job-runs` (table `job_runs`), `GET /admin/deployments` (table `deployments`, written by the installer after migration), `GET /admin/security-alerts` and `POST /admin/security-alerts/{id}/ack`, `GET/PUT /settings/security-alerts`, `GET /reports/activity` (JSON only), and log-export download `GET /audit-log/exports/{id}/download` and `/security-log/exports/{id}/download`. And the endpoints present in the contract were built: `/audit-log`, `/audit-log/exports`, `/security-log*`, `/system-log`, `/sessions/active`, `/sessions/{id}/revoke`, `/users/{id}/sessions/revoke`, and `/settings/log-retention`.
- **Security alerts:** A job every 5 minutes evaluates: repeated failed login attempts for an identifier or address, login from a new address, a large export, a change in the system-administrator set, retention reduction; each alert once, with an in-app notification to system administrators. Thresholds are settings with allowed ranges.
- **Retention:** A daily job deletes the system log and security log older than the setting (minimum 90 and 365 days); reduction requires a reason and additional verification and raises a mandatory alert. The audit log and field changes are never deleted.

### Changed
- Audit-log reading per decision B4 inside the database: system administrators and the project manager everything, a team lead their modules and regions only, and the rest through a `view_audit` grant. Every read is audited.
- The values `manage_users` and `view_security_log` are now stored in `PermissionAction` (database and Prisma).
- The header `X-PMIS-Screen` records the session's current screen (online now).

### Security
- `pmis_app` writes no log: INSERT on `audit_log` and `system_log` and every privilege on the new tables were revoked from it; API rows pass through `log_audit_write` and `log_system_write`. It cannot forge a hash, move the chain head, or read the security log without a grant. New cases in `tests/db-security/cases/94_logs_core.sql`.

### Open
- Questions Q165 to Q171 in the work report (team-lead roles, the module of rows with no module, mail for alerts, xlsx for the monthly report, the sealing position).

## 2026-11-02 (72): Self-service "My profile" page: data, email-change request, password, and two-factor (contract 0.9.2, migration 0044)

### Decisions
- **Owner decision (2026-11-02):** Every user edits their own data from the "My profile" page in the user menu, and administrative data remains with the system administrator.
- **Two-factor is free to enable and conditional to disable:** Any local user enables it themselves without a manager enrolment code, and disables it with password and code, **unless the administrator enforced it**. Amending the line in `owner-answers-2026-11-04.md` that said "administrator only", and adding the second amendment to ADR 0014 with its security reasons.

### Added
- **Self-editable fields:** Display name, phone (in E.164 format, unique), language, and appearance. Every change is audited with its before and after values. **Administrator-only fields:** employee number, email, status, roles, team, regions, department, and direct manager; sending any of them is rejected with 403 `field_read_only`.
- **Email change is a request the administrator approves:** The user sends the new email with the password, and it is saved "awaiting approval". The system administrator or a delegate with `users.edit` for all regions approves or rejects with a reason; no one decides their own request, and a delegate does not decide an administrator's request. The login email changes only on approval, with uniqueness checked at request and at approval. An in-system notification to administrators at request and to the user at decision. The user can cancel their request while it is pending.
- **Password from the profile:** Requires the current password and follows the same policy and the same lockout (5 wrong attempts lock for 15 minutes), ends the other sessions and keeps the current one, for local accounts only; an M365 user sees a note.
- **Self-service two-factor:** Enabling requires a full local session and fresh password confirmation, then the QR code and manual key, then the first code, then recovery codes once; other sessions end. Disabling is with password and code (or a recovery code), and is rejected with 403 `two_factor_enforced` if the administrator enforced it. Administrator enabling makes it "enforced", and the administrator can set or remove the enforcement mark with a reason and identity confirmation.
- **Contract 0.9.2:** `GET/PATCH /me/profile` (ETag and `If-Match`), `POST /me/password`, `POST/DELETE /me/email-change`, `GET /email-change-requests`, `POST /email-change-requests/{request_id}/decide`, `POST /me/two-factor/enrol/start` and `/confirm`, `POST /me/two-factor/disable`, `PUT /users/{user_id}/two-factor/enforced`; the fields `User.two_factor_enforced` and `Session.two_factor.enforced`; error code `two_factor_enforced`; notification kinds `email_change_requested` and `email_change_decided`.
- **Database:** Migration `0044_self_service_profile` (and its identical copy `db/sql/043_self_service_profile.sql`): the column `user_totp.enforced` and its constraints, the table `email_change_requests`, and the functions `idm_update_own_profile`, `idm_request_email_change`, `idm_cancel_email_change`, `idm_decide_email_change`, `idm_my_email_changes`, `idm_email_change_list`, `idm_set_two_factor_enforced`, and `auth_totp_self_*`, all SECURITY DEFINER with owner `pmis_identity_owner` and `SET search_path`. Replacing `idm_set_two_factor` with the same signature to make enabling enforced.
- **UI:** A "My profile" page with data, email, password, and two-factor sections, in Arabic (RTL) and English and both appearances; an "Email changes" tab in Users and roles for approval or rejection; a two-factor enforcement button and its badge on the user page; MSW mocks; updating the passthrough list to the real server.
- **Tests:** A new API suite `self-profile.test.ts`, database-security cases `93_self_service.sql`, and UI tests `profile.test.tsx`.

### Security
- `pmis_app` has no right on `email_change_requests` or on `user_totp`, and does not write `users.display_name` or `users.email` directly.
- Self-enabling verifies in the database the user's own session and fresh identity confirmation, and the displayed secret is bound to that session for 10 minutes. Self-disabling verifies in the database password success then the code within the last minute. The `auth_session_create` guard did not change.
- The email request verifies in the database password success within the last minute, and wrong attempts count toward the login lockout.
- Secrets remain encrypted with `TOTP_ENC_KEY` as they are.

### Open
- Q155 to Q161 in `docs/spec/open-questions.md`: the Arabic name and job title (the employee register is not built in the server), phone change without approval, email change for M365 accounts, notifying the old email, the non-enforced "awaiting setup" state, enforcing existing rows, and ending sessions on self-disabling.

## 2026-11-02 (71): Installer: using the Let's Encrypt certificate already on the server in place (option 4)

### Added
- **A new option 4 in the installer's certificate step:** "A Let's Encrypt certificate already on this server, used in place". Options 0 to 3 keep their numbers.
- **The certificate stays where certbot keeps it and is not copied:** The installer lists the names under `/etc/letsencrypt/live/` (ignoring `README`), verifies the presence of `fullchain.pem` and `privkey.pem`, the key matching the certificate, its not being expired (`openssl x509 -checkend 0`), and its covering the server name, and shows the subject, SAN, and expiry date. Any failing check stops the installation before any change.
- **`server_name`** equals the certificate name by default, and another name is written only if the certificate covers it.
- **Renewal hook:** `/etc/letsencrypt/renewal-hooks/deploy/reload-nginx` is installed (reloads nginx after every renewal), and it is idempotent. If another hook with the same name exists, `reload-nginx-gsdn-pmis` is written beside it, and no hook with different content is replaced.
- **Non-interactive running:** `TLS_MODE=le-existing` (or `4`) with `TLS_LE_NAME=<name>` skips the certificate question alone, and the remaining questions stay as they are.
- **Saving:** The choice is saved in `install.conf` (`PREV_TLS_MODE` and `PREV_LE_NAME`, with no secrets), so `update.sh` and the next run preserve it, and option 0 works with it. A site manually bound to `/etc/letsencrypt/live/<name>/` is recognised as option 4 even before `install.conf` exists.
- **Test:** `tools/install/test-le-existing.sh` runs the option-4 functions on a fake `/etc/letsencrypt` tree in a temporary directory (a sound certificate, an expired one, a mismatched key, an empty directory, an IP certificate, a name attempting to leave the directory, interactive and non-interactive selection and update, and the hook). It needs `openssl` only.
- **Documentation:** A new `tools/install/README.md` describing options 0 to 4.

### Changed
- **nginx path:** Before writing the nginx site, the current site is saved, so if `nginx -t` rejects the new configuration the previous site is restored and nginx is not reloaded, then installation stops with a clear message.
- **`install.conf`:** Now writes `PREV_TLS_MODE` and `PREV_LE_NAME`, and the next run reads them.

### Security
- The certificate name is accepted with the characters `A-Z a-z 0-9 . _ -` only, and `..` and paths are rejected, because the name enters file paths and the nginx configuration.
- Private keys are read in place and not copied, and the installer does not change their permissions.

### Open
- The full installation and rollback on nginx failure were not tested on a real server (the installer cannot be run here): the test covers the certificate, hook, and selection functions only.

## 2026-11-02 (70): Gate-lock exemption list, and the team-specialization to procurement-order-scope matching table (Q97) (contract 0.9.1, migration 0043)

### Decisions
- **Gate-lock exemption list (owner decision 2026-11-02):** Added to `calc.gate_lock_exempt_tasks` beside C1 to C4 the tasks D1 (TE access permit), the warranty and final-acceptance tasks B14, B15, and D18, and the dismantling tasks E2 and E3. These tasks are no longer locked by a closed gate. (The owner also marked "nothing"; the answer was read as adding the three groups, and confirmation is in Q140.)
- **Q97 (default accepted):** Procurement verifies that the team specialization matches the order scope through a matching table in settings edited by the administrator, and a non-matching order is rejected.

### Added
- **Database:** Migration `0043_gates_scope_match` (and its verbatim-identical copy `db/sql/042_gates_scope_match.sql`):
  - Merging the six codes into the setting's current value without overwriting it: only missing codes are added, and the administrator's additions and prefixes (such as `C*`) and their order remain. Tasks the gate was holding that became exempt are opened by the same opening mechanism (`calc_release_gated`).
  - Three tables: `team_scope_match_meta` (specialization columns in their order and the version), `team_scope_match_scopes` (scopes in their order with an "exempt" mark), and `team_scope_match` (a cell for each scope × specialization: allowed yes / no). `pmis_app` reads only (updated `db/sql/app_grants.sql`).
  - The sole writer `admin_save_team_scope_match` (SECURITY DEFINER, owner `pmis_definer`, `SET search_path`): the system administrator or a delegate with `admin.settings` edit for all regions, with a reason and version (If-Match) and an audit line with before/after values, and field-level errors (`unknown_key`, `duplicate`, `unknown_specialization`).
  - The check: trigger `b_team_scope_check` on `register_records` for procurement records that specify a team, at save (creating the draft or editing its data) and again at submission. Rejection is 422 `team_scope_mismatch` with a clear message and `errors[0].path` = `/data/team_id`. A scope not listed in the table and a team with no specialization are also rejected (the conservative option).
- **Seed (D37, Scope Match):** CW, Tower Erection, Site Adaption, CW Dismantle, and Grid Power require a CW team; TE Installation requires a TE team; TE Dismantle accepts CW or TE; STA and ST have no allowed specialization (question Q141); Optical Fiber is exempt (an Optical Fiber request has no contractor team).
- **Contract 0.9.1 (additive only):** `GET /settings/team-scope-match` and `PUT /settings/team-scope-match` (`TeamScopeMatch`, `TeamScopeMatchInput`), and error code `team_scope_mismatch` with `order_scope` and `team_specialization` in `Problem`. `apps/web/src/api/schema.d.ts` was regenerated.
- **API:** A `settings` module (`TeamScopeMatchController` and `TeamScopeMatchService`), and error mapping in `db-errors.ts`.
- **UI:** A "Team and scope matching" tab in Settings: a checkbox grid (scopes × specializations) with an "exempt" column, adding and deleting a specialization or scope, and saving with a reason. Arabic (RTL) and English. MSW mocks for the two routes, and their hybrid-mode passthrough (`realApi.ts`) with the exact list updated in `localSignIn.test.tsx`.
- **Tests:** API suite `gates-scope-match.test.ts` (exempt tasks open behind a closed gate and D2 and Z1 remain held, read/write permissions, audit and If-Match, rejection at save and submission, and acceptance on matching), updating `calc-owner-answers.test.ts` for the new list, cases `GS-01` to `GS-11` in `tests/db-security/cases/92_gates_scope_match.sql`, and UI test `teamScopeMatch.test.tsx`.

### Security
- `pmis_app` does not write to the matching tables; the internal check function `team_scope_problem` is not callable by it. The setting `calc.gate_lock_exempt_tasks` is protected by `settings` row policies (only a holder of `settings.edit` changes it).

### Open
- Q140 to Q147 in `docs/spec/open-questions.md`: confirming the reading of "nothing" in the exemption list, STA / ST team specialization, a team with no specialization, TeamSpecialization values, unlisted scopes and the Optical Fiber exemption, what is rechecked after changing the table, Grid Power, and who reads and edits the table (and the CW Delivery Model rule was not built).

## 2026-11-02 (69): Optical Fiber procurement in the procurement register, and closing C1 from the Grid Power request (Q91) (contract 0.9.0, migration 0042)

### Decisions
- **Owner decision 2026-11-02 (Optical Fiber procurement):** An Optical Fiber purchase request is a record in the **procurement register** with scope **Optical Fiber** (no longer rejected with `wrong_register`; rejection remains for scope Grid Power per Q56), carrying the purchase-request number and date and the **Optical Fiber approval date**. Only the **Optical Fiber team** enters it, and the other scopes remain for the procurement team. The Optical Fiber register carries **execution only**, linked to the approved purchase request. **C3** closes from the approved procurement record with scope Optical Fiber at the Optical Fiber approval date, and the C-3 SLA measures the period from purchase-request issue to Optical Fiber approval. **C4** closes at the **in-service** date (not the TX link test date). This replaces the Optical Fiber part of Q56 and replaces Q54/Q91 for C3/C4.
- **Q91 (Grid Power):** The approved Grid Power request closes **C1** at the request date, as C2 and C4 close from their registers, so the date is entered once. Grid Power remains in its register.

### Added
- **Database:** Migration `0042_hlc_procurement` (and its identical copy `db/sql/041_hlc_procurement.sql`):
  - A new matrix row `procurement_hlc` ("Procurement - Optical Fiber scope"), a row in `register_definitions` not enabled as a register (for the matrix only). Default owners: L1 the Optical Fiber team, and L2 the civil-works team lead (Q90). Linking scope to row is data, not code (`rules.scope_rows`).
  - The field `hlc_approval_date` in procurement (for scope Optical Fiber only), and adding Optical Fiber to the scope list. For scope Optical Fiber, the purchase-request number and date are required at submission, and a site where the Optical Fiber scope does not apply is rejected.
  - New Optical Fiber register fields: `link_received_date` (receiving the link from Optical Fiber) and `in_service_date` (in-service), and the system-filled link fields: `pr_no`, `hlc_approval_date`, and `procurement_record_id`. Corresponding columns in `hlc_records` and `procurement_records`.
  - Task sources (the same C2/C4 pattern): C1 from `gecol.request_date`, C3 from `procurement[HLC].hlc_approval_date`, and C4 from `hlc.in_service_date`. And a single approval also closes the next source task of the same register that it has just opened (such as C2 in a first Grid Power version carrying the in-service date), provided it has the same L2 owners and its mandatory documents are complete; otherwise it remains open and that is recorded.
  - A new SLA start event `PR:<scope>` (the earliest approved purchase-request date for that scope at the site). C3 starts from `PR:HLC`. And approving an Optical Fiber request updates the site's calculations, so the waiting C3 counter starts.
  - A function `reg_warnings` for reviewer warnings (Q96, do not prevent approval).
- **Contract 0.9.0:** `RegisterDefinition.entry_scopes` (the scopes the user is entitled to enter), `RegisterRecord.warnings`, `procurement_hlc` in `MatrixRowKey`, and `PR:<scope>` in `SlaStartEvent`. No new endpoint.
- **UI:** The procurement screen shows the Optical Fiber team scope Optical Fiber alone (preselected) with the Optical Fiber approval date, and this date appears to others only when Optical Fiber is selected. The Optical Fiber register screen shows execution fields only, with a link to the purchase request in procurement and the Optical Fiber approval date, a read-only "request entered before the move" block, and reviewer warnings. Updating MSW mocks (matrix row, fields, Optical Fiber request record, and warnings) and Arabic and English translation.
- **Tests:** A new API suite `hlc-procurement.test.ts` (entry rights per scope, approval routing, HLC-scope rules, closing C3 and its SLA, closing C4 at the in-service date, the two blocking rules and warnings, legacy data, and closing C1 and what follows it), cases `HLC-01` to `HLC-16` in `tests/db-security/cases/91_hlc_procurement.sql`, and UI tests `hlcProcurement.test.tsx`. The tests do not depend on the day of the week.

### Changed
- **Existing Optical Fiber request data:** The fields `request_no` and `request_date` in the Optical Fiber register were disabled (no longer written), and nothing was deleted or rewritten: values remain in each version's data (and move to the new version) and in `hlc_records`, shown read-only. No procurement record was created from them because that would invent an approval and approval date nobody entered; the Optical Fiber team re-enters them in procurement, and the reviewer sees the warning `no_approved_hlc_pr` until then. And `v_purchase_requests` counts the legacy request only as long as the site has no Optical Fiber request in procurement.
- `reg_entry_holders` became the union of the register row and its scope rows, and `reg_cell` reads the record's scope row. Templates `TPL-HLC` and `TPL-PO` were issued in a new version automatically because the fields changed.
- The end of the C-4 SLA remains the installation date during parallel running (Q54), and C3 tasks whose counter started keep their stored start.

### Security
- The database enforces the entry right per scope (trigger `b_reg_scope_entry`) on every write path: manual entry, new version, template row, and scope change in a draft. The Optical Fiber team does not enter another scope, the procurement team does not enter scope Optical Fiber, and the system administrator enters only when the row has no owner (B10). The new functions are owned by `pmis_definer` with SECURITY DEFINER and a fixed search path, and closed to PUBLIC; `pmis_app` remains read-only.

### Open
- Q135 to Q151 in `docs/spec/open-questions.md`: C-3 SLA values, the end of the C-4 SLA, C3 tasks that started before the migration, rejecting the request when C1/C3 are locked (Q92), legacy Optical Fiber requests, an Optical Fiber register with no approved purchase request, mandatory Optical Fiber approval date, multiple Optical Fiber requests for a site, and Grid Power step order for warnings.

---

## 2026-11-02 (68): Document upload module: document library, named slots, download and zipping (contract 0.8.0, migration 0038)

### Added
- **Contract 0.8.0 (additive only):** Task slots: `POST /tasks/{task_id}/slots` (an additional candidate slot, or a conditional document the data entrant declares applies), `DELETE /tasks/{task_id}/slots/{slot_id}/files/{file_id}` (withdrawing a file before submission; it remains in the log), and `POST /tasks/{task_id}/slots/suggest` (suggesting the document type from the file name). File upload documents the checks and error codes `file_too_large` (413) and `file_rejected` (422 with `reason`). Download: `GET /documents` (the site documents tab and the cross-site list, with filters and version history), `POST /exports/zip` (bulk zipping for a site, phase, or document type across sites, or a file list, as a background job `zip_export`), `GET /exports/zip/{export_id}/download`, `GET /jobs/{job_id}` answers for the zip job, and `GET /files/{file_id}/download` also serves the blank form. Library: `GET /document-library/{id}/versions` and `GET /document-library/{id}/blank-form`, and fields `needs_review` and `open_task_count` in `DocumentType`. New fields in `DocumentSlot` and `DocumentFile`.
- **Database:** Migration `0038_documents` (and its identical copy `db/sql/037_documents.sql`): tables `document_type_versions` (published versions do not change), `document_type_drafts` (the draft), `document_blank_forms`, `document_task_snapshots` (the slot snapshot when the task opens), and `document_export_jobs`; functions `admin_save_document_type`, `admin_publish_document_type`, `doc_attach_file`, `doc_withdraw_file`, `doc_add_slot`, `doc_audit`, `doc_job_*`, and `doc_blank_form_attach`; a trigger on `task_instances` building the task's slots when it opens; and `wf_missing_slots` reads the slots (keeping the old rule for documents not published through the library). `pmis_app` writes to none of these tables (updated `db/sql/app_grants.sql`). Stored files' content never changes and they are never deleted.
- **Library (system administrator or a delegate with documents.edit):** Creating, editing, and disabling a document without deletion; an edit is saved as a draft and does not reach tasks before publishing; publishing chooses "new tasks only" (open tasks keep their slots) or "and open tasks too" (slots are added, cancelled, and rules updated for pending and in-progress tasks only); approved tasks and tasks under review never change; every publish has a reason, re-authentication, and before/after values in the audit log. **Seeds:** Phases 1 to 3 as in owner-answers-2026-11-04.md published, and phases 4 to 10 (39 documents from `task-catalogue.csv`) as "for review" drafts appearing on no task until the administrator publishes them. Default: PDF or image, 20 megabytes, multiple files.
- **Slots:** A named slot for every required document with states: missing, uploaded, under review, approved, rejected with a reason, not required. A conditional document whose rule is not governed shows "not required" and the data entrant presses "this document applies". Files follow task approval (submitted with it and approved or rejected with it), and replaced versions remain and are downloadable. "Submit for review" is disabled until all mandatory slots are filled (the database verifies).
- **Storage:** S3-compatible object storage (MinIO locally) via the AWS SDK v3 client with the variables `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, and `S3_REGION`, or a local disk (`STORAGE_DIR`) when S3 is not set. The file is stored under a random key, not its name; with SHA-256, size, content type derived from the bytes, and photo capture date from EXIF (JPEG, TIFF, and HEIC; with no date the photo is accepted with an "capture date unknown" mark).
- **Download:** A single file, the site documents tab (filters and version history), and bulk zipping as a background job with the requester's own permission logic (region and module), and the structure `site/phase/name` with `manifest.csv`. The name is automatic `SITE_TASK_DOC_APPROVEDDATE.ext` (before approval `DRAFT-upload date`, and for a replaced version `_v<n>`). Every download and every zip start is written to the audit log before the first byte.
- **UI:** Named slots in the task drawer (drag and drop, or click, or phone camera; uploading several files with type suggestion from the name and its confirmation in a list; withdrawing the file; version history; rejection reasons in clear words), a "Documents" tab on the site page (filters, version history, download, zipping the selected or all shown, and an "all sites" option), and a document-library page within Settings (draft, publishing with its scope, versions, blank form). Arabic (RTL) and English, light and dark. Hybrid-mode passthroughs and their updated list in the test, and updating MSW mocks.
- **Installer:** A "Document storage" question: local disk (the default, breaking neither existing installations nor `update.sh`) or MinIO on the server (installs the program, creates a private bucket and a user confined to it, writes the variables, and copies disk files to the bucket on conversion). MinIO listens on 127.0.0.1 only.
- **Tests:** New API suites (slots, checks, state flow, replaced versions, download, audit, region scope, library permissions, publishing with its two scopes, EXIF, and zipping), unit tests for content, EXIF, rules, names, and the two storage drivers, cases `DOC-01` to `DOC-23` in the database-security tests, and UI and Playwright tests (upload to a slot then submit). A fifth test database (`_docs`) in which the seeded library stays active, disabled in the other databases so existing workflow tests do not stop at submission.

### Security
- Content-type checking by the first bytes, not by name or browser type: programs, scripts, archives (except an Office file with no macros or paths), macro documents, web pages, and script-containing SVG are rejected; the stored extension comes from the bytes. `Content-Disposition: attachment` with a safe ASCII name and `X-Content-Type-Options: nosniff`, and no public bucket or signed links.
- Writing to the library and task documents is through SECURITY DEFINER functions only, with the right checked in the database itself (`documents.edit` for a delegate), and audit with before/after values and a reason. The download-audit function accepts specified actions only and verifies region visibility.
- Stored files: no modification of content columns and no deletion (trigger). Published versions do not change.

### Open
- Q128 to Q134 in `docs/spec/open-questions.md`: reviewing phase 4 to 10 documents, coding phase 2 and 3 documents (B4 and B9 versus task codes), conditional documents without the data (civil aviation, mail for outsourced work), register-record slots and QC snag photos (not yet built), the EXIF timezone, object locking, encryption, expired-file cleanup and virus scanning, and the file name before approval.

---

## 2026-11-02 (67): Main dashboard, project status with editable weights, and weekly snapshots (contract 0.7.0, migration 0039)

### Added
- **Contract 0.7.2 (additions only):**
  - `GET /dashboard`: One call for the full dashboard: headline indicators, stream, partials with dismantling, SLA, blocked gates and their reasons, issues, health index (draft), delay attribution (draft), and regions.
  - Filters: region, group, scenario, partial, and reference date `ref_date`.
  - `GET /dashboard/export`: Exporting the current view in CSV format, with permission `dashboard.export` and an audit record.
  - The five old readings under `/dashboard/*` are marked "replaced" and were not built.
  - `GET /project-status`, `/project-status/snapshots`, and the six weight endpoints `/settings/weight-sets` that had been in the contract since 0.2.6 were built.
  - Added to project status: plan, SPI, plan coverage, and each item's status.
  - `measure_rule` now has writing rules: a JSON object as text.
- **Migration 0039 (`dashboard`, its copy `db/sql/038_dashboard.sql`):**
  - Seed of project-status weight set v1: 8 activities 12/8/5/25/20/12/13/5 and 45 items, each item with a machine-readable measurement rule. And seed of health set v1 with six factors.
  - The settings `dashboard.health_bands` (green from 85 and amber from 70, Q35), `dashboard.exclude_overrides`, and `dashboard.snapshot_every_days`.
  - The functions `admin_save_weight_set`, `admin_preview_weight_set`, and `admin_publish_weight_set`: reason mandatory, audit with before and after values, the 100% rule at every level, an effective date from today onward, and one open draft per code.
  - The functions `dash_overview` and `dash_project_status` (SECURITY DEFINER, owner `pmis_definer`, with `search_path`, read-only): they calculate inside the database and limit sites to the caller's regions from the `dashboard.view` permission, so a Tripoli user does not see Benghazi figures.
  - The table `site_snapshots` and the functions `dash_snapshot_take` and `dash_snapshot_weekly`: a snapshot for each site, each region, and the project, never rewritten (a trigger prevents update).
  - Indexes for the readings. And direct write privileges were revoked from `pmis_app` on the weight and snapshot tables (in the migration and in `db/sql/app_grants.sql`).
- **Daily job:** Takes the weekly snapshot via `JobsService` when 7 days have passed since the last snapshot, and its failure does not stop the remaining steps.
- **Web:**
  - Page `/dashboard`: indicator cards, the delivery stream with rings and the stepped stream (reusing the stream component), ECharts charts, filters, a reference-date selector with available snapshots, drill-down links to the site register with the same filters, and an export button.
  - Arabic (RTL), light and dark, and mobile.
  - Wiring `GET /dashboard` and what accompanies it in the passthrough list to the real server, and updating MSW data and the exact-list test.
  - The `echarts` library was added to `package.json`.
- **Tests:** `dashboard.test.ts` (36 tests on small hand-calculated data), `weights.test.ts`, `dashboard-perf.test.ts` (1000 sites under two seconds), web tests, and two Playwright cases in Arabic and English. And two dashboard test databases were added in `global-setup.ts`.

### Decisions
- **Assumptions to review with the owner (questions Q118 to Q127):**
  - Linking 45 items to system tasks and leaving the central items with no source (1.3, 1.5, 3.2 to 3.10, 6.1, 6.6, 7.7, and 8.1) outside the calculation with their weight redistributed.
  - The plan basis for items the specification did not define.
  - Health-index factors and the definition of a "blocking item".
  - Delay attribution without attribution periods.
  - The final-closure basis and FAC age.
  - Issue age in working days.
  - SLA categories.
  - Dismantling status.
  - Snapshot cadence.
- **What was not defined from the sources was not built:** forecast, completion rate, and weekly series (OV-07 and OV-10), the map, "decisions required", the risk matrix, data quality, the Swap table, full warehouse modules, exceptions and alerts, checkpoints, and contractor scorecards. Detail in `docs/spec/dashboard-kpis.md` §10.

### Security
- Every figure is calculated after confining sites to the caller's regions in the database itself, not in the API only, and is unaffected by a forged `app.region_ids` value.
- Central project items are removed from a region-confined user's figures (VI-04) and their count is declared.
- Weights and snapshots are written only through audit functions, and `pmis_app` cannot write them directly.

### Open
- Questions Q118 to Q127 in `docs/spec/open-questions.md`.
- A health-index band settings screen is not built (the setting exists in the `settings` table), and the current weights screen works on the real endpoints when enabled.
- Export is CSV, not Excel through the export service, because the service is not built yet.

## 2026-11-02 (66): Phase 4b of the UI plan (X1 to X7): review, fix, and completion

### Added
- **UI (phase 4b had been backend only):**
  - Inbox `/inbox`: read and unread, snoozing to a date, filtering by kind and by snoozed, opening the task in the drawer and the register in its list. The bell links to it, and marks the item read when opened.
  - A follow button on the site page and in the register drawer header.
  - Mentioning with `@` in task and register comments: suggesting people after two characters, writing the employee-number code, and showing "reached" for those the mention actually reached. A new comments tab in the register drawer.
  - A "Time" tab in the task drawer, and a "Blocked by" section with a link to the predecessor task.
  - A workload page (with the time report at every level for each person or team) and a "Reassign" button opening the existing leader decision (B12b) on the person's open tasks.
  - A weekly status page: the leader writes and the writer edits until the end of the week.
  - New navigation items: `inbox` for every active user, `status_updates` with `sites`, and `workload` with `sites` and `reports`.
  - Tests: 43 new UI tests (33 for screens and 10 for helper functions) and an e2e specification of 5 scenarios in English/light and Arabic/dark.
- **Contract 0.7.1 (additive):** Documents the unified mention and follow rule, hiding what is no longer readable from the inbox, the 400 response for a forged cursor, and 422 for an unknown notification kind. `403` was removed from follow deletion (see below).
- **Database:** Migration `0040_x_features_fix` (and its identical copy `db/sql/039_x_features_fix.sql`): the function `x_user_can_read`, the columns `notifications.region_id` and `module_key` with a trigger filling them, and tightening `x_status_edit`.
- **Backend tests:** `x-inbox`, `x-follow`, `x-mentions`, `x-insights`, and `x-status` (45 tests: inbox and scope, follow, mentions, time, workload and "blocked by", and weekly status, with permission-rejection and region-leak cases), and 32 new cases in the database-security suite (`88_x_features.sql`).

### Security
- **Mention (X3) and follow (X2):** One rule everywhere: `x_user_can_read` asks the person's own permission network (permission profiles for active assignments with each assignment's scope, delegations, and the account active). The previous rule (`wf_user_in_scope`) looked at assignment scope only, so a person with a suitable scope whose role had no `view` on the module received the comment text in a mention notification, or a follow notification. It is now applied in task and register comments and in follower notification. Duplication in the mention list gives one notification, and the audit row records only those the mention reached (it used to record everyone requested).
- **Inbox (X1):** A notification pointing to a task or register used to remain visible (with its title and text) after the region or module was withdrawn from its owner. It is now hidden on reading (with the counter), and `read`, `unread`, and `snooze` on it return 404, and `read-all` does not touch it. The columns `region_id` and `module_key` are filled by a trigger at writing, so production functions do not change.
- **Weekly status (X7):** Editing requires the leadership permission anew, so whoever lost it does not edit. An unreal date (`2026-13-40`) is now 422 instead of 500 (in `week_start` and in `from` and `to` for the report). A forged cursor in inbox, status, and comments is now 400 instead of 500.
- **Follow:** Unfollowing needs only a session, so whoever lost the region or module can remove their old follow (it used to return 403, so it remained).
- Database-security suite: only `RL-02` and `RL-03` fail, as known.

### Changed
- `Me.effective.nav` adds `inbox`, `status_updates`, and `workload` (see contract 0.7.1).
- The bell shows up to 8 items, and routes `/tasks/…` and `/registers/…/records/…` links to the correct screen instead of a "coming soon" page.
- `CoverDialog` (leader decision) is now exported and accepts `personOnly` for use from the workload screen.

### Open
- Merge note: The two known tests in `x-features.test.ts` (DD6 via and X4 time in status) and the `matrix.test.ts` tests are fixed by migration 0035. Adjust `visits()` in `insights.service.ts` if needed, as the new X4 tests depend on the `open` and `in_approval` states only.
- Reassignment itself (`POST /tasks/reassign`) is still dummy output in the UI (not yet built in the backend).
- A global register with no region has no comment thread yet (422, documented in the contract).

## 2026-11-02 (65): Entry with approved register templates (download, upload, batch review, then the normal path)

### Added
- **Contract 0.7.0:** `GET /templates` (a template for each register: `TPL-PO`, `TPL-GECOL`, `TPL-HLC`, `TPL-PRM`, and the remaining registers), `GET /templates/{id}/download` (new parameters `prefill` and `region_id`), `POST /import-batches` (reading and checking the file and preparing the batch), `GET /import-batches`, `/{id}`, and `/{id}/rows`, `POST /import-batches/{id}/submit` (submitting the batch to the path), and `POST /import-batches/{id}/decisions` (approve, return, or cancel). New fields: `Template.register_key` and `stream`, `ImportBatch.register_key`, `note`, `counts.held`, and the `discarded` state, `ImportRow.site_code`, `record_type`, `record_id`, and `hold_reason`, `errors[].field`, the `ImportBatchOutcome` schema, and the new rejection reasons `not_xlsx`, `macros_not_allowed`, and `tpl_invalid`. `undo` is not built yet.
- **Templates in the database (migration `0037_templates_import`, and its copy `db/sql/036_templates_import.sql`):**
  - `template_definitions` and `template_versions` are extended (template kind, register, natural matching keys, `field_set_hash`, retirement time), and the table `templates` appears as a view: `template_id`, version, `field_set_hash`, creation date, and "active" or "retired" state.
  - **The new version is automatic:** `tpl_sync_all()` runs after every change in `register_fields`, `field_definitions`, or `register_definitions`, so if the column hash differs the next version is issued and the previous retires. Changing a custom field appearing in templates (`in_templates`) issues a new version, and the old file is rejected with a message naming both versions. List values taken from settings lists do not change the version.
  - **Upload:** `imp_stage_batch` rechecks the template, version, and header-row checksum, determines each row's region within the user's regions, matches it to a record via `Record ID` or the natural key, verifies it with the same functions used in manual entry (`reg_clean_data`, `custom_check_value`, and `reg_validate` on a trial record that is rolled back), calculates the difference per cell, and classifies the row: new, changed, matching, invalid (with a reason per cell).
  - **The batch is entry into the normal path, not a shortcut:** `imp_submit_batch` (for the uploader alone) creates a record from each valid row and submits it as L1 data entrant via `reg_save_record`, `reg_new_version`, and `reg_transition_record` in new copies taking `p_batch_row` (called only by `imp_*` functions), so the record awaits L2 data reviewer and approver according to the matrix row. `imp_decide_batch` approves row by row or all at once with the same function, permissions, and re-authentication, or returns the rows to the uploader with a mandatory note (the record returns to L1), or cancels an unsubmitted batch. A row whose record has an open version is held "awaiting prior approval", and "approve all" does not touch it and lists it in `outcome.held`, and it is released when the batch is submitted anew.
  - **"Via batch":** `register_steps.batch_row_id`, `register_records.source = template` and `batch_row_id`, and the audit row carries `via = batch`, `batch_id`, and `batch_row_id`.
- **Download (exceljs):** A `Data` sheet with locked headers in Master order, then custom fields, then `Record ID`, dropdown lists for list fields from the very-hidden `_lists` sheet (with no 255-character limit), date and number validation, locked grey columns for computed values (not read on upload), an `Instructions` sheet, and the very-hidden `_tpl` sheet (`template_id`, `version`, `register_key`, `header_checksum`, `field_set_hash`, issuer, and time). The prefilled copy (`prefill=true`, `task_id`, or `site_ids`) contains in-force records within the user's regions only. Every download is recorded in audit.
- **UI:**
  - A "Templates and upload" page (`/templates`): the template catalogue with version, blank or prefilled download, upload, and a batch list with status and register filters.
  - An upload dialog showing the rejection reason as the server sends it (old version, modified header, macro, size).
  - A batch review page with the difference per cell (old ← new) and reasons per cell, held rows, and submit, approve, return-with-note, and cancel buttons, and each operation's outcome.
  - Template buttons in the task grid work on the real server (`TaskSummary.template_id` comes from the task's source in the register).
  - Arabic/English (RTL) and light/dark. Hybrid passthrough entries in `realApi.ts` and MSW mocks in the same shapes.

### Security
- **File safety:** `.xlsx` only (`.xlsm`, `.xlsb`, and `.xls` are rejected), a size limit of 5 megabytes and 2000 rows (configurable), and checking the zip directory before any library: any `vbaProject` part, embedded objects, external links, or excessive compression is rejected. Cells are read as values only: a formula or text beginning with `=` is an error in the row's cell and nothing is executed.
- **Every rejection is written to the system log** (`source = template-check`, the reason, file name, and its fingerprint) and no batch is created; and the `templates.import` permission is checked before reading the file.
- `pmis_app` reads the template and batch tables only; every write is through `SECURITY DEFINER` functions with a fixed search path, and the new copies of the register functions are not executed by `pmis_app`. A batch is seen by whoever uploaded it or whoever sees one of its regions, and a row by whoever sees its region. The `tests/db-security` suite adds `87_templates_import.sql` (22 cases).

### Open
- **Not yet built:** Site-register stream templates (`TPL-SITE-DA`, `-CW`, `-TE`, and `-CL`, Q73) and the full Master template `TPL-MASTER`. The design is ready: the catalogue, automatic versioning, and batch tables support the `stream` and `master` kinds, a batch row for a site task is built on `wf_save_entry` then submission under the same rules, and holding a locked cell "awaiting prior approval". And `undo` for an applied batch remains.
- An empty cell in the file does not clear an existing value (intended: no accidental clearing); clearing is by manual entry.
- Every record in the batch sends an "awaiting you" notification to L2 holders (up to 20 per record) as manual entry does; we may need one notification for the batch if rows are many.

## 2026-11-02 (64): Completing levels L1 and L2 — tests, contract 0.6.1, UI, and migration 0035

### Changed
- **Tests (11 tests that were failing after migration 0032):** Updated to the two-fixed-levels model (`matrix.test.ts` and `x-features.test.ts`). The shape: every row `approval_levels = 2` and `used_levels = [1, 3]` (L1 is cell 1 and L2 is cell 3, and cell 2 is an unused remnant). Bypass preview: whoever holds L1 and L2 together bypasses L2, and that is self-approval (B5), and the middle cell produces no bypass. `empty_cell` concerns L1 and L2 only. Changing the level count to 1 or 3 is rejected with 422 and saving 2 writes nothing. B7: an unsubmitted task follows the live count (2) and one submitted before 0032 completes on its three-level snapshot. Bulk approval records `via: bulk` on `task_approve`, and time in each state does not pass through the review state. No rule was weakened and migrations 0001–0033 were not modified.
- **Contract 0.6.1:** `approval_levels` fixed at 2 and `used_levels` always `[1, 3]`, `level_code` (`L1` or `L2`) in the cell, `from_level_code` and `skipped_level_codes` in bypass states, `stage_levels` accepts 2 only, and the `review` level in permissions is accepted as input and saved as `approve`.
- **UI (matrix screen):** Two columns only, L1 (data entrant) and L2 (data reviewer and approver), with no level-count selection, a "+ L2" / "+ L1" button beside each holder to grant them both levels together in one click, live self-approval preview during editing, and a "Region and task exceptions" section to show exceptional cells and delete them with a reason and re-verification (Q86). Mock data and tests were adjusted.

### Added
- **Migration `0035_two_levels_fix` (and its copy `db/sql/034_two_levels_fix.sql`):** (1) Default holders (Q85 and Q90): L1 the owning team and L2 the stream team lead (procurement, Grid Power, and Optical Fiber: CW team lead; permits: CW and TE leads; quality, issues, change control, as-built, meetings, and dismantling: CW and TE leads; readiness and handover: TE lead; RF and acquisition: RF and acquisition lead; and contractors, risks, and deliverables: project manager). The cell is seeded where it is absent or empty, or where it is still the old 3-level seed (project manager) and was never modified in the matrix (no `matrix_cell_*` audit record for it). Every other cell remains as it is. (2) The function `matrix_delete_cell` and `DELETE /matrix/cells/{cell_id}` to delete a region- or task-exception cell (reason, re-verification, and audit, and a row-default cell is not deleted), so the row default returns.

### Open
- **A question for the owner:** The warehouse has no stream, so its L2 remained the project manager as in the old seed. Who approves the warehouse?
- **A question for the owner:** The 0032 rule "the final approver holder prevails over the review holder" keeps the project manager at L2 in rows the administrator modified, while decision 56 said "convert the review level to L2". The new default (stream lead) was applied to the unmodified seed only. Is something else requested for modified rows?
- **A question for the owner:** The single permits row includes CW and TE permits, so its L2 became the CW and TE leads together; splitting approval by permit type needs a rule on the record type. And L1 was not seeded for permits because the owning team was not named.
- Task and register screens show the task path with the old "review/approval" names for tasks with the old snapshot; L1/L2 naming there is within the next UI batch.

## 2026-11-02 (63): One-time enrolment code, so the password alone never enrols a phone

### Decisions
- **Owner decision (2026-11-02):** This decision closes the "trust on first use" hole in two-factor (60). Whoever knew the password of a user for whom two-factor was enabled but not yet set up could log in before the user and enrol their own authenticator app on someone else's account. Now knowing the password is not enough; a code known only to the system administrator and the user is required.

### Added
- **Contract 0.6.0:** `PUT /users/{user_id}/two-factor` (on enabling) and `POST /users/{user_id}/two-factor/reset` now return `enrol_code` (8 digits shown in the form XXXX-XXXX) and `enrol_code_expires_at` once, and they are not cached. A new endpoint `POST /users/{user_id}/two-factor/enrol-code` issues a new code for whoever awaits enrolment (with a reason and re-authentication, and it is audited; the old code stops immediately; 409 if the user is not awaiting enrolment). `POST /auth/local/2fa/enrol/start` now requires a body containing `enrol_code`, and `/enrol/confirm` requires `enrol_code` with `code`. The field `User.two_factor_enrol_code_expires_at` (when the standing code expires, not the code itself). Error codes `invalid_enrol_code` and `enrol_code_expired`. **Not a pure addition** (the enrolment-start request body changes), so the minor number was raised.
- **The code:** 8 uppercase characters from a 32-character alphabet with no lookalike characters (no 0, 1, I, or O), given by the administrator to the user in person or by phone. Stored as a keyed hash only (HMAC-SHA-256 over "user identifier:code", with a key derived from `TOTP_ENC_KEY` as recovery codes are, with an independent tag), so one user's code does not work for another. Its duration is the setting `two_factor.enrol_code_hours` (default 72 hours, between 1 and 720).
- **Use:** The code is requested at both steps: at `enrol/start` before anything (so no secret is created or stored and no QR appears without it), and checked anew at `enrol/confirm` inside the same function that activates the secret and consumes the code (single use). Matching and consumption are in the database (SECURITY DEFINER, owner `pmis_identity_owner`), and `pmis_app` does not read the hash. A wrong or expired code counts in the same counter in which wrong TOTP codes count: five in a row lock the account for 15 minutes. The binding to the pending login (`pending_owner`, 10 minutes) remains, no one changes their own setup, and enabling or resetting two-factor ends the user's local sessions as before.
- **Database:** Migration `0034_totp_enrol_code` (and its identical copy `db/sql/033_totp_enrol_code.sql`): the columns `enrol_code_hash` and `enrol_code_expires_at` in `user_totp` with constraints, the setting `two_factor.enrol_code_hours`, and the functions `auth_totp_check_enrol_code`, `auth_totp_enrol_code_state`, `idm_issue_two_factor_enrol_code`, and `idm_enrol_code_hours`. Five functions from 0033 changed their arguments or result, so their old forms were deleted (they were granted to `pmis_app` and allowed enrolment without a code) and the new ones created with the same owner and privileges. 0033 was not modified. Whoever was awaiting enrolment at migration has no code: they do not enrol until the administrator issues them a code.
- **Installer:** `idm_installer_reset_two_factor(email, disable, code_hash)` also issues a code. The new script `tools/install/reset-two-factor.sh <email> [--disable]` generates the code with the API key (the command `node dist/cli.js enrol-code <user-uuid>`), sends only the hash to the database, and prints the code and its validity period once. The installer's closing message points to it.
- **UI:** At the administrator, a dialog showing the code once after enabling, resetting, or issuing a new code, with a copy button, a note "hand it to the user, and its validity ends at …", and only the "I noted it, close" button closes it (it does not close on a click outside it). The two-factor card on the user page shows the code state (valid until, expired, none) and a "New enrolment code" button for whoever waits. The user enrolment page requests the enrolment code first, then shows the QR, with simple phrases on error, expiry, or lockout. Arabic/English, light/dark. Mocks (MSW), the real-connection path in `realApi.ts`, and its exact list in the test are updated.
- **ADR 0014** contains "Amendment 1" (the decision and residual risks). The two-factor line in `owner-answers-2026-11-04.md` is updated.

### Security
- **Residual risks:** Whoever knows the password can consume the five attempts and lock the account for 15 minutes (denial of service as with wrong TOTP codes; the lock ends by itself, and the administrator issues a new code). The code delivery channel matters: in person or by phone, not chat or email. 40 bits with five attempts every 15 minutes do not allow guessing.
- **Tests:** Rejecting enrolment without a code (no QR, no pending secret, and no counting), the wrong code counts toward lockout, the expired one is rejected, the code works once, issuing a new code invalidates the old and drops incomplete enrolment, a non-administrator does not issue a code and no one for themselves and a delegate needs the grant, the password with another user's code fails, the takeover scenario (password without the code) fails, `pmis_app` does not read the hash or call the old forms, new cases in `tests/db-security` (TF-25 to TF-42), and the browser test updated to pass the code.

## 2026-11-02 (62): Optical Fiber procurement in the procurement register, and the main dashboard

### Decisions
- **An Optical Fiber purchase request is created in the procurement register with scope Optical Fiber:**
  - The fiber team enters it, and it contains the request number and date and the date of Optical Fiber company's approval of it.
  - Its approval at the Optical Fiber approval date closes task C3.
- **The fiber register is for execution only,** linked to the approved purchase request:
  - The phases: receiving the link, then installation, then testing, then in-service.
  - The in-service date closes C4, instead of the link test date.
  - Testing does not precede installation, and in-service does not precede testing.
- **Grid Power:** Unchanged.
- **Main dashboard:** Built now, based on `docs/spec/dashboard-kpis.md`, the reference legacy dashboard, and answers Q34–Q36.

## 2026-11-02 (61): Owner answers to register questions Q85–Q97 and the gate-lock exemption list

### Decisions
- **Q91:** Approving the Grid Power request closes task C1, and approving the fiber request closes C3, as C2 and C4 close, so the date is entered once.
- **Exemption from gate lock:** D1, the warranty tasks (B14, B15, and D18), and the dismantling tasks (E2 and E3) are added beside C1–C4.
- **At the proposed values:**
  - Owners of the remaining register rows: the owning team enters, the partial team lead reviews and approves, and the project manager approves contractors, risks, and deliverables.
  - A button is added to delete a region or task exception in the matrix.
  - The CW team lead reviews and approves procurement, Grid Power, fiber, and CW permits, and the TE team lead approves TE permits.
  - Rejecting register submission while its task is locked, and the first submitted record is the task's source.
  - An approved register is not cancelled but corrected with a new version.
  - Lists are free text until defined from settings.
  - Only two date rules prevent saving, and the rest are warnings.
  - A matching table between team specialization and order scope in settings.

### Open
- These decisions need code changes: matrix seed, exception deletion, C1 and C3 sources, the matching table, and the exemption list.

## 2026-11-02 (60): Implementing two-factor (TOTP) for local accounts

### Added
- **Contract 0.5.0:** `POST /auth/local/2fa` (the code after the password), `/auth/local/2fa/enrol/start` and `/enrol/confirm` (mandatory enrolment), `/auth/local/2fa/recovery-codes` (new backup codes conditional on a valid TOTP code), `PUT /users/{user_id}/two-factor` (enable or disable), and `POST /users/{user_id}/two-factor/reset` (lost phone). `POST /auth/local/login` may return `PendingSignIn` instead of a session. `POST /auth/local/step-up` accepts `code` or `recovery_code`, and `step_up_method` takes the value `password_totp`. The field `User.two_factor` (off, pending_enrolment, on), `Session.two_factor` (enabled and the number of remaining codes), and error code `invalid_code`. The new delegable permission `users.two_factor`.
- **Login:** A correct password does not create a session for whoever has two-factor enabled; a pending state is created (cookie `pmis_2fa`, 5 minutes, used once), then the code is requested. Whoever has it enabled and has not yet enrolled their app is redirected to the enrolment page before anything: a QR code (generated in the browser from the otpauth link, issuer "Workspace") and the manual key, then the confirmation code, then 10 backup codes shown once with copy and download buttons.
- **Codes:** RFC 6238 (SHA-1, 6 digits, 30 seconds, one-step tolerance). Each code is accepted once (the last used step is saved per user and checked in the database with an atomic update). One backup code works instead of the app code, works once, and the remaining count is shown to the user (password-change page) with creating new codes conditional on a TOTP code. Re-authentication requests the password and code together.
- **Database:** Migration `0033_totp_two_factor` (and its identical copy `db/sql/032_totp_two_factor.sql`): the tables `user_totp`, `user_recovery_codes`, and `auth_pending`, the column `user_sessions.two_factor`, the functions `auth_totp_*`, `auth_pending_*`, `idm_set_two_factor`, `idm_reset_two_factor`, and `idm_installer_reset_two_factor`, and the `auth_session_create` guard, which does not create a session for whoever has two-factor enabled except after code success after the password and after consuming the pending state. `pmis_app` reads no new table (updated `db/sql/app_grants.sql`).
- **UI:** The code step and backup-code option on the login page, the enrolment page, the code field in the re-authentication dialog, a "Two-factor" badge (enabled / awaiting setup / off) on the users screen and user page with enable, disable, and reset buttons (with a reason and re-authentication), and the account card. Arabic/English, light/dark. Mocks (MSW) and the real-connection path in `realApi.ts` are updated.
- **Installer:** `install-ubuntu.sh` generates `TOTP_ENC_KEY` (`openssl rand -hex 32`) as it generates `LOG_HMAC_KEY`, keeps the existing one on update (`update.sh`), and creates it for legacy installations lacking it. Added to `.env.example` and the API README.
- **ADR 0014** explains the design.

### Security
- The secret is encrypted in the database (AES-256-GCM, the key from the server environment, and the user identifier within the authenticated data, so copying the secret to another user does not work). Backup codes are stored as a keyed fingerprint (HMAC-SHA-256) and the API never reads them; matching and consumption are inside the database.
- 5 consecutive wrong codes lock the account for 15 minutes as with passwords, and the code counter is separate from the password counter (a correct password does not zero it), and every failure is recorded in the system log.
- No one changes their own setup (even the system administrator): the function rejects that in the database. A delegate needs the permission `users.two_factor` (delegation grant `users.administer`), and does not change an administrator or delegate. Every change is audited with before/after values with no secret.
- Enabling ends the user's local sessions immediately so no session remains without a code; and resetting ends all their sessions and erases the secret and backup codes.
- Server-side reset for a sole administrator who lost their phone: `SELECT idm_installer_reset_two_factor('email')` with the migration or supervisor role.

### Open
- **The first installer administrator:** Two-factor is off for them by default and they cannot enable it for themselves. A second administrator is needed to enable it for them. A question for the owner: do we require creating a second administrator at installation?
- Enabling ends local sessions immediately (a judgement to close the remaining-session-without-code hole; decision 59 said "at the next login"). To be reconsidered if the owner wishes to keep them.

## 2026-11-02 (59): Two-factor (2FA) decision for local accounts

### Decisions
- **What it is:** A 6-digit code from an authenticator app on the phone, requested after the password, and also requested at re-authentication.
- **Who controls it:** The system administrator alone, or whoever they delegate, enables or cancels it for any user, with a reason and re-authentication. The user cannot cancel it themselves.
- **On enabling:** The user enrols the app with a QR code at the next login before anything else, and receives backup codes used once.
- **On losing the phone:** The administrator can reset, so the user needs a new enrolment.
- **Protection and tracking:** The secret is encrypted in the database, every change is recorded in audit, and a badge appears on the users screen.

## 2026-11-02 (58): Phase 3 of the UI plan — tables and drawers

### Added
- **Tables (TaskGrid, sites, and registers):** Showing and hiding columns, reordering them and changing their width (by dragging, buttons, and keyboard), a pinned identification column, a fixed header, display density, tooltips for truncated text, row selection with a bulk-actions bar, and distinguishing "not applicable" from "empty". Preferences are saved per user in the browser (`lib/tablePrefs.ts`, `TableKit.tsx`).
- **Filters:** Chips for active filters and quick filters; filters and the selected row in the link; restoring scroll position; distinguishing "no data" from "no results".
- **Drawers:** A unified frame (`DrawerFrame.tsx`): resizing, full screen, previous and next with an unsaved-changes warning, and returning focus to the row. Tabs in the task drawer.
- **Operational (E1):** The card opens the task drawer.
- A new dependency: `@radix-ui/react-tooltip`.

### Open
- Bulk export of the selected awaits an identifier-list filter in the contract; PDF and image preview await document links; connected selection with Shift.

## 2026-11-02 (57): Levels L1 and L2, and the option to grant them together to one person

### Decisions
- **Naming (owner):** The first level **L1 = Data Entry**, and the second **L2 = Data Reviewer & Approver**. No levels other than these.
- **A mandatory option in roles and responsibilities:** A person, role, or group can be granted L1 only, or L2 only, or **L1 and L2 together**. When a person holds both levels, their submission becomes final approval under the self-approval rule (B5): additional confirmation, a mark in indicators and the audit log, and advance warning on the matrix screen. `owner-answers-2026-11-04.md` was amended.

## 2026-11-01 (56): Owner decision — two fixed levels only: Data Entry and Data Reviewer & Approver

### Decisions
- **A fixed rule replacing entry 55:** Every task, every register, and every part of Dismantle has two levels only: **Data Entry** and **Data Reviewer & Approver**. No third level, and the level count is not configurable. The Data Reviewer & Approver decision is final, and rejection returns to Data Entry with a mandatory note. The administrator (or delegate) chooses who holds each level in roles and responsibilities and the responsibility matrix. If one person holds both levels, the self-approval rule (B5) applies. `owner-answers-2026-11-04.md` was amended in all places.

### Open
- Code: a migration making the two levels fixed (converting the standing "review" level to Data Reviewer & Approver and cancelling the level count), and amending the contract, matrix screen, and tests. In progress after the phase 4b migration.
- Updating names in the specifications and other documents within the same batch.

## 2026-11-01 (55): Owner decision — two approval levels across the whole system

### Decisions
- **Two levels by default in all phases, registers, and Dismantle (owner 2026-11-01, replacing 3 levels):** Level 1 is the data entrant, and level 2 is one person who reviews and approves, approval with them is final, and rejection returns to entry with a mandatory note. The administrator (or delegate) may still change the count (1 to 3) for any phase or register at any time and revert it, per B7: it applies to new and open unsubmitted tasks, and submitted tasks complete on their path. `owner-answers-2026-11-04.md` was amended.

### Open
- A migration changing seed values to two levels and updating tests: after the in-progress phase 4b migration.

## 2026-11-01 (54): Owner decisions — dragging as an approval action, and additional functional features

### Decisions
- **Dragging in Board is a system action (owner):** Dropping the card on "Reviewed", "Approved", or "Returned" executes the same action **only for whoever holds the level** (the server verifies as with the button). Return opens the mandatory note field, additional confirmation is requested when required, mandatory documents are verified by the server, and a rejected drop returns to its place with the reason. Approval is sent after a 5-second "undo" grace period, and every drop is recorded in audit with `via: drag`.
- **Additional functional features (X1-X13):** A notifications inbox, following a site or register, mentioning with @, time in each state, workload, a "blocked by" chain, weekly status update, personal reminder, emailing a saved view, automatic alert rules (alert only), a site activity timeline, a triage list, an assistive checklist. Two new phases 4b and 8 in the plan. All are additions that do not change the conditions.

## 2026-11-01 (53): UIs — phases 1 and 2 (design system and sidebar tree)

### Added
- **Design system (phase 1):** A single colours file `apps/web/src/styles/tokens.css` (and `design/tokens.css`, a copy generated with `npm run sync:tokens` with a matching test), primary buttons in petrol `--accent` and green for completion only (`.btn-done`), state colours `--state-*` for both modes, a type scale and tabular numerals, an icon map `lib/icons.ts`, unified state components `States.tsx`, and `PageHeader`/`Toolbar` on the site register and register page, calmer surfaces without heavy shadows, and a WCAG AA contrast test.
- **Sidebar tree (phase 2):** Collapsible groups (Work, Registers, Administration) saved per user, CW, TE, and O&M branches under the site register, orderable favourites, recent items, in-menu search, draggable width, icon mode, a navigation path, and a phone menu. Navigation remains from the server `/me` list.
- **Previews from the code:** `design/previews/ui-phase2/` (Arabic/dark and English/light).
- **Tests:** 296 web tests, and full Playwright passing.

### Open
- A "More" menu in the toolbar, and Radix tooltips instead of `title`: within phase 3.

## 2026-11-01 (52): Final decision for the O&M view (migration 0030)

### Decisions
- **Final Q102 (owner 2026-11-01), replacing "D18 moves to O&M only after assignment":** The CW view is unchanged (phases 2 to 4 with B14 and B15). The TE view is from phase 5 to 9 up to TE PAC, KPI acceptance, and HOTO, and TE FAC (D18) is not in it. The O&M view always shows everything after HOTO: TE DLP, TE FAC (D18), and final closure (Z1), with fixed membership unaffected by the setting `views.om_team_assigned`.
- **Responsibility, not view:** Before the O&M team is assigned, the TE team lead works on TE FAC from the O&M tab (matrix holder as is), and after assignment O&M works. The project manager always approves Z1 (B2). Matrix holders did not change.

### Changed
- **Migration 0030 (`om_view_fixed`, its copy `db/sql/029`):** Removing D18 from the TE view, adding D18 and Z1 to O&M unconditionally, and updating the setting description. The contract is unchanged in shape.
- `views.test.ts`, `registers-and-streams.md` §2.6, `open-questions.md` (Q102), the 2026-10-31 plan, and HANDOVER (migrations up to 0030).

### Open
- The settings screen `views.om_team_assigned` (who works on TE FAC) is not built yet. The `task_codes` description text in `contracts/openapi.yaml` still mentions the old rule and needs updating by the tech-lead.

## 2026-11-01 (51): UI and user-experience update plan (calm UI and chip interaction)

### Decisions
- **Owner 2026-11-01:** A full update of form and interaction is allowed provided the functional conditions and relationships remain as they are. The ERPNext layout is no longer binding; frappe-ui colour tokens remain, the current petrol as the primary colour, green for completion only, the Cairo font, and Lucide icons. `owner-answers-2026-11-04.md` was amended (Brand and UI).

### Added
- **UI plan (its file was deleted later):** Reviewing every proposal item (navigation, toolbar, filters and saved views, Ctrl+K search, tables, drag and drop, quick entry, detail panels, the Pipeline, "My work" and approvals, display forms, colours, fonts, phone and accessibility, states and performance) with the decision for each item, the contract and database needs (`user_prefs`, `saved_views`, `/search`, all additions), and 8 phases, each an independent PR.

### Open
- Q115 (local drafts: default no), Q116 (Pipeline alternative: default A), Q117 (who creates shared views: the administrator and team leads via `views.share`).

## 2026-11-01 (50): Editing from work screens is written to the source register (contract 0.4.9, migration 0029)

### Decisions
- Implementing the owner's "write-through" decision (specification §2.7, Q73, Q99): The site-register task grid shows fields owned by another register with a direct read from the source register and keeps no copy. Editing passes through the register endpoints themselves (permission, region, entry holder, and the entry → review → approval path and audit), so there is no new endpoint.

### Added
- Contract 0.4.9: `TaskSummary.register_fields` (in `GET /sites/{site_id}/tasks` only) with `source` and `edit_via`.
- Migration 0029: The table `task_field_sources` (linking a task to a register field), the two new As-Built fields `cw_as_built_submitted` (BU) and `as_built_date` (EF), and linking E2 to the Dismantle two-part contractor (FO and FT).
- Tests: `write-through.test.ts` (4 tests).

### Open
- Q113 (BU and EF manual or calculated from approval) and Q114 (FO/FT for internal work only and procurement as a second source). The web screen for editing fields from the grid is not built yet.

---

## 2026-11-01 (49): Web screens for the new registers, warehouse, and As-Built items (contract 0.4.8)

### Added
- **Navigation:** The eleven registers enabled in the API are visible in the sidebar per the navigation list from the server, and each opens the general register page. The "coming soon" block was removed.
- **Warehouse (`/warehouse`):** The item directory with adding, editing, and disabling for the administrator or delegate, a DN and RN movement list (pending/approved with a filter), and stock balance. `item_in_use` and duplicate item-code messages under the field or in a notification.
- **As-Built items (`/as-built/items`):** Adding, editing, and disabling with optional linking to a warehouse item code.
- **MSW and contract 0.4.8 types**, and 34 new tests (light/dark, Arabic/English); total web tests 232.

### Open
- Creating and cancelling a DN/RN movement from the screen, and need-rule fields in the item.
- Contract: `RegisterKey` lacks `rf_design` and `acquisition`.

## 2026-11-01 (48): Security: checking warehouse document-number duplication after permission verification (migration 0028)

### Security
- **Migration 0028 (`warehouse_dup_docno`, its copy `db/sql/027`):** `wh_create_movement` used to search for the duplicate document number before checking permission and region and return the existing record's identifier, revealing the existence of records in regions the user does not see. The check is now after `reg_save_record` and returns the message only.

## 2026-11-01 (47): Correcting the O&M view, enabling the remaining registers, warehouse register, As-Built items (contract 0.4.8, migrations 0024 to 0027)

### Decisions
- **Q102 (owner 2026-11-01):** A single setting `views.om_team_assigned` with default value "not assigned", with no screen yet. CW DLP (3 months) does not concern O&M: B14 and B15 are always in the CW view, and O&M takes D18 only after assignment.
- **Items and work fields are data (owner):** Warehouse items, As-Built items, and CW and TE work fields are added and edited by the administrator or whoever is delegated, under the same conditions and links as other registers (entry → review → approval, audit, disabling instead of deletion).

### Added
- **Migration 0024 (`view_members_fac_dlp`, its copy `db/sql/023`):** Correcting view members: B14 and B15 always in CW, and D18 alone in OM on assignment.
- **Migration 0025 (`registers_catalog`, its copy `db/sql/024`):** Enabling the remaining registers on the general register framework (0019) with matrix rows.
- **Migration 0026 (`warehouse`, its copy `db/sql/025`):** The full warehouse register: item directory (name in Arabic and English, code, unit, category, serial-number tracking, need rules), DN and RN movements, reserving stock while pending and posting it on approval, and preventing deletion of a used item (`item_in_use`) and issuing above balance (`insufficient_stock`).
- **Migration 0027 (`as_built`, its copy `db/sql/026`):** As-Built items as an editable list, and each item can be linked to a warehouse item code (Q74).
- **Contract 0.4.8:** `GET`/`POST /as-built/items` and `GET`/`PATCH /as-built/items/{item_id}`, and expanding the `/warehouse/*` schemas.
- **Tests:** `registers-catalog.test.ts` and `warehouse.test.ts`; total 396 passing tests.

### Changed
- `registers-and-streams.md` §2.6 and `open-questions.md` (Q102 answered).
- Register and matrix tests use the shared advisory lock to avoid parallel-file interference.

### Open
- Web screens for the new registers, warehouse, and item management.
- Editing from work screens to the original register (owner decision: within this batch, next).

## 2026-11-01 (46): CW, TE, and O&M views as tabs in the site register (contract 0.4.7, migration 0023)

### Added
- **Contract 0.4.7 (additions only):** The parameter `view` on `GET /sites` and `GET /sites/{site_id}/tasks`, a `views` array in the task grid (`View`: code, name in Arabic and English, order, phase codes, and tasks), and `ViewRef` in each site in the list.
- **Migration 0023 (`stream_views`, its copy `db/sql/022_stream_views.sql`):** The tables `workflow_views` and `workflow_view_members` with RLS and workflow-version inheritance, and seeding the views CW (phases 2 to 4 and CW FAC B15), TE (phases 5 to 9 with KPI and HOTO, and TE FAC D18), and OM (B14, B15, and D18). Phase 1 and Z1 are in the general view only. The filter is calculated as `stream` is calculated, and the two together are an intersection.
- **FAC position:** Each member has `om_assigned`; as long as the setting `views.om_team_assigned` is false, B15 stays in CW and D18 in TE, and they move to OM at true.
- **Web:** "All work / CW / TE / O&M" tabs above the stream tabs in the site list and site task grid, with names from the API in Arabic and English, arrow navigation respecting RTL, and the view saved in the link. MSW data in 0.4.7 shapes.
- **Tests:** `views.test.ts` (7), web tests, and a Playwright case in Arabic and English.

### Changed
- `registers-and-streams.md` §2.6: The Q98 decision instead of "undecided".

### Open
- **Q102:** A single project-wide "O&M team assignment" setting with default value "not assigned", and no screen for it yet (edited in the `settings` table). B14 (CW DLP) is always in O&M because the owner's table did not define it.
- Export buttons do not pass `view` yet.

## 2026-11-01 (45): Owner decisions on Dismantle (Q101), migration 0022, and the Dismantle web screen

### Decisions
- **Q98 (owner 2026-11-01):** The four streams remain a filter, and CW, TE, and O&M views are added as tabs in the site register. Phase 1 and Z1 are in the site register's general view, and CW FAC and TE FAC are in the CW and TE views until the O&M team is assigned.
- **Q99 (the owner left the choice to the administrator, so the proposal was taken):** BU and EF now move to As-Built and FO/FT to Dismantle and procurement. DN and RN dates are decided with the warehouse register, and CD with the contractors register.
- **Q100 (owner 2026-11-01):** The default for every document type is PDF and images. Mail types also accept `.eml`, `.msg`, and `.pdf` as an alternative. Uploading `.html` or `.mht` is not accepted (it may carry active content), and remains an option the administrator enables for a specific type. ADR 0008 needs `.eml` and `.msg` added to the allowed-format list.
- **Q101 (owner 2026-11-01):** Part closure remains with the `closed` mark and `closing_rn_ref` now, and will be replaced by linking to the actual RN receipt in the warehouse register when it is built (planned follow-up). The reason list (Swap, Relocation, Cancellation, and Other) is accepted as a seed and remains editable by the administrator.

### Added
- **Migration 0022 (`dismantle_rules_v2`, its copy `db/sql/021_dismantle_rules_v2.sql`):** Two new rules in `dismantle_rules` without modifying 0021: work start does not precede the RFD date (422 `start_before_rfd`), and no new version for a closed part (422 `part_closed`; whoever has no permission gets 403 first).
- **Web:** A "Dismantle" entry in the registers menu on the general registers page, with a CW/TE part filter and part badges in rows, and the eight fields in Arabic and English. 422 messages appear under the field, translated for the five rule codes. MSW data in the same API shapes.
- **Tests:** `dismantle.test.ts` (8), 4 new web tests, and a Playwright case in Arabic and English.

### Changed
- **`Toast.tsx`:** The notification-hide timer used to run after the component was removed, so web CI fell in PR #53 with the error `window is not defined` after all tests passed. Timers are now cancelled on removal.
- **`matrix.test.ts` (MS9):** It sometimes failed because other test files insert a locked D17 task in the shared database between the two readings. It now verifies the test's own two tasks in the database, and the wrong comment was corrected.
- `docs/plans/2026-10-31-dismantle-stream-views-documents.md`: A "Status" section with all completed and remaining items.

### Open
- No open question stops the remaining items. There is no Excel template for Dismantle yet, so the template buttons are disabled on its screen.

## 2026-11-01 (44) — Dismantle register on the general register framework (migration 0021, contract unchanged 0.4.6)

### Added
- **Migration 0021 (`dismantle_register`, its copy `db/sql/020_dismantle_register.sql`):** Enabling the `dismantle` register with two parts per site, `cw` (CW Dismantle) and `te` (TE Dismantle), through the framework's existing `record_types`, and a unique index preventing more than one logical record per part at the site. No new table and no new route: the register works on the general routes `/registers/dismantle/records` (contract 0.4.6 as is, because `dismantle` is already in `RegisterKey`).
- **Fields owned by Dismantle only:** `rfd_date` (required), `rfd_document_ref`, `dismantle_reason` (list), `supervising_engineer` (user), `work_start_date`, `work_end_date`, `closing_rn_ref`, `closed`. Procurement and permit data are not duplicated: PR, PO/WO, assignment pattern, and team remain in the procurement register (the CW Dismantle and TE Dismantle scopes have been in the scope list since 0019 and were verified), and dismantling permits remain in the permits and safety register.
- **Rules in the database (trigger `dismantle_rules` at every data insertion or change):** RFD before any later field (`rfd_required`), work end does not precede its start (`end_before_start`), a closed part needs an RN reference (`rn_required`), one record per part at the site (409 `duplicate`), and the part is required. No future actual date: the RFD, work-start, and work-end fields are `is_actual`, so the general `reg_clean_data` rule applies (`future_date`). Custom fields are not available for Dismantle yet (non-empty `custom` is rejected).
- **Tests:** `test/dismantle.test.ts` (6 tests): enabling and list, creation per part and duplication, RFD first, end after start, future dates, closure with an RN reference and the approval cycle and a new version, and permission and regional-scope rejection. And updating `registers.test.ts` to include `dismantle` in the administrator catalogue.
- Fixing the web test `registersRealShapes` timeout (15 seconds) after it failed in CI on PR #51.

### Security
- The trigger `dismantle_rules` (SECURITY DEFINER, owner `pmis_definer`, revoked from PUBLIC). Writing remains through `reg_*` functions only (the 0019 write guard works on the table itself), and no new privilege for the application.

### Open
- **Q101:** The rule "a part closes only with a signed RN receipt received in the warehouse" cannot be enforced because the warehouse register is not enabled. The default: closure requires a written RN reference (`closing_rn_ref`) with the `closed` flag, to be replaced by linking to the real RN record when the warehouse is built (Q50). The dismantling-reason list is temporary values (Swap, Relocation, Cancellation, and Other) and the owner may edit it. No other rules were added (such as work start after RFD).

---

## 2026-10-31 (43) — Owner decisions: Dismantle register, CW/TE/O&M views, documents section, and write-through editing (documents only)

### Decisions
- **Dismantle is an independent register** with two parts: CW Dismantle and TE Dismantle, outside the stream map (confirming Q41). Each part works in 8 steps: RFD (the request and uploaded document), reason (a list editable from settings), assignment pattern and PR and PO/WO or the internal team in the procurement register (Dismantle scopes), permits in the permits and safety register, supervision and work data, and closure with a signed RN receipt (CW RN or TE RN) received in the warehouse. Rules: RFD first, a part closes only with the signed RN, and `ProcurementRecord.scope` accepts the Dismantle scopes.
- **Site-register views:** CW (from Site Release to Site RFI and CW acceptances, for the CW lead), TE (from Site RFI to HOTO and including phase 8, for the TE lead), and O&M (after HOTO up to FAC). HOTO is owned by the TE lead, who delegates a handover engineer (changing Q37). The O&M role and its view are built now and users later. FAC remains with the two streams' holders until the O&M team is assigned (Q40). Final closure Z1 remains for the project manager.
- **A single documents section** for all uploads, fully configurable: types, display location, naming rule, and formats (including .eml, .msg, .html/.htm, and .mht/.mhtml). Formats per type are defined later, and the ADR 0008 list needs mail formats.
- **Single source and write-through editing (option 2):** Views read from registers, and editing a view is saved in the source register with the same permissions, approval, and audit, with no copy in the view. BU, EF, and FO/FT move to their source register.

### Changed
- `docs/spec/registers-and-streams.md`: The stream table (CLOSURE row), new sections 2.6, 2.7, and 3.19, section 3.16 Dismantle (the eight steps), SR-R5, the Dismantle column in 2.3, and the notes in section 6. The sections carry the tag "owner decision 2026-10-31".
- Q37, Q40, Q41, and Q73 in `docs/spec/open-questions.md` carry the owner's updates and agree with the plan (no conflict).
- The new plan file `docs/plans/2026-10-31-dismantle-stream-views-documents.md`.
- `HANDOVER.md` §7: Items 1 and 2 are done.

### Open
- **Q98:** The relationship of the CW/TE/O&M views to the four streams and where phase 1 and Z1 appear. **Q99:** The remaining hand-written columns moving to a source register. **Q100:** Allowed formats per document type and mail formats in ADR 0008.
- Nothing is built yet: the Dismantle table, O&M role, handover-engineer field, and write-through editing need the contract, migration, and screens.

---

## 2026-10-30 (42) — Responsibility-matrix administration, merging with registers, and connecting the web to the real API (migration 0020, contract 0.4.6, P1-BE-12)

### Added
- **Reading the matrix `GET /matrix`:** A row for each phase, a row for each register (16 registers including RF design, acquisition, and deliverables), and a row for Dismantle (B11). Each row has Entry, Review, and Approve cells, the level count (1 to 3), and each cell's rule (any member or all members). Holders are users, roles, and groups, with name, employee number, and member count. A region-specific cell appears with `region_id`, and general cells come first.
- **Bypass and self-approval preview (B5 and B6):** The row shows in advance who holds two consecutive levels so the second is bypassed, and whether the bypass reaches the last level, becoming self-approval requiring step-up. Calculated by the engine's own rules: the people behind roles and groups, no bypass if the level rule is "all members", and confined to regions the caller sees. A single-level row carries the `single_level` mark.
- **Editing `PATCH /matrix`:** Changing holders, rule, or level count in one transaction, requiring step-up, `If-Match` (the matrix revision number), and a reason. Audited with before and after values, with an audit row for each changed cell and each level change, and the cell's region is recorded. With no change, nothing is written and the ETag does not rise.
- **`empty_cell` (422):** A used level with no holder is rejected with the list of missing cells (`Problem.cells`), and the whole transaction rolls back. An unused level (after lowering the count) may remain empty. Roles carrying no levels, an inactive user or group, and "all members" in Entry (`entry_rule_fixed`) are also rejected.
- **B7 on screen:** Each phase row shows `task_counts`: tasks not yet submitted that will follow the new count, and in-progress tasks keeping their path frozen at first submission. The change applies to new transitions only; the Review cell remains saved to serve in-progress tasks and shows `used: false`.
- **One model for register rows (merging with migration 0019):** The matrix work was first built on an older base with a second model (`matrix_rows` and `matrix_cells.row_code`), so it was unified with 0019 instead of two models sitting side by side:
  - The register row key is `matrix_cells.register_key` (which the `reg_*` functions read), and there is no `row_code`.
  - A single source for the level count: `register_definitions.approval_levels`, which `matrix_save` edits and `reg_levels_live` reads. No `matrix_rows` table.
  - `matrix_save` edits exactly the cells `reg_cell_row` reads (level 1 entrant, 2 reviewer, 3 approver whatever the level count; a two-level row uses cells 1 and 3).
  - Catalogue rows missing in 0019 (`rf_design`, `acquisition`, and `deliverables`, per Q44 and Q71) were added to `register_definitions` with `enabled = false`, so `GET /registers` does not show them and they accept no records.
- **Migration 0020 (`matrix_admin`):** The table `matrix_state` (revision number = ETag) and a cell-level constraint 1 to 3. Seeding default role cells for the unbuilt registers (13 rows including Dismantle) conditional on the cell's absence, without touching anything existing. **The four registers built in 0019 are not seeded** (procurement, Grid Power, Optical Fiber, and permits): the Q56 entry cells (PROC_TEAM, Grid Power_TEAM, and Optical Fiber_TEAM) remain as 0019 seeded them, and the review and approval cells remain empty until the administrator defines them per Q90. Phase cells are not seeded here.
- **Functions:** `matrix_save` is the sole writer (SECURITY DEFINER, owner `pmis_definer`), and `matrix_preview` for preview. Writing needs the system administrator or a delegation with `matrix.edit`; a region-less cell and the level count need an all-regions delegation, and a region cell needs the delegation for that region. Every delegated action is recorded "on behalf of the system administrator".
- **Web (hybrid connection):** `/matrix` (GET and PATCH) and all register routes in the API (`/registers`, their records, and every action: submit, review, approve, reject, claim, release, void, history, and versions) now pass to the real server in `VITE_REAL_API=auth-users`. Templates and `/import-batches` remain mocked. A "New version" button for the approved record.
- **Tests:** 21 matrix tests (including the one model and migration seed), three new tests for the two 0019 fixes below, and a `section` test; and web tests `registersRealShapes.test.tsx` (12).

### Security
- INSERT, UPDATE, and DELETE privileges on `matrix_cells`, `matrix_cell_assignees`, and `matrix_state` were revoked from `pmis_app`, and a database constraint was added preventing any writer other than the `matrix_*` functions and the migration role. The same line was added to `db/sql/app_grants.sql`. Updating `register_definitions.approval_levels` is granted to `pmis_definer` alone (one column).
- **A fix in migration 0019 (not yet merged, amended in place, the two copies identical):**
  - **Stale task link:** `reg_complete` links the source task at first submission then closes it on approval, and the record data may change between them (after rejection to entry). `reg_source_matches` is now re-run at every submission and before `reg_complete_task`. If the record no longer matches or the source date field emptied, `task_id` is unlinked, the record is approved on the register row, and the task remains open (audit `register_record_task_unlinked`). And a task is not closed by a record whose source date is empty.
  - **Future date:** Source date fields (such as `valid_from` for permits in B3 and D1) are not `is_actual`, so a future date used to close a task with a future actual date. `reg_complete_task` now rejects with 422 `validation_failed` (`errors[].code = future_date`) if the date is after `cal_today()`, and it is also checked at submission whenever the record is linked to a task so the user sees the error early.

### Changed
- Contract 0.4.6 (additions only): `used_levels`, `region_ids_with_cells`, `task_counts`, and `preview` in the matrix row, `level_kind`, `used`, and `updated_at` in the cell, `member_count` in the holder, the type `MatrixRowKey` (register keys with `rf_design`, `acquisition`, and `deliverables`), `Problem.cells` with `empty_cell`, and `RegisterField.section` (the field's section from field definitions for the screen to build the form from). The 0.4.5 line remains as it is with a sentence about rechecking the task link.
- **Web:** `Matrix.tsx` counts cells 1 entrant, 2 reviewer, and 3 approver whatever the level count (owner answer E1): a two-level row shows Entry and Approve columns (cells 1 and 3) and saves the approver in cell 3, and bypass preview from 1 to 3. The `empty_cell` rejection reads `Problem.cells`.
- **Web:** Register field codes are the real `register_fields` codes (`permit_type`, `installation_date`, `tx_link_tested_date`, `installation_finish`, `power_on_date`, `aat_acceptance_date`, `docs_approval_date`, `billing_conversion_date`, ...), form sections are from `section`, and list values are as the server serves them (`Outsourced`, `In-House`, `Approved`, `N/A`, `PTW - CW`, ...). The source-task link is from `RegisterRecord.task`, and claim, release, and history are from the real endpoints. Computed fields (`read_only`) are not sent, and a value the user cleared is sent as `null`. UI validations are now the server's own rules (for example: the expiry date `valid_to` is required for an approved permit with an expiry date).
- MSW mock in the same shapes: `entity_id`, `version_no`, `is_current`, `task`, and `new_version` in `allowed_actions`, the register list shows the latest version per logical record, and `versions`.
- The "unbuilt routes" test in `misc.test.ts` now uses `/exports/parts` instead of `/matrix` after the matrix was built. And in the register tests: the general-row test does not delete the seeded `risks` cell.

### Open
- **Q85:** Default row holders for registers other than phase 1 (and those built later) are proposed and need owner confirmation. **Q86:** No deletion of a region- or task-specific cell, so invalidating it is done by equating it with the row holders.
- The four built rows need review and approval holders (Q90) in one save: saving one cell of them is rejected with `empty_cell` as long as a used level is empty.
- The field `team_id` in procurement returns from the API as text (`external_team` is shown as `text`), so the screen shows a text box instead of a team list; the contractor (`external_party_id`) has no field in the form. An endpoint for teams and parties is needed.

## 2026-10-30 (41) — Register framework and the first four registers: procurement, Grid Power, Optical Fiber, and permits (migration 0019, contract 0.4.5)

### Added
- **A general register framework:**
  - Every register has states: draft (`entry`), then review, then approval, then approved, or cancelled (`voided`).
  - It uses the register's matrix row (entrant, reviewer, and approver, from one to three levels) with the same rules as tasks: level bypass for the same person (B6), self-approval with additional verification (B5), freezing the level path at first submission (B7), rejection one step back with a mandatory note, group claim, all-members voting, and notifying system administrators when the level owner is absent (B10).
  - The `reg_*` functions work beside `wf_*` and reuse their helper functions. Migrations 0015 and 0016 were not modified.
- **Register versions (R9, RE-03):** Every logical record (`entity_id`) has versions. Approved values alone are transferred to the legacy tables (`procurement_records`, `gecol_records`, `hlc_records`, and `permit_records`) on final approval, so `gate_eval` and the SLA functions keep working as they are and see no draft. The approved version remains in force until the new one is approved. Every change is recorded in audit with its before and after values.
- **Q43:** A register that is a task's source (the first civil work order for B1 and B2, an Access - CW permit for B3 and Access - TE for D1, the Grid Power register for C2 at Power-On, the Optical Fiber register for C4 at TX Link Tested) is reviewed and approved according to the task phase row, fills the task date, approves it, and opens its successors in the same transaction. Any other register follows the register row. The table `register_task_sources` defines the links and is editable data.
- **Q56 (ownership):** Procurement enters civil purchase requests, the Grid Power team enters its request in the Grid Power register, and the Optical Fiber team in the Optical Fiber register, counted as a purchase request (view `v_purchase_requests`). The three entry rows in the matrix are seeded with team roles. A request with scope Grid Power or Optical Fiber in the procurement register is rejected with code `wrong_register`.
- **Q55:** One record per site in Grid Power and Optical Fiber, and a new request is a new version (`POST …/versions`).
- **Permits:** Type, a "has expiry date" option (Q63c) taking its default from the type, validity from/to, N/A with the reason, work stoppage and its lifting. Renewal is a record only (Q57): B3 and D1 remain on the first approved permit. The N/A approver (Q45) is filled from final approval and not written manually.
- **Contract 0.4.5:** Adding `claim`, `release`, `history`, and `versions` (GET and POST) for registers, the parameters `entity_id` and `all_versions`, and new fields in `RegisterRecord`. The previous general routes are as they are.
- **Matrix:** `matrix_cells.register_key` beside `stage_id`, and `register_definitions` carries each row's level count (B11).
- **Permissions:** `pmis_app` is read-only on the register tables and the four approved tables (updated `app_grants.sql`), and every write is through `reg_*` functions with a guard preventing any other writer.
- **Tests:** 25 new tests (total 292): approval flow, ownership, task source, region scope, and permission rejection for every write.

### Open
- Template entry (downloading an approved template and uploading it, then a batch approved row by row) is not built yet, and is the next task. The columns `batch_row_id` and `source` were prepared for it.
- New questions in `docs/spec/open-questions.md` (Q90–Q97).
- **A later amendment to this migration before merging** (the result of an automated security check): rechecking the source-task link at every submission and before closing it, and rejecting a future date for the source task. Details in entry (42).

## 2026-10-30 (40) — Implementing owner answers Q76–Q84 in the calculation layer (migration 0018, contract 0.4.4)

### Changed
- **Q76:** Every calculated main phase takes the greater of the last condition date and the gate date instead of remaining empty. The value `calc.milestone_ge_gate` became an empty list. The "Master BP" test was amended to expect the calculated date, and a test for MS5 and MS6 was added.
- **Q78:** PTW safety checks are for information only: `permit_start` no longer reads them and the setting `calc.ptw_hse_check_keys` was removed. Stop Work still prevents the gate.
- **Q80:** The SLA duration for task B-15 (CW FAC) starts from the CW PAC date + `sla.dlp_days.cw` calendar days (default 90 as in the Master `CWDLPDays`). A new start-event form: `DLPD:<task>:<setting>`. Task B06 (TE FAC) remained on `EDATE(TE PAC, 12)` because the Master has no days setting for TE (the setting `TEDLPMonths` = 12 months). The printed warranty duration and `dlp.months.*` did not change.
- **Q81 (behaviour change):** The gate locks the next phase's tasks until it opens. A locked task remains `locked` with lock reason `gate_closed` with the gate code and its reasons (missing permit, work stoppage, suspension). When the gate opens, tasks are opened by the current opening mechanism (`wf_unlock_successors`), the SLA clock starts, and audit is recorded. The exemption list is the setting `calc.gate_lock_exempt_tasks` (seed C1, C2, C3, and C4, accepting a prefix such as `C*`). If the gate closes again after opening (such as a new work stoppage), open tasks are **not** locked, and only a notification is sent to system administrators and the phase lead with an audit line `gate_closed_again`.
- **Q82:** The SLA clock closes at the actual date (as it was). A negative duration produces a data-quality alert: a notification to system administrators and the phase lead, an audit line `sla_negative_duration`, and the flag `sla.negative: true` in the task view and in the API.
- **Contract 0.4.4:** The field `TaskSummary.sla.negative`, the start event `DLPD:`, and returning `gate_closed` for tasks behind a locked gate. No new endpoints. Web types were regenerated (`npm run gen:api`).
- **Tests:** Two tests were amended (Master BP, and the audit log for a task with an actual date before the start). The count became 291 tests.

### Added
- **Migration 0018** (`db/sql/017_calc_owner_answers.sql`): The functions `wf_gate_hold`, `wf_open_locked`, `calc_release_gated`, `calc_gate_watch`, `calc_alert`, `calc_stage_leads`, and `cal_tentative_reminders`, the table `site_gate_state` (the last known state for each gate), and the settings `sla.dlp_days.cw` and `calc.gate_lock_exempt_tasks`. `wf_unlock_successors`, `calc_refresh_site`, `sla_task_close`, `sla_resolve_start`, and `permit_start` were redefined with `CREATE OR REPLACE` keeping owner and privileges, and the calculated phases' exemption from the "no level owner" alert remained.
- **Q84 daily job:** A `JobsService` service in the API (an in-process timer, because Redis/BullMQ is not installed): runs once at startup then daily at 02:00 Tripoli time, calls `sla_apply_due_sets()`, and reminds system administrators of tentative holidays 14 days ahead (`cal_tentative_reminders`). Safe to repeat (does nothing extra on the second run), and an advisory lock prevents it running from two processes together. Controlled by `JOBS_ENABLED` (default true, and false in tests), documented in `apps/api/.env.example`. The installation script needs no amendment because absence means running.
- **New tests:** `test/calc-owner-answers.test.ts` (Q76 to Q82 and Q84, a fourth independent database in `global-setup`) and `test/jobs-schedule.test.ts`.

### Open
- The exemptions remain as the owner defined them (Grid Power and Optical Fiber only), but in phase 5 task D1 (TE access permit) falls behind gate G5, which requires the Access - TE permit itself, and in phase 10 tasks B14, B15, D18, E2, and E3 fall behind G10 (after HOTO) although the warranty duration runs after PAC. If the owner wishes to exempt them, amending `calc.gate_lock_exempt_tasks` suffices with no code.
- `baseline_proposal` still calculates the CW warranty end in months (`dlp.months.cw`) while the B-15 clock became in days; it was not changed because Q80 concerns the SLA start event only.

## 2026-10-30 (39) — Owner answers to SLA and gate questions (Q75–Q84)

### Decisions
- **Q76:** If the last condition date is earlier than the gate date, every main phase takes the greater of the two dates, instead of remaining empty as in the Master.
- **Q77:** Power Safe remains yes/no, and is not a condition for the On-Air gate.
- **Q78:** The six safety checks in the PTW permit are for information only. Work stoppage alone prevents the gate.
- **Q80:** The SLA duration for tasks CW FAC (B-15) and B06 starts from the PAC date + 90 days as in the Master. The warranty duration printed on forms remains 3 months.
- **Q81:** The gate locks the next phase's tasks until it opens, except Grid Power and Optical Fiber tasks because they run in parallel with civil works.
- **Q82:** The SLA duration closes at the task's actual date. And if the actual date comes before the duration start (negative duration), a data-quality alert appears for review.
- **The remaining questions at the proposed values:**
  - Durations start from register dates when the registers are built.
  - An RFI date is rejected if it is before the gate date.
  - Calendar change is for the system administrator or an all-regions delegate.
  - A daily job is built applying future-dated SLA versions and reminding of tentative holidays.

### Open
- Q76, Q80, Q81, and Q82 need an amendment in the calculation code, which is the next step.

## 2026-10-29 (38) — Calculation layer: calendar, SLA, Milestones, and gates (migration 0017, contract 0.4.3)

### Added
- **Working-day calendar in the database:** The functions `cal_add_workdays`, `cal_workdays_between`, and `cal_networkdays` (Friday and Saturday are the weekend, with the holidays table), STABLE and tested against a day-by-day implementation.
- **SLA per task:** The task takes the rule version in force on the day it opens, the start-event date (D-1 from Site RFI), target = start + Min, and due = start + Max. Elapsed days and colour (green up to Min, yellow up to Max, red after it) appear in the task grid. Holidays and weekend days recalculate open tasks only, and closed ones keep their values.
- **SLA rule-set versions:** Draft, preview, publishing with an effective date, and optional application to open tasks (`/settings/sla-rule-sets`), with `/settings/holidays`, `/settings/weekend-days`, and `/settings/calendars`.
- **Milestone dates (E3):** Calculated from their tasks and gate with no special approval, except Site RFI (Q38): prefilled with the last condition date, accepts editing, then passes through approval.
- **Gates:** Gate date = the previous Milestone date (or the latest required permit start), shifted by approved suspension and resumption in Change Control. The permit must be approved and in force on the gate date (D36 and Q62), or N/A with a reason and approver.
- **Permit expiry (Q63 and Q63c):** The table `permit_types` with Has Expiry for the twelve permit types, and a `has_expiry` field in each permit record (default from the type). Without expiry the permit is permanent, and with expiry `valid_to` is required on approval.
- **Baseline proposal (Q48):** The function `baseline_proposal` adds D-1 to the TE Completion proposal and what follows it, with the tag `d1_added` for parallel-phase comparison.

### Changed
- Contract 0.4.3: Describing the reserved SLA start values (`PRED`, `OPEN`, and `DLP:`), with no change in shapes. The holidays and SLA tables are no longer written directly by `pmis_app`.

### Open
- Questions Q75 to Q84 in `docs/spec/open-questions.md`.

## 2026-10-29 (37) — Site-register screens with partials on the real API

### Added
- **Site register:**
  - Tabs: All, Design and acquisition, Civil works, Installation, Handover and closure, Dismantling.
  - For each site its status in the partial: current phase, done of total, late, and main phase date.
  - A "Show not-applicable sites" button.
- **Site page:** Partial tabs, and the task table and pipeline for the selected partial.
- **Task dialog:**
  - All steps are wired to the server: start, save, submit, review, approve, reject, claim, release, comments.
  - Clear messages for rejection reasons: open snags, missing fields or documents, a note required, claimed by someone else, you are not responsible.
- **Approvals inbox:** Shows a report on bulk approval.
- **Hybrid mode:** 17 new operations go to the real server.

### Security
- **Snag checking on acceptance approval (from the automated security review):**
  - Now calculated with internal functions not depending on the session's region setting, so acceptance cannot pass if the region check fails.
  - Display functions on the task screen remain confined to the user's regions.

### Open
- The "Dismantling" partial appears in the UI, but the server does not contain it yet, so it has no data until it is added.
- Uploading documents to task slots is still experimental, because the API is not ready yet.

## 2026-10-29 (36) — Implementing flat roles and stream-based snag blocking (D1, Q25, E6)

### Changed
- **Database (migration `0016_flat_roles_stream_snags`, and its copy `db/sql/015_flat_roles_stream_snags.sql`):**
  - Parent links between roles were erased and the column `roles.parent_role_id` deleted, without touching any seeded role or its name.
  - `role_in_use` and `roles_guard` no longer read the parent.
  - The `idm_role_save` signature remains as it is but `p_parent` is ignored: any non-empty value is rejected by the database.
  - `wf_complete` (including submission, review, and approval) was redefined with the new rule, and `wf_snag_scope` and `wf_open_snags` were added.
- **Snag blocking:**
  - Open civil-works snags at the site prevent submitting or approving CW PAC (B13) and CW FAC (B15).
  - Open installation snags prevent TE PAC (D16) and TE FAC (D18).
  - The snag stream is the existing column `snags.scope`, with no new column.
  - The old rule was cancelled (only a snag linked to the task prevents final approval).
  - The 422 `open_snags` response carries `count` and `scope`, and the lock reason in the task view shows the count.
- **Contract 0.4.2:** `parent_role_id` and `sub_roles` were removed from the role; `parent_role_id` remains in role creation ignored and accepted empty only. And `count` and `scope` were added to `Problem`.
- **UI:** The roles page is a flat list with no parent field or sub-role badge, and the corresponding Arabic and English texts were deleted.

## 2026-10-29 (35) — Items and work fields are editable and addable

### Decisions
- **Warehouse items:** Added, renamed, edited, and stopped from within the warehouse register. This includes the name in Arabic and English, code, unit, category, serial-number tracking, and need rules. A used item is not deleted.
- **As-Built items:** Civil-works quantities and installation-preparation items are an editable list, not fixed columns. Added, renamed, and stopped from within the As-Built register, and each item can be linked to a warehouse item code.
- **Civil-works and installation fields:** Work-entry slots in tasks and registers are added, edited, and renamed through the custom-field rules.
- **Permissions and tracking:**
  - Editing is done by the system administrator or whoever they delegate.
  - Every change is recorded in audit, and forms are issued in a new version.
  - Master export preserves each item's Master column.

## 2026-10-29 (34) — Owner answers to engine, reference-data, and civil-works form questions (Q19–Q36)

### Decisions
- **Roles:**
  - No division into main and sub roles. All roles are "roles" only, and their names and properties are edited from the roles and responsibilities register.
  - Current names remain provisionally. The rules were updated in `owner-answers-2026-11-04.md`.
- **Open snags:**
  - Civil-works snags prevent CW PAC and CW FAC approval.
  - Installation snags prevent TE PAC and TE FAC approval.
  - Installation snags do not prevent civil-works acceptance.
- **FAC:** Not issued before the warranty period ends, nor with open snags.
- **PAC form:**
  - The quantities table is printed from As-Built quantities, with a warning when it differs from net DN − RN.
  - The acceptance checklist (34 items and earthing measurement) is entered in the system and printed prefilled.
- **PAC and FAC dates:** They are the approval dates in the system.
- **DN and RN:** All in the warehouse register, even the first DN.
- **Numbering:** The form numbering pattern is a setting edited in the system, and adopted later.
- **Snag list:** A temporary form is designed for it.
- **Dashboard:** The reference date is changeable.
- **The remaining questions:** At the proposed values, with details in `docs/spec/owner-answers-2026-10-29.md`.

## 2026-10-29 (33) — Owner answers to Master questions Q37–Q74

### Decisions
- The owner adopted the proposed values for all questions Q37–Q74 (`docs/spec/owner-answers-2026-10-29.md`) except the following:
  - **Q56 — Each team enters its register:** Procurement enters civil-works purchase requests in the procurement register, the Grid Power team enters the Grid Power purchase request in the Grid Power register, and the fiber team enters the Optical Fiber request in the fiber register, counted as a purchase request.
  - **Q60 — Quality phases:** The TE FAC and dismantling phases are added, and each phase is linked to its task.
  - **Q63 — Permit expiry date:** Having an expiry date: the security permit, other, and all access permits (survey, CW, TE, dismantling, and QC/maintenance). Without expiry: the municipal council and civil aviation. And in every permit record a "has expiry date" option: if yes, the date slot opens mandatory, and if no, the permit is considered permanent.
  - **Q65 — TE issue completion date:** It is the last DN date as the Master calculates now (contrary to D59).
  - **Q66 — LPU Kit:** The count is 2 per sector at the site, for the Cambium and Intracom types.
- Notable decisions at the proposed value:
  - Dismantling is an independent fifth partial.
  - The permit must be in force on the gate date (D36).
  - Snag columns, DN and RN dates, the installation supplier, and the dismantling contractor are read from their registers instead of being written manually.
  - As-Built is two parts with two approvals.
  - An Excel form for each partial in addition to the full Master form.

## 2026-10-29 (32) — Approvals engine and site register with partials

### Added
- Migration 0015 (`db/sql/014_workflow_engine.sql`): `wf_*` functions for all task transitions (start, save, submit, review, approve, reject, claim, release, comment). Each function verifies region and module, locks the row, verifies If-Match, and writes the step and audit (before/after) in one transaction. A backup trigger rejects any direct write to the workflow tables.
- Partials: The table `workflow_streams` and `stage_definitions.stream_code`, with the seed as the provisional distribution. A new workflow version inherits the partials and the phase distribution across them. The Arabic partial names are proposed.
- Contract 0.4.1:
  - A `stream` parameter on `GET /sites` and `GET /sites/{site_id}/tasks`;
  - Each partial's status for each site: current phase, done of total, late, and main phase date;
  - `votes_missing` and `returned_to_level`.
- API: Site register, task table, task life cycle, approvals inbox, and bulk approval. Tests 203 (31 new).
- Applied and tested rules:
  - B7: The level path is frozen at first submission;
  - Automatic bypass when the person repeats in two consecutive levels, with the bypass recorded;
  - B5: Self-approval requires re-authentication and is marked;
  - B6: Rejection after a bypass returns to whoever actually worked;
  - B10: A level with no responsible person goes to system administrators and is not bypassed;
  - Claim in groups, and "all members" where one member's rejection suffices to reject the task.

### Open
- Not yet built: SLA calculation and due dates, gate conditions, administrative overrides, acting on behalf of the responsible person, document upload, reassignment, custom fields on the task, and partial-editing screens.
- The re-authentication decision is passed by the API as a boolean value (a known limit, P1-DB-03).
- The ten engine questions were moved to PR #43 for the owner.

## 2026-10-29 (31) — Registers and partials specification, and Master questions Q37–Q74

### Added
- `docs/spec/registers-and-streams.md`, containing:
  - The shared rules for the two entry methods and triple approval;
  - The site register with its four partials and the 187 Master columns distributed across them;
  - 16 registers, each with its key, row count per site, task linking, fields, form columns, and validations;
  - A link map between Master sheets;
  - User stories SR-01..SR-12 and RE-01..RE-08.
- Open questions Q37–Q74, each question with its source and a proposed default value.

### Open
- Values written manually in the Master although another register carries them: snag columns, DN and RN dates, the installation supplier, and the dismantling contractor. The proposal is that they be read from the register.
- The gate takes the first approved permit date and does not verify its expiry, and decision D36 requires the permit to be in force.
- The TE issue completion date is the last DN date, not the coverage completion date (D59).
- The contract needs the two register keys `rf_design` and `acquisition`, and unifying the `readiness` name.

## 2026-10-29 (30) — Roles and assignments screens on the real API

### Added
- "Assignments" and "Permission profiles" tabs under Users and roles.
- Bulk assignment by role: selecting several employees, then a mandatory preview before confirmation, showing what will be assigned, what is skipped, and what is rejected with the reason for each row.
- Editing roles and permission profiles is protected against concurrent editing (If-Match). The role form now edits the parent role, default profile, regions, and modules.
- In hybrid mode, 19 new operations go to the real server.

### Open
- Delegation is not yet scoped by modules (shows "not available yet"). Some module names have no Arabic translation, so they appear in English.

## 2026-10-29 (29) — Site register and partials, and the two entry methods for all registers

### Decisions
- **Site register** (owner decision 2026-10-29): The sites section is named "Site register", with filtering by partial and a subsection for each partial showing site status within it only. The provisional distribution is editable: Design and acquisition (phase 1), Civil works (2–4), Installation (5–8), Handover and closure (9–10).
- **The two entry methods for all registers**: Manually or with an approved form that is downloaded, filled, and uploaded, both passing through entry, then review, then approval. The RF design and acquisition registers (from the Master) also became registers.

### Open
- Is Site RFI within civil works or installation? And the remaining questions about links between Master sheets come with the specification `docs/spec/registers-and-streams.md`.

## 2026-10-29 (28) — Start of phase P1: reference data, roles and assignments, continuous integration, security tests

### Added
- Migration 0013 (`db/sql/012_reference_seed.sql`): Reference data — 7 regions, 17 roles (6 main, 10 sub, and an "Administration" role for display only), 9 permission profiles, workflow v1 (10 main phases MS1..MS10 with the Master column for each, and 9 gates G2..G10), 60 tasks and 84 predecessor relationships, 46 SLA rules, and 28 holidays (18 of them tentative). The holidays table now has the Arabic name, kind, and a "tentative" mark. It can be run more than once without duplication.
- API (P1-BE-04/05/06): Regions, roles (create, edit, and stop), permission catalogue and its profiles (grid and field rules), assignments (bulk assignment for several employees in one step, bulk edit and ending, copying one person's assignments to another, preview before execution), and delegations (to a person, role, or group, and cancelling them). 19 operations from contract 0.4.0 and 50 new tests (172 in total).
- Continuous integration `.github/workflows/ci.yml`: The API on PostgreSQL 16, the UI (Vitest and Playwright), contract checking, and installer checking.
- Specifications: Linking civil-works form fields (DN, RN, PAC, FAC) to data `docs/spec/cw-forms-binding.md`, defining dashboard indicators `docs/spec/dashboard-kpis.md` from the uploaded files, and open questions Q19–Q36.
- Testing: P1 test plan `docs/test-plans/p1-test-plan.md`, and the database-security suite `tests/db-security/` (151 cases).

### Security
- Migration 0014 (`db/sql/013_session_guard.sql`), from the security-suite results:
  - The local-login lookup function used to return the password fingerprint for a disabled, suspended, or deleted account. It now returns only accounts allowed to log in.
  - The application role could insert a session for any user directly. A session is now created only through `auth_session_create`, which verifies the account and a successful login for it within the same minute, and sets a 12-hour duration itself. The application edits only the session's activity, re-authentication, and revocation columns, and a revoked session never returns.
- Copying assignments needs the view-users permission, because it reads the source person's assignments (from the automated security review).
- Security-suite result after the fix: 149 of 151. The two remaining cases are a known limit (forging the session's region setting, ADR 0003 §6), closed in P1-DB-03 with a signed session context.

### Open
- Sub-role count: The rules say 9 and the seed has 10. Arabic role names are provisional. Seed effective date 2024-01-01. The dismantling task (Dismantle) is linked to phase MS10. There are no SLA durations yet for item B-10b or for gates.
- The action list does not yet contain `manage_users` or `view_security_log`. Delegation is not yet scoped by modules. The `Idempotency-Key` key is kept in memory only.
- A user assigned a role does not become "active" unless whoever assigned holds the `users.edit` permission.

## 2026-10-28 (27) — Actually deleting and restoring a user

### Added
- Migration 0012 (`db/sql/011_user_soft_delete.sql`): `users.deleted_at`, `deleted_by`, `delete_reason`, and `status_before_delete`, and the functions `idm_delete_user` and `idm_restore_user`. Deletion is soft: the row, assignments, and record are not erased; the account is disabled, its sessions end, and its local login is stopped. Restoration returns the previous status and enables login. No one deletes themselves, and the "last system administrator" guard remains effective.
- API: `POST /users/{id}/delete`, `POST /users/{id}/restore` (re-authentication and `If-Match`), and `GET /users/deleted`. Deleted users do not appear in the users list.
- UI: The "Delete" button, "Deleted" tab, and "Restore" now work with the real API in hybrid mode.

### Changed
- The "Delete" button used to give 404 on the server because it was wired to mock data only (owner report).

## 2026-10-28 (26) — Messaging, announcements, departments, and direct manager

### Decisions
- **Messaging and announcements** (owner decision 2026-10-28, ADR 0013): Messaging between the employee and their direct manager (and the system administrator messages everyone); a department list managed by the administrator; the announcement appears in a **mandatory** popup dialog with agree or disagree, with a compulsory note on disagreeing; replies are seen by the sender and system administrators only.

### Added
- Contract 0.4.0: `/departments`, `PUT /users/{user_id}/org`, `/messages/...`, `/announcements/...`, `GET /me/announcements/pending`, and the fields `User.manager` and `User.department`.
- Migration 0011 (`db/sql/010_messages_announcements.sql`): The table `departments`, `users.manager_id` and `users.department_id` (with no cycles), messaging tables (for the two parties only via RLS, and not editable), and announcement tables (recipients are fixed at sending time, one reply, a compulsory note on rejection, not editable). Writing is through `idm_*`, `msg_*`, and `ann_*` functions only.
- API: Departments, direct manager and department, messaging (the original first, then replies newest first, unread), announcements (sending, results, CSV export opening in Excel, pending list). 120 tests.
- UI: A "Messages" screen with the unread count, an "Announcements" screen for sending and results, the mandatory popup dialog, a "Departments" sub-tab under Users, and a "Direct manager and department" card on the user page. 137 Vitest tests and 37 Playwright.

### Security
- Only its two parties read a message, not even the system administrator if they are not a party.
- Sending announcements needs an all-regions delegation (from a security review: the announcement reaches everyone, so a region-limited delegation is rejected).
- CSV cells beginning with `= + - @` are prefixed with `'` so Excel does not execute them as formulas.

### Open
- A new employee remains "awaiting assignment" until assigned a role, so they do not reach the messages screen before that (the announcement popup works for them). Real roles and assignments are the next step.
- No email notification yet; it comes with the notification service.

## 2026-10-28 (25) — "Online now" as a sub-tab under "Users"

### Changed
- Owner request: "Online now" is no longer an independent tab on the "Users and roles" screen; it became a sub-tab inside the "Users" tab beside "Deleted" (Users | Deleted | Online now). It appears to whoever holds the `manage_users` permission as before, and the link `/admin/online` did not change.
- This request also carries moving "Online now" from the sidebar (commit `dd20b4d`), which did not enter `main` because PR #39 was merged before it.

## 2026-10-28 (24) — A single "Users and roles" screen with tabs

### Changed
- Owner request: Merging users, online now, roles, groups, delegation, and the responsibility matrix into a single screen titled "Users and roles" with six tabs ("Online now" after "Users", appearing to whoever holds the `manage_users` permission as before). The sidebar shows a single entry opening the first tab allowed for the person, and each tab appears only to whoever holds its module permission. Links did not change (`/admin/users`, `/admin/online`, `/admin/roles`, `/admin/groups`, `/admin/delegation`, `/admin/matrix`), and the command palette (Ctrl+K) still jumps directly to each tab.

## 2026-10-28 (23) — Appointing a system administrator from the user page

### Added
- "Appoint system administrator" and "Remove from system administrators" buttons on the user page (for the system administrator only, not for themselves): activates the pending account first, then adds it to the system administrators group, with a reason and re-authentication. A "System administrator" badge.
- `GET /users/picker` real in the API (active users only, name and employee number), passed in hybrid mode so real users appear in the name picker.

- `tools/install/update.sh`: Updating the existing installation with one command and no questions (pulls the branch, then runs `install-ubuntu.sh --update` with the previous run's answers). And the installer says explicitly when the API code does not exist yet.

### Changed
- Contract 0.3.1: `UserPickerItem.employee_id` may be null (a local account with no employee number).

### Security
- `GET /groups` and `GET /groups/{id}` require the `admin.groups` view permission (any signed-in user used to see all groups and their members, including system administrators).
- The name picker `GET /users/picker` searches name and employee number only, not email (partial matching used to allow any user to discover addresses character by character).

## 2026-10-28 (22) — Local password login and the first real API

### Decisions
- **Local login is built now, and M365 later beside it** (owner decision 2026-10-28, ADR 0012, replacing "deferred" in ADR 0002 §10): The administrator creates the user with a temporary password shown once, which the user changes at first login; a single field (employee number, email, or phone) with the password; TOTP later with an enable switch; when M365 is added, both methods remain.

### Added
- Contract 0.3.0 (additive): `POST /auth/local/login`, `/auth/local/password`, and `/auth/local/step-up`, `POST /users`, `POST /users/{user_id}/password-reset`, the fields `auth_method`, `must_change_password`, `phone`, `local_sign_in`, and `step_up_method`, and codes `invalid_credentials`, `password_change_required`, and `weak_password`.
- Migration 0010 (`db/sql/009_local_sign_in.sql`): `local_credentials` (not read by `pmis_app`), `user_sessions` (sessions in PostgreSQL instead of Redis temporarily), `users.phone`, `m365_object_id` becomes optional, and the functions `auth_local_*`, `idm_create_local_user`, `idm_reset_local_password`, and `idm_bootstrap_admin`. And `db/sql/app_grants.sql` as a deployment step for `pmis_app` privileges.
- `apps/api`: The first NestJS API: local login, session and CSRF, password change, password re-authentication, `/me`, users (list, create, details, status, password reset), groups (list, details, adding and removing members). 82 tests on PostgreSQL 16 as `pmis_app`.
- `apps/web`: Password login screen, mandatory password change, password re-authentication, "New user" and "Reset password" with the temporary password shown once. Hybrid mode `VITE_REAL_API=auth-users`: login, users, and groups are real and the rest is mock data. 117 Vitest tests and 30 Playwright.
- Installer: In-place upgrade keeping answers, the `gsdn-pmis-api` service, passing `/api/` in nginx, migration tracking in `pmis_admin.migrations`, and creating the first system administrator.

### Security
- Login failure always gives the same response; 15-minute lockout after 5 attempts; rate limits per IP and per identifier; argon2id.
- Resetting the password of a user holding permissions or linked to M365 is for the system administrator only (from a security review: whoever sets the password can log in in its owner's name).
- The installer passes secrets via stdin, not via the command line.

### Open
- Real roles and assignments (a new user remains "awaiting assignment" until they are built, except whoever is added to the system administrators group).
- `PATCH /users/{id}` for the employee number: there is no database function (`idm_link_employee_id` does not exist), returning 422 `not_supported`.
- No `version` column in `users` and `groups`: the ETag is derived.

## 2026-10-28 (21) — Interactive installer on Ubuntu

### Added
- `tools/install/install-ubuntu.sh`: Asks on the server about the address (domain or IP), ports, HTTPS certificate type, database name, `pmis_app` password, and firewall, then installs PostgreSQL 16, runs migrations 0001–0009, builds the UI in MSW mode, and serves it via nginx over HTTPS. No password is written in the repository; settings are in `/etc/gsdn-pmis/pmis.env` (for the root user only).

## 2026-10-26 (20) — Contract 0.2.6, SLA and weights publishing, and the handover package

### Added
- Contract 0.2.6: SLA rule drafts and their publishing (previewing affected tasks, effective date, reason, re-authentication, the option to apply to open ones), weight-set drafts and their publishing (100% verification per level), replaying project status with older weights, and enumerating export column codes.
- UI: The SLA and weights screens with draft, preview, publishing, and copying. 100 Vitest tests and 26 Playwright.
- Updated `HANDOVER.md`, and `docs/handover/db-gaps.md` (11 items the database lacks).

### Changed
- `POST /settings/holidays/import` requires `reason` (an incompatible change, and the UI is updated).

### Security
- Opsera check before upload (gitleaks, semgrep, grype, checkov, hadolint, and npm audit): no new findings. Two old high findings: a false alarm for a localStorage key name in the capacity tool, and a script in an external skill under `.claude/skills`.

### Open
- 5 medium vulnerabilities in UI packages (react-router, tailwindcss, and postcss) need updating in a separate PR.
- No project-status screen, and no adding an SLA rule for a task with no rule. Bundle size 623 kB.

---

## 2026-10-26 (19) — UI application: phase 3b

### Added
- Settings: Work calendar and holidays (add, edit, delete, import, confirming tentative ones, 14-day warning, empty-year banner), weekend days, SLA, weight sets (verifying the 100% total per level), structural freeze (lifting it with a reason, re-authentication, and writing `structural-freeze`), DLP warranty period with its versions, idle-task warning days, notification policy (each threshold's range, the escalation rule after the reminder, mandatory-kind locks), retention periods, and employee-register field visibility.
- Security log (filters, masked identifiers, IP for the administrator only, export, integrity checking of the audit and security logs) and "Online now" (refreshing every 15 seconds with the `X-PMIS-Live` header and ending sessions).
- Users: Deleted tab, disable/delete/restore with a reason and re-authentication, a "last administrator" message, and a "disabled/deleted account" badge wherever the task holder appears (B14).
- Delegation to a role or group with regions, modules, and `allow_redelegate`; "act on behalf" calls `act-on-behalf`; a "disabled holder" alerts list.
- A third demo account `auditor` holding `view_security_log` only. 94 Vitest tests and 20 Playwright (Arabic and English), and screenshots in `design/screens/app/`.

### Open
- The contract does not include publishing SLA rules and weight sets (GET only), so the button is disabled. Required from the tech-lead.
- Export column codes are not enumerated in the contract; `site_name`, `task_name`, and `task_state` were used temporarily.
- Holiday import carries no reason field.
- Bundle size 589 kB (172 kB compressed); code splitting is not implemented yet.

---

## 2026-10-26 (18) — Client infrastructure sizing tool

### Added
- `tools/capacity-sizer/index.html` v1.0: A standalone offline tool, specific to Workspace components, handed to the client. It calculates processors, memory, and disk for each component (nginx, API, workers, PostgreSQL, Redis, MinIO) for production, backup, and testing, annual storage growth, local and external backup, and restore time against RTO. Arabic/English, light/dark, three ready scenarios, saving and opening JSON with validation, comparing up to 3 scenarios, and an A4 report for printing. 32 Playwright tests.

### Open
- Performance parameters (requests/second per core, queries/second, the hot set) are planning assumptions; confirmed with a load test before purchase.

---

## 2026-10-26 (17) — Security hardening for contract 0.2.5

### Security
- No one can grant themselves delegation rights by joining the delegated-to group or role: adding oneself is rejected (`self_beneficiary`) except by a system administrator with no delegation.
- Copying a person's assignments to oneself is rejected (`self_beneficiary`) except by a system administrator with no delegation.
- All security notification kinds are mandatory for system administrators, and editing security or system rows in the notification policy needs re-authentication and a system administrator with no delegation, and administrators are alerted.

---

## 2026-10-26 (16) — Contract 0.2.5 (phase 3b and administration screens)

### Added
- Delegation to a role or group with regions, modules, and `allow_redelegate`; export column codes; `POST /tasks/{task_id}/act-on-behalf` (B12b).
- Notification policy and its index (25 kinds, including mandatory ones: no holder, log-integrity defect, retention reduction, granting/revoking an MFA exemption).
- Security log and its export, integrity verification of the audit and security logs, active sessions and ending them, and retention periods.
- Soft deletion of a user, their restoration, and the deleted list (B14), `holder_account_status` on tasks, and the `holder_deactivated` alert.
- Two new permissions: `manage_users` and `view_security_log`.

### Changed
- `DelegationInput.to_user_id` is no longer mandatory (the target may be a role or group); UI types need updating.
- `confirm_text` is mandatory in lifting the freeze (`structural-freeze`) and publishing a workflow version (`v<version>`), with error `confirmation_mismatch`.

### Security
- `ip` appears to system administrators only in sessions and the security log; a non-matching identifier is stored masked only.

### Open
- There is no independent dismantling operation in the contract, so no type-to-confirm for it yet.
- Proposed default values need your confirmation: an "idle" window of 5 minutes, a maximum retention of 3650 days.

---

## 2026-10-26 (15) — Administration screens learned from the ETS reference, and decision B14

### Decisions
- **B14 — Tasks of a disabled or deleted account:** Nothing transfers automatically. Tasks remain in the employee's name with a "disabled account" badge, and their lead is alerted immediately to choose (keep, reassign, act on behalf) as in B12b, and a level with no holder goes to the system administrators' inbox (B10). SLA neither stops nor resets. Deletion is soft, with a reason and MFA, with a deleted list and restoration.
- Adopting administrative patterns from a reference document for another system (ETS) within phase 3b scope, with our rules taking precedence on conflict.

### Added
- Notification policy (thresholds with an allowed range, summary hour, kind × role matrix, mandatory kinds).
- A separate login and security log, with hiding an identifier matching no one (a keyed fingerprint instead of the text).
- An integrity-verification button for the audit-log and security-log chains.
- "Online now" and ending sessions.
- Retention-period settings with a minimum, and a mandatory alert on reduction (audit log fixed at 10 years).
- Rejecting unknown setting keys and cross-field validation; type-to-confirm for dangerous actions; a "last administrator" guard with code 409.

### Open
- Not adopted from the reference: local passwords and lockout policy (managed in Entra), confining user administration to the administrator (conflicts with delegation), the automatic substitute on leave (conflicts with B12b), the backup and upgrade centre (IT and programmer work; a read-only status panel may be added later).

---

## 2026-10-25 (14) — UI application: phase 3a

### Added
- **Users and roles** screen: The users list with its states (including "awaiting assignment") and an "MFA exempt" badge, and user details with their assignments (role, level, team, regions, modules, validity, and permission profiles). Assignment by role (several people) and by person (several roles) with a `dry_run` preview, and bulk actions: editing, ending, and copying assignments. MFA exemption (until a date or until revocation, with the reason and re-authentication) disabled for the user themselves.
- **Roles** screens (defined by the administrator, with `can_hold_matrix_levels`), **Groups** (adding and removing members), and **Delegation** (granting and revoking, and preventing delegation to oneself).
- **Absence and cover** screen (B12b): Recording absence (annual for the employee themselves, and sick and emergency for the lead), an "absent" badge, and leader decisions (keep, reassign, act on behalf) for each task, site, or all open tasks, with a mandatory reason and for the eligible only, with the warning that the service-level agreement is neither reset nor stopped, and the idle-tasks list.
- **Export**: An "Export" dialog in the top bar and sites page (the whole project or parts from `GET /exports/parts` with regions and an "as of" date), a my-exports list with status and download, and an "Export current view" button in the sites list and task grid sending `view` with filters and columns.
- MSW mocks for these UIs with mock data, Vitest and Playwright tests (Arabic and English), and screenshots in `design/screens/app/`.

### Changed
- "Why locked?" reads `TaskSummary.lock_reasons` with no additional request; and fixing the narrow "100%" text in stream rings.
- `downloadFile` reads `Content-Disposition` per RFC 6266 (preferring `filename*=UTF-8''…` then `filename=`) because export file names are Arabic, with a test.
- The re-authentication dialog is above the other dialogs (it used to hide behind the assignment dialog).

### Open
- The contract does not include in `DelegationInput` regions, `allow_redelegate`, or delegation to a role or group, so the UI is confined to delegation to a user with rights and a period. Required from the tech-lead.
- Export column codes (`view.columns`) are not defined in the contract; temporary names were used.

---

## 2026-10-25 (13) — Contract 0.2.4 (lock reasons, task slots, and template batch)

### Changed
- `contracts/openapi.yaml` 0.2.4 (additive): The optional field `TaskSummary.lock_reasons` (the same `LockReason` elements as in `GET /tasks/{task_id}`) so "Why locked?" needs no additional request, the operation `GET /tasks/{task_id}/slots` lists the task's document slots (`DocumentSlot`), and an import batch resulting from a task-side template upload carries `task_id` and `site_id` (a new `site_id` field in `ImportBatch`, and `task_id` documented in the creation request). ADR 0011 (0.2.4 supplement).

---

## 2026-10-25 (12) — Contract 0.2.3 (full, partial, or current-view export)

### Decisions
- Owner request: The user chooses from a list between "the whole project" or specified parts (each register, sites and milestones, tasks, project status, dismantling), and each list screen has an "Export" button exporting the current view with its filters and columns. Each part keeps the Master sheets and their column order, content is confined to B3 scope, and the `export` permission is required for each part (and the 403 response lists the rejected parts).
- `parts` and `view` do not combine (422). File name: `GSDN_Site_Master_<date>.xlsx` for the full and `GSDN_<part>_<date>.xlsx` for others.

### Added
- `contracts/openapi.yaml` 0.2.3 (additive): The optional fields `parts` and `view` in `POST /exports/master`, `GET /exports/parts` (the parts allowed for export in English and Arabic with a Master sheet), and the field `kind` (`full`/`partial`/`view`) with an echo of `parts`/`view` in `MasterExport`. ADR 0011 (0.2.3 supplement).

### Security
- Export applies the same field-level rules applied in read routes: custom fields and restricted employee fields (phone and email) the user is not entitled to read are deleted or emptied, and the system administrator alone is exempt. A mandatory server test (ADR 0011).
- `GET /exports/master/{export_id}/download` now streams the file (200 with `Content-Disposition: attachment` and `Cache-Control: no-store`) as `/files/{file_id}/download` does, instead of the 302 redirect, and its lint exception was removed.

---

## 2026-10-25 (11) — Contract 0.2.2 (full project export in Master format on demand)

### Decisions
- Owner request: Any user with the `export` permission can at any time download all project data as one Excel file with the same Site Master structure (all sheets and the 187 columns with custom fields having an export column). Content is confined to the user's regions and modules (B3), the system administrator gets everything, and every export and download is audited.

### Added
- `contracts/openapi.yaml` 0.2.2 (additive only): `POST /exports/master` (202 with a job of the new kind `master_export`, and an optional body `regions` and `as_of`, with `Idempotency-Key`), `GET /exports/master` (the user's latest exports), and `GET /exports/master/{export_id}/download` (302 to `GSDN_Site_Master_<date>.xlsx` with audit, and 410 `export_expired` after retention expiry, default 7 days via the setting `master_export.retention_days`). ADR 0011 (0.2.2 supplement).

---

## 2026-10-25 (10) — UI application: phase 2

### Added
- **Sites** screen: Filters (region, scenario, status, phase), search, and a mini stream bar in each row, with virtualised scrolling and cursor page loading.
- **Site page**: A header (site, region, scenario, status, and group progress information), the milestone stream in dashboard-stream style (progress rings and a stepped stream), the task table grouped by phases with planned and actual dates with inline editing, SLA (minimum, maximum, and lateness status), status, ball owners with employee number, document counter, downloading and uploading the task template, and "Why locked?". Keyboard: arrows, Enter, and Esc. Optimistic updates with rollback on failure.
- **Task drawer**: Dates, named document slots (drag and drop or click), a "Submit for review" button disabled until mandatory slots are filled, submission, review, approval, and return actions (the note is mandatory), bypass and self-approval preview (B5/B6/B7) with re-verification at final approval, comments and history, and the absence badge (B12b).
- **Responsibility matrix**: Phase, register, and dismantling rows (B11), levels 1–3 per row, cells accepting users, roles, and groups (chips with a hover card), an "all members must approve" switch, live bypass preview, and publishing with a reason and re-verification.
- An MSW layer for the used endpoints only, with Vitest tests (11 new) and an end-to-end Playwright test in English and Arabic, and screenshots in `design/screens/app/`.

### Changed
- The approvals screen uses `documents_summary` and does not send an additional `GET /tasks/{id}`, and shows ball owners with employee number (as does "My work").
- The return-with-note dialog became a shared component.

### Security
- Preventing path traversal from the UI side (CSPT): Any identifier coming from the link or server and inserted into an API path is checked in one place (`buildUrl`), so a link such as `?task=../users` cannot direct a request to another operation. A new test.

## 2026-10-25 (9) — Contract 0.2.1 (closing UI gaps)

### Changed
- `contracts/openapi.yaml` 0.2.1 (additive only): `MatrixAssignee` carries `employee_id` and `user_id`, documenting the `return_to` whitelist (`/my-work` by default and `/step-up-done` for the step-up dialog, with `return_to` included in `step_up_url`), and `ApprovalItem.documents_summary` for approval details with no additional `GET /tasks/{id}` request. Two of the three gaps raised in (8) are closed; the unread counter remains open. ADR 0011.

---

## 2026-10-25 (8) — UI application: phase 1

### Added
- `apps/web`: The UI application skeleton (React 18, TypeScript, Vite, and Tailwind with `tokens.css` variables for light and dark, TanStack Query, react-router, react-i18next in English and Arabic with RTL via `dir` and logical CSS properties only, and a local Cairo font with no CDN).
- API layer: Types generated from `contracts/openapi.yaml` via `openapi-typescript`, and a typed fetch client (`credentials: 'include'`, problem+json, `If-Match`, and handling 401 `step_up_required` with one retry). Authentication with a BFF session cookie (ADR 0002), with no MSAL and no tokens in the browser.
- MSW layer (browser in development and Node in tests) with the login rule: `GET /auth/login` behaves in the same form whether the identifier exists or not, and an email is never derived from a number or phone.
- Screens: The shell (permission-based menu, Ctrl+K search, language, appearance, and notifications), the single login inbox, the employee-number step at first login, the "awaiting assignment" state, "My work", "Approvals" (details, approval/return with a note, and bulk approval with one verification, and optimistic updates with rollback on failure), and the employee card (number beside name).
- Tests: Vitest (21 tests) and Playwright (login ← my work ← approval in Arabic and English), and screenshots in `design/screens/app/`.

### Open
- Contract gaps raised to the tech-lead: `MatrixAssignee` with no `employee_id` (the number beside the name for the level holder), no known whitelist for the `return_to` path after step-up (`/step-up-done`), and no unread counter outside `GET /notifications`.

---

## 2026-10-25 (7)

### Decisions
- The owner approved the new screens in the prototype (14–29).
- The programmer agreed to API contract version 0.2 (ADR 0011), and to the UI technology React + Vite + Tailwind.
- Starting to build the real UI application `apps/web` with mock data (MSW) from the contract.

## 2026-10-25 (6) — The missing screens in the prototype

### Added
- A single-field login screen; work calendar and holidays (a seed of 28 holidays, import, confirming "approximate", 14-day reminder); employee register with visibility settings and a "what does this person see" preview; absence and cover page (keep/reassign/act on behalf, the stopped-tasks list); MFA exemption badge; structural-change freeze and B8 warning; DLP settings; form-template management; registers (procurement, risks, Grid Power) with an approval drawer; 14 new matrix rows; employee card on matrix names.
- New tests `tests/v6.js` (135 passing) in addition to 120 in `tests/test.js`; 16 screenshots in `design/screens/latest/` (14–29).

### Security
- The prototype follows the new login rule: the employee number or phone does not become an email in `login_hint` (a new test).

### Open
- Trial and parallel-running dates in the prototype are mock (freeze window 2026-09-28 → 2026-11-12) until the owner defines them.
- The remaining registers (contractors, Optical Fiber, permits, warehouse, quality, change, readiness, As-Built, meetings) appear "not built in the prototype" and are built in the real application.

## 2026-10-25 (5) — Contract version 0.2

### Decisions
- Editing the employee register (add, edit, disable, import, visibility settings) requires additional identity verification.
- Importing holidays from the approved Excel template only.
- Stopped-task warning: Any status change or comment counts as movement.
- The list of actions requiring additional verification in the contract is approved as it is.

### Security
- **Single-field login:** The employee's email from the register is never sent in the redirect link (it used to reveal any employee's email to whoever wrote their employee number or phone). The account is prefilled on the Microsoft page only if the employee wrote their email; and the match is kept on the server and verified on return.
- **Custom fields:** The validation pattern (regex) is limited to 200 characters, and is checked and matched with a linear engine (RE2) with a time limit to prevent server disruption (ReDoS).

### Added
- `contracts/openapi.yaml` from 0.1.0 to **0.2.0** (additive only, no deletion or renaming): operations from 84 to 193 (109 new) in 16 new tags, and a "Changes since 0.1" section in the contract description. Purpose: building the full web application on MSW mocks.
- Authentication: `GET /auth/login?identifier=` (email, a 4-digit employee number, or an E.164 phone) returns the same redirect whether a match exists or not, with rate limiting (ADR 0002 §9b). Local password login remains deferred and was not added.
- Employee register: search and hover card (visibility applied on the server), creating, editing, disabling, reactivating, importing from a template, and email and phone visibility settings (per role, group, or person, and hiding for a specific employee).
- Absence and reassignment (B12b): absence records, `POST /tasks/reassign` (a task, site, or all of a person's tasks; assigning to an eligible person, acting on behalf, or keeping; with the reason), the eligible, administrator alerts, and the idle-task warning setting.
- Exempting a user from MFA (set/revoke, expiry date, reason, step-up, and no exemption for oneself).
- Holidays (B12): creating, editing, deleting, importing, and confirming a tentative holiday, and weekend days; structural-change freeze (B9: setting the window and lifting it with a reason and step-up); and DLP settings (CW and TE months with versions).
- Registers (B11) and Dismantle: the `/registers` catalogue and their records (create, edit, submit, review, approve, reject, and void); and matrix rows now carry `kind`.
- Document library (definitions and publishing), approved templates (download with embedded identifier and version, upload, checking, difference preview, approving row by row or all at once, and undo), generated DN, RN, PAC, and FAC forms (preparation, generating a numbered PDF, voiding with reissue, and download) and their templates and numbering sequences, warehouse inventory (items, balances, and pending and reserved movements), quality defects (Snags) and their photos, and custom-field definitions.
- Notifications (list, reading, and preferences), reading the system log, dashboard indicators (phase completion pipeline, by region, delay attribution, health index, final-closure index), and project status with the weight-set version and its weekly snapshots.
- `docs/adr/0011-contract-v0.2.md`: The reason, scope, what the developer must review, and open points.

### Changed
- Small additions to 0.1 shapes: `User.mfa_exempt`, `TaskSummary.holder_absent` and `idle_working_days`, `Problem.reason`, error codes `freeze_active`, `insufficient_stock`, and `role_in_use`, new job kinds, and `updateRole` mentions 409 and 422.

### Open
- The new `x-db-path` names are proposals for the database engineer. Dashboard indicator shapes are a draft until reviewed with the legacy dashboard in P3. Holiday import with an xlsx template only or with a CSV file too? And does editing the employee register need step-up? (ADR 0011).

## 2026-10-25 (4) — Repository cleanup for handover

### Added
- `docs/customer/`: Customer documents in Arabic then English: system description, change log, and structure and data diagram, with `README.md` listing documents planned later (user and administrator guide after P2, code reference from P1, operations guide in P3). Their source is `owner-answers-2026-11-04.md`, ADRs, and specifications only, and what the sources did not define is written "to be confirmed later".

### Removed
- `Dashboard.html` (the legacy dashboard), and its `CHANGELOG.md` and `docs/GSDN_Dashboard_Reference.md` in the repository root.
- Early design experiments: `design/GSDN_Workspace_Site_Page_Concept.html` and `design/GSDN_Workspace_Visual_Directions.html`, and the old unused colours file `design/prototype-v2/app.css`.
- 3 old screenshots in `design/screens/`; the test now writes them in `design/screens/latest/` (11–13) with relative paths.

### Moved
- `dashboard/` ← `docs/reference/legacy-dashboard/` (a read-only reference for P3 dashboard indicators and pipeline style).
- `build/GSDN_Rebuild_Decisions.md` ← `docs/reference/GSDN_Rebuild_Decisions.md`.

### Changed
- A new root `README.md` specific to the system. Updating all paths in `owner-answers-2026-11-04.md`, `rules.md`, `HANDOVER.md`, `README_AR.md`, and agent files.

### Kept deliberately
- `GSDN_Site_Master.xlsx` and `build/*.py` (the Master generator).
- Agent skill files: the account bootstrap script copies these skills to the owner's agent account, so deleting them would break its setup. Development tools, not part of the system.

### Verification
- Prototype: 120 passing tests, 0 failures. The four print forms: OK. Building the reference dashboard after the move gives the same file unchanged.

## 2026-10-25 (3)

### Added
- `HANDOVER.md`: A handover file for the developer who will take over the server, database, and API.
- A reference to this log in `CHANGELOG.md` in the repository root and in `README.md`.

### Decisions
- **A single login field, and login is via Microsoft 365:** The employee writes the email, employee number, or phone, and the system searches the employee register and directs them to Microsoft with their email (`login_hint`). No passwords in the system, and the screen does not reveal whether the person is registered. The employee register and its data remain and are used now.
- **Local login (employee number or phone + password) is deferred to a later phase:** The first version remains on Microsoft 365 only. The proposed design is kept in ADR 0002 §10.
- **Phone and email visibility on the card:** By default for all registered company employees, with settings on the register screen to define who sees and who does not see each field, and hiding a field for a specific employee.

### Open
- P1: Phone and email field visibility settings on the register screen.
- When local login is enabled later: confirming "phone + password", and the Microsoft Graph permission `User.Read.All` from IT.

## 2026-10-25

### Decisions
- **Employee register:** The employee number (4 digits) appears beside each assignee's name, and hovering or focusing on it opens a small card with register data. No final deletion: disabling only.
- **B12b — Employee absence and reassignment:** No automatic transfer. The assignee remains until the team lead (or whoever holds the `reassign` permission or the system administrator) decides: keep them, assign someone else, or work themselves "on behalf". Reassignment does not touch data, does not zero or stop SLA, and does not change the completion percentage. Recording absence is optional for warning, with a warning to the lead about any task stopped for two working days (editable).
- **B12 — Official holidays:** A "Settings ← Work calendar" screen to add, edit, delete, and import national and religious holidays and weekend days; a 2026–2027 draft (religious ones "approximate" until confirmation, with a 14-day-ahead reminder); editing recalculates SLA for open tasks only.
- **B11 — Matrix rows for registers and dismantling:** A row for each register and a row for dismantling (Dismantle), each with its level owners and level count (1–3) defined by the administrator.
- **B10 — A task with no owner / "all members":** An orphan task goes to the system administrators' inbox with an immediate alert and appears on the dashboard "with no owner", and is not bypassed; and in "all members must approve", one member's rejection rejects the task.
- **Exempting a user from 2FA:** The system administrator (or a delegate) removes the two-factor requirement inside Workspace for any registered user, temporarily or until revocation; with a reason and additional verification from the administrator themselves, they do not exempt themselves, and it is recorded and the user is notified by email. It does not cancel MFA imposed by Entra (done at IT).
- **B9 — Structural freeze during trial and parallel running:** No adding/deleting/ordering phases or gates and no moving tasks; only the system administrator lifts it, with a reason and MFA. Light edits and tasks added within a phase (B8) are available.
- **B8 — An added task delays the phase against the Master:** A warning on adding, explicit confirmation during parallel running, and the difference is marked in the comparison report "because of an added task" and not counted as a transfer error.
- **B7 — Changing the approval level count:** Applies to new and unsubmitted tasks; the task keeps its path at first submission and completes on it even if rejected and returned to entry.
- **B4 — Who sees the audit log:** System administrators and PM in full; a team lead for their modules and regions only; others by granting `view_audit` from the permission grid. Every viewing of the log is recorded.
- **B3 — Visibility for whoever holds more than one role:** The sum of their roles, each role confined to its regions and modules; scopes do not intersect (CW Tripoli + Zawiya reviewer ≠ CW Zawiya).
- **B6 — Rejection after automatic bypass:** Returns to whoever actually acted, sees the rejection note, corrects, and resubmits; the bypass repeats and is recorded.
- **DLP (defect liability period):** CW = 3 months, TE = 12 months from the PAC date; editable settings (`dlp.months.cw` / `dlp.months.te`), and the value is saved on each PAC.
- **B5 — Self-approval:** Allowed when a person holds all levels, with escalating MFA and a "self-approval" mark.
- **B2 — Default approver:** The phase's main role; the Project Manager approves Final Closure; editable.
- CW forms (DN, RN, PAC, FAC) are issued by the system and filled automatically; item tables are from warehouse movements, not from the form. TE forms are deferred.
- Phases and gates are editable by the administrator (light edits immediate, and structural ones as a new workflow-definition version).
- Roles are defined fully by the administrator (example: an "Administration" role for viewing the follow-up dashboard only).
- The system administrator delegates any permission to any person, role, or group; the system administrator is a group of one person or more.

### Added
- `docs/spec/staff-registry.md`: Fields and validation, importing from an approved template (`TPL-STAFF`), first-login matching, the card, audit, acceptance criteria SR-01…SR-10, and requests to the database-engineer and tech-lead.
- `db/seed/staff-registry.draft.csv` (25 mock rows covering all main roles and regions) and `tools/staff-registry/check_registry.py` for verification.
- Prototype: The employee card (`role="tooltip"`, opens on hover and focus and closes with Escape and leaving, a touch on mobile, works RTL and in dark mode) in the task grid, drawer, approvals, and my work, with a new Playwright test (120 passing tests) and screenshot `screens/latest/10-hover-card.png`.
- `db/seed/holidays-2026-2027.csv`: 28 holidays (fixed national + approximate religious).
- `CHANGELOG.md` (this file) and a rule in `owner-answers-2026-11-04.md` to update it with every PR.
- The four form templates `design/forms/templates/*.tpl.html`, the `render.js` engine (A4 PDF via Chromium), sample data, `items-seed.csv` (28 items CW-001…CW-028), and `bindings.md`.
- Recent screenshots of prototype v2: `design/screens/latest/` (9 screens).
- ADRs 0001–0010, OpenAPI contract 3.1 v0.1 (83 operations), and the P0 gate report (`docs/adr/P0-gate-report.md`).
- Migration `0009_identity_writes`: Identity writes through `idm_*` functions only.

### Changed
- `build.py` embeds the register from the CSV file in the prototype.
- PAC/FAC samples with a three-month DLP duration (2026-10-25 → 2027-01-25).
- Contract: `return_to` with a restricted pattern + an allow list, and separating `GET /users/picker`.

### Security
- Phone and email on the card are subject to field-level permissions (default: internal employees only), and all injected data is escaped.
- Form templates: The version number is printed via the numeric `template.version_css` (preventing CSS injection in the page margin), and the engine prevents any network request other than `data:`.
- Identity writes: Checking the resulting status, privileged-group membership, and `idm_end_assignment` consistency with the other checks.

### Open
- Owner request: User login by email, employee number, or phone; how to combine it with M365 SSO awaits his reply. No design for password or OTP login.
- P1: The `user_absences` table, a `reassign` action in the permission grid, an assignee field at task level, and a "stopped N days" warning job.
- P1 migration for the `holidays` table: columns `name_ar`, `kind`, `tentative`, and API endpoints for adding, editing, and deleting.
- Implementing 2FA exemption in P1: fields `users.mfa_exempt_*`, an `idm_*` function, and an API endpoint in the contract.
- **Implementing B3 in the database:** The design is decided in ADR 0003 §3 (a region set per module `app_resolve_region_ids(user, module)`), but current RLS uses a single region union per user. Implemented in P1 with the signed session context (ADR 0003 §6).
- Remaining gate questions: B4, B7–B13, B1 (registering the Entra application at IT).
- Re-running database scenario tests (workflow, SLA) within the QA suite in P1.
- XSS notes in the prototype (`esc()` in views1.js) with the designer.

---

## 2026-10-24

### Decisions
- NestJS + PostgreSQL on an internal server; M365 login for employees only; 2FA via Entra later.
- Role assignment is many-to-many in both directions, and groups in matrix cells.
- SLA (minimum/maximum in working days) and Project Status weights are editable and versioned.
- Custom fields on registers, sites, and tasks, and a permission grid per module and screen.
- ERPNext colours (frappe-ui 1.0.2) with the Cairo font; the completion pipeline in follow-up-dashboard style.
- A two-week trial in Tripoli, then parallel running with the Master for a month.

### Added
- Specifications: `docs/spec/` (69 tasks, 92 stories, rules, open questions).
- Prisma schema (75 models), migrations 0001–0008, `db/erd.md`, and Master column mapping (187 columns).
- Design tokens `design/tokens.*` and prototype v2 (108 Playwright tests).

### Security
- RLS by regions split by command, sub-table coverage, composite keys, revoking EXECUTE from PUBLIC.
