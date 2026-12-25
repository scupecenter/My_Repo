# STATUS

Dated repository snapshot. Baseline: 7,401 master-list entries exported on 2026-12-09 at 14:24 EET. The table retains one separate repository-only entry and includes targeted corrections verified on 2026-12-10; it is not a fresh export or a live completion report.

**Current snapshot (2026-12-25 15:13 EET):** **Current state (2026-12-25 15:13 EET):** `main` is `79504871c8c3` (descriptive-files refresh `b2f253419f38` on top of `69ec9ff328cd`, followed by neutral issue-tracker wording in `pmis/HANDOVER.md`) after merge #4303 (Jira single carrier, merged 2026-12-25 14:12:53 EET), preceded the same day by #4405 (governance roles seed, merged 12:47:49 EET) and #4441 (main quality-gates repair). Since the 2026-12-24 17:32 EET snapshot, merged pull requests also include #4380, #4427, #4058, #4330, #1812, #4406, #4426, #4423, #4431, #4268 (AI/Ask governance: hard `can_execute=false`, single Ask engine, `portfolio_id`) and #4272 (ERP union). The agreed ledger total is 173 with 0 dropped (Master decisions 588-591): items 150-156 are the governed AI actions system carried by open #4442; items 157-161 are the five review gap fixes in their own carriers (#4413, #4440, #4408, #4417 and merge preparation), audit PASS is confirmed for 0 of the 5; items 162-169 are executed and uploaded in open carriers #4444-#4452 (gap items 164-169 implemented and uploaded, unmerged) (change-control loop #4444/#4447, project founding/orchestration chain #4450/#4451, payment milestone linked to contract/PO/IPC #4451/#4452, meeting actions to tasks and the handover chain #4449/#4446, and critical NCR/Snag to Corrective Work Order to QA_ASSURANCE escalation #4445/#4448), with duplicate carriers resolved by folding unique diffs into the survivor and closing only on 100% no-loss proof; items 170-173 are recorded in the canonical Master record under decisions 588-591 and are not claimed merged, green or operationally accepted here. Decisions recorded 2026-12-25 14:47 EET: migration numbers 999993 and 999994 stay with #2836 (grid_power/optical_fiber forward fixes), so #4449 renumbered its migration, SQL mirror and reservation to 999996 (head `4cf1adb1cdc7`, open and unmerged) and #4452 renumbered its migration, SQL mirror and reservation to 999997 (head `92585241fb3f`, open and unmerged); items explicitly declared DEFERRED in the Master remain deferred to their stage, neither dropped nor reserved; merging continues one carrier at a time in the recorded sequence, on exact-head 8/8 required checks and audit PASS; #4428 (`enforce_admins` activation, items 15/28) runs only after `main` is proven green (0 failure, 0 pending), followed by protection read-back and direct-push refusal proof; and #3497 (the `pmis/` to `sham/` rename) merges absolutely last. `main` head checks measured live on 2026-12-25: 19 runs reported so far = 2 success, 2 failure, 2 skipped, 13 pending; the failures so far are Knip + jscpd + Spectral (shrink-only ratchet gate) and Structurizr/C4 model and drift check, so `main` is red and is not declared green; the open repair carrier is #4453, with no baseline raised and no gate weakened. Branch protection measured live on 2026-12-25: exactly the 8 required contexts, `strict=false`, conversation resolution required, force-push and branch deletion forbidden, and `enforce_admins=false`. Other open carriers include #4440 (capability registry, head `196de9f50fe1`), #4439 (register fold 45/45 and Settings doors, head `ad396c6c5394`), #4412 -> #4413 -> #4415 (contractor/vendor portal stack), #4408 (mobile role companion), #4417 (support centre and updater, head `0f7e6038d0f7`), #4404 (Project Board), #4425 (automation engine priority and Cross-Control), #4429 (six-digit migration numbers), #4443 (CI sharding) and #2836 (generic grid_power/optical_fiber registers). #3103 is closed and not merged. Checking, merging and operational acceptance continue separately in parallel; uploaded is not merged, green-main or operationally accepted. The last complete Drive code copy is `My_Repo-2026-12-25-14-14.tar.gz`, uploaded on 2026-12-25 at 14:14 EET, 368408507 bytes, 9534 refs, `main` snapshot `65ffa1652afa`, https://drive.google.com/file/d/1faDyATU02TWaocWS5kjk7PagwqRzRfvI/view?usp=drivesdk. The canonical Master record remains the source of truth for item ownership and status.

The item table below is the retained dated baseline: 7401 master-list entries exported on 2026-12-09 at 14:24 EET, with targeted corrections verified on 2026-12-10 and one separate repository-only entry. It is not a fresh export and not a live completion report; a row status is not current where its carrier state changed after the baseline. Regenerate the table from the canonical Master record before using it as a completion report, and do not hand-edit rows to imply a newer export.

**Historical proof (2026-12-06, superseded as a current count):** 170 closed-unmerged pull requests were accounted 170/170 at that date — 20 in main, 64 carried by an open pull request, 84 partial resolved (24 artifact, 41 superseded, 19 substantive) and 2 rejected artifacts; unverified 0 and substantive missing 0. The closed-unmerged total at the 2026-12-22 snapshot was 345, so that proof does not describe the current set; recount live before use. Duplicate carrier #3265 was closed documented on 2026-12-22 as an empty shell; #2306 remains the sole open carrier of that work, to merge after exact-head checks and audit.

Lifecycle standard: Plan = future approved not started only; Ongoing/Execution = started with owner/carrier/status in the canonical Master record; Executed/Done = verified completion evidence in the Master record/history (for code: merged carrier on main + auditor CLEAN), removed from plan and ongoing; Issue Log = problems/defects only, closed when fixed/verified; HANDOVER/STATUS = current snapshot pointing to the canonical Master record with no duplicate item ownership; synchronized views/copies keep the same IDs/status. Preserve audit history/evidence in the canonical record.

Current execution (not plan items): continuous checking, audit and merging of open carriers, one pull request at a time, on the latest main, with exact-head checks and audit before merge. Nothing is executed until its carrier is merged on main with auditor CLEAN. The six end-phase items below remain plan only until their prerequisites are met.

## Remaining six plan items — executor detail

Plan count is 6. The six end-phase items below are detailed so any executor can run them without guessing; OWASP system-wide compliance and security review and visual inspection Level 3 are separate items, and final tests include load test and penetration test as subpoints. Execution items are not plan items; see `../HANDOVER.md` and the canonical Master record for their current state and do not duplicate their builds.

Common conditions for all six: start only in the end phase on a frozen final candidate merged on `main`; record the candidate SHA in every report; take/verify a dated backup first; use synthetic/test data unless a step explicitly says otherwise; never put passwords, tokens, reset links or secret values in evidence; log every defect as a separate tracked item, fix it in a ready (non-draft) PR through checks/audit/merge, then retest on the new merged SHA; a candidate change restarts every affected check. No item below is executed, and none is removed from the plan, until its success criteria and evidence are complete and signed off.

1. **OWASP system-wide compliance and security review (SEC-OWASP) — one item only.**
   - Decision: Owner final clarification, 2026-12-06 13:58 EET — keep BOTH visual inspection Level 3 (HOLD-VISUAL-L3, separate) and full OWASP as the system-wide security standard; plan count is 6. ASVS Level 3 security is inside OWASP (ASVS is OWASP's Application Security Verification Standard; cumulative L1 70, L2 253, L3 345 requirements) and is not the visual item. Full OWASP package: Top 10:2025 (10 categories, 248 CWE attachments), ASVS 5.0.0 (17 chapters, 345 requirements), API Security Top 10:2023, MASVS/MASTG/MASWE for the mobile app, WSTG, Cheat Sheet Series and Proactive Controls, Dependency-Check/supply-chain and SAMM where applicable; ZAP remains HOLD-ZAP, not duplicated here.
   - Goal: prove the whole final merged system follows applicable OWASP guidelines, or document each non-applicable control with rationale.
   - Prerequisites: build/feature freeze; candidate merged on `main` with recorded SHA and green checks; architecture, data-flow, roles/permissions and deployment configuration available; test accounts for every role; backup taken; final-test/ZAP findings available or run in parallel without changing the candidate mid-review.
   - Steps: record SHA, scope, environments and exclusions; map the full OWASP package (Top 10:2025 with all 248 CWE attachments, ASVS 5.0.0 through Level 3, API Security Top 10:2023, MASVS/MASTG/MASWE where applicable, WSTG, Cheat Sheet Series/Proactive Controls, Dependency-Check/supply-chain and SAMM where applicable) to applicable/not-applicable with rationale; assess architecture, authentication, session, access control, validation/encoding, cryptography, error handling/logging, data protection, communications, malicious code, business logic, files/resources, API/web service and configuration controls by code/config review plus manual negative tests; verify RLS/grants, least privilege, secrets handling, audit trails and secure defaults directly; log each finding with severity, affected OWASP guidance/control, reproduction and owner; fix in separate ready PRs (never weaken a control to pass); retest every fix on the new merged SHA and update the matrix.
   - Conditions: read-only review first; no production data or secret values in evidence; no deploy.
   - Success criteria: 100% of applicable OWASP guidance/controls assessed; zero open critical/high findings; every applicable control passes; not-applicable items have written rationale; medium/low findings fixed or formally accepted with owner and date.
   - Evidence: dated OWASP compliance matrix (guidance/control/result/method/candidate SHA), findings register, retest results and final sign-off note.

2. **Visual inspection Level 3 (HOLD-VISUAL-L3) — one separate item.**
   - Decision: Owner final clarification, 2026-12-06 13:58 EET — keep BOTH visual inspection Level 3 and full OWASP. This visual item is separate from ASVS Level 3 security, which is inside SEC-OWASP.
   - Goal: prove every in-scope screen/flow is visually correct and usable in Arabic/English, RTL/LTR, light/dark and agreed viewports/devices on the final merged candidate.
   - Prerequisites: build/feature freeze; candidate merged on `main` with recorded SHA and green checks; screen/flow inventory, roles/permissions, test data/accounts and agreed viewports/devices available; dated backup taken.
   - Steps: inventory every screen, dialog, state (empty/loading/error/success/permission-denied), print/export view and mobile-app surface; capture/inspect EN/AR, RTL/LTR, light/dark and agreed desktop/tablet/mobile sizes; check layout, overlap/clipping, alignment, typography, contrast, focus/keyboard visibility, icons, tables/forms/charts, dates/numbers/bidi and responsive behaviour; log each defect with screen, viewport, language/theme, screenshot evidence, severity and owner; fix in separate ready PRs; re-inspect every fix and affected screens on the new merged SHA.
   - Conditions: end phase only; synthetic/test data; no secret values or personal data in screenshots/evidence; no deploy.
   - Success criteria: 100% of in-scope screens/flows/states inspected; zero open critical/high visual defects; medium/low defects fixed or formally accepted with owner and date; final sign-off recorded.
   - Evidence: dated visual-inspection matrix (screen/state/language/theme/viewport/result/SHA), screenshot set, defect register, retest results and sign-off.

3. **Final tests and end reviews (HOLD-FINAL-TESTS) — one umbrella item; load test and penetration test are subpoints here, not separate plan items.**
   - Goal: prove the complete merged system is functionally correct, secure, data-safe and performant before acceptance.
   - Prerequisites: all agreed build items merged; candidate SHA frozen/recorded; green checks on `main`; isolated test environment restored from a dated backup with representative data volume; test accounts/roles/data prepared; monitoring/logging available; rollback/backup verified; written approval and window for load and penetration testing.
   - Steps: (a) functional — full API/web/unit/e2e suites plus critical journeys in Arabic/English RTL, permissions, workflow, registers, documents, dashboards, notifications and settings; (b) security — negative auth/session/access tests, RLS/grant checks, input/file/API abuse cases, dependency/secret scans; (c) database — migration replay from empty and from backup, seed, constraints/triggers/RLS, backup/restore and data-integrity checks; (d) performance — key pages/APIs/exports/reports against agreed budgets, recording p95 latency, error rate and resource use; (e) load test on the real server — ramp to agreed peak and sustained load with a realistic mix, watch CPU/memory/DB locks/queues, stop on agreed abort thresholds, verify recovery and data integrity; (f) penetration test — authorised scope/rules of engagement, authenticated and unauthenticated testing, exploit only to prove impact, no data destruction/exfiltration, report and retest fixes; (g) end reviews — results, defects, documentation, settings, backups and acceptance checklist reviewed with the owner.
   - Conditions: never load/penetration test production without explicit written approval, window and abort plan; fixes re-run affected suites plus smoke tests on the new SHA.
   - Success criteria: all critical journeys pass; zero open critical/high defects; database restore proven; performance/load budgets met at agreed peak with no data loss/corruption; penetration findings fixed and retested or formally accepted; end review signed off.
   - Evidence: dated report per subpoint with candidate SHA, environment, data volume, scenarios, pass/fail counts, metrics, findings, retests and sign-off.

4. **OWASP ZAP automated scan on a local demo copy (HOLD-ZAP).**
   - Goal: find web/API vulnerabilities by dynamic scanning without touching production.
   - Prerequisites: candidate merged, SHA recorded; local demo copy built from that SHA with synthetic data only; demo accounts for each role; ZAP updated; scope, excluded destructive actions and rate limits defined; demo snapshot taken.
   - Steps: start the demo copy and verify version/SHA and synthetic-data-only state; configure authenticated and unauthenticated ZAP contexts for web and API; spider/crawl, then passive and active scans with agreed policies; manually confirm every alert to remove false positives; record confirmed findings by severity with URL/parameter, evidence and reproduction; fix in separate ready PRs; rebuild the demo copy from the new merged SHA and rescan.
   - Conditions: local demo copy only — never production or a shared server; no real credentials, personal data or secret values in evidence; destructive payloads excluded.
   - Success criteria: full in-scope crawl/scan for authenticated and unauthenticated contexts; zero confirmed critical/high alerts; medium/low alerts fixed or documented false-positive/accepted with rationale; rescan on the fixed SHA proves closure.
   - Evidence: dated ZAP reports, scan configuration, candidate SHA, confirmed-findings register and rescan report.

5. **Live email/SMTP password-reset test after merge (HOLD-EMAIL-RESET-TEST).**
   - Goal: prove a real user can request a reset, receive the email through the configured SMTP service, and set a new password safely.
   - Prerequisites: reset work merged, SHA recorded; SMTP configured by an administrator with secrets in the approved vault/settings (never in files/evidence); dedicated test mailbox and test user; SPF/DKIM/DMARC checked where applicable; expiry, rate-limit, audit and notification settings recorded; disable/rollback switch known.
   - Steps: request a reset for the test user, recording time/response/audit entry without exposing the token; verify delivery, sender, subject, Arabic/English text, link domain and expiry; open the link once, set a compliant new password, sign in with it; verify the old password fails, the used link cannot be reused, an expired link fails, and repeated requests are rate-limited without account enumeration; verify session/token handling per policy and complete audit/notification records; repeat once after any fix on the new merged SHA.
   - Conditions: test mailbox/user only; never paste reset links, tokens, passwords or SMTP secrets into reports; no bulk mail; stop if mail reaches unintended recipients.
   - Success criteria: delivery within the agreed time; reset and sign-in succeed once; reuse/expiry/rate-limit/enumeration checks pass; audit complete; no secret exposed.
   - Evidence: dated checklist with candidate SHA, timestamps, delivery result, pass/fail per check and redacted screenshots/log references only.

6. **End-of-work review items m102, m109, m111, m112 (HOLD-END-OF-WORK-ITEMS) — one unified item, no duplicate rows.**
   - Goal: close the four end-of-work review points with evidence, or convert any real remaining gap into a tracked execution item.
   - Prerequisites: build complete, candidate merged with SHA recorded; final-test, ZAP, OWASP and visual Level 3 review results available; source definition/record for each of m102, m109, m111, m112 retrieved and quoted in the review note; owner/reviewer assigned.
   - Steps: for each code separately, state its original requirement, scope and acceptance criterion from the source record — if a definition cannot be found, stop that subpoint and escalate for owner clarification, do not invent scope; check the merged system, settings, documents and evidence against that criterion; mark each subpoint pass, fail or not-applicable with rationale; for every fail, create/link one tracked execution item with owner and ready-PR carrier, fix, merge and retest; update documents/settings only through the normal ready-PR route; obtain final owner sign-off for all four.
   - Conditions: one master row only; no silent scope change; no closing on assumption; any new build follows full-features/full-settings, ready PR, checks, audit and merge gates.
   - Success criteria: each of m102, m109, m111, m112 has a written verdict with evidence; zero unresolved fails; converted gaps merged and retested; owner sign-off recorded.
   - Evidence: dated review note listing each code, source definition, criterion, verdict, evidence links/SHA, converted items if any and sign-off.

| Item | Status | PR |
|---|---|---|
| Quality NCR/CAPA (11990) | Done | Failure -> NCR -> root cause -> CAPA -> retest -> independent verification in the Quality register; critical NCR blocks acceptance; PR #3719 pending check/merge |
| A1-18 | Carried by open PR | #2976 #3006 open |
| A1-19 | Duplicate (see canonical row) |  |
| A11Y-FIX-2617 | Carried by open PR | #2617 open |
| ACCESS-SCREENS-GAPS | Carrier merged; item not reassessed | #2611 merged |
| AGR-CHART-ENTRANCE-ANIM | Carried by open PR | #1905 #2903 open |
| AGR-DOCS-REMOVE-PILOT | Done |  |
| AGR-FROZEN-COLS-SITEHUB | Carried by open PR | #2905 open |
| AGR-HEADER-ALIGN | Done |  |
| AGR-LINK-BEFORE-SUBMIT | Carried by open PR | #2899 open |
| AGR-UPLINK-NOT-READY | Done |  |
| AGR-UPLOAD-POLICY-SETTING | Carried by open PR | #1486 #2911 open |
| AH-02 | Carried by open PR | #3183 open |
| AH-06 | Carried by open PR | #3076 open |
| AH-26 | Done |  |
| AH-32 | In progress |  |
| AH-45 | Carried by open PR | #3312 open |
| AH-52 | Carried by open PR | #3222 open |
| AH-55 | Carried by open PR | #3022 #3077 open |
| AH-66 | Carried by open PR | #3078 open |
| AH-68 | Carried by open PR | #3307 open |
| AH-69 | Done |  |
| AH-70 | Carried by open PR | #3051 #2887 #3178 open |
| AH-71 | Carried by open PR | #3041 #3042 #3044 #3045 #3046 #3062 #3063 #3065 #3066 #3068 #3091 #3099 #3101 #3103 #3104 #3106 #3107 #3111 #3122 #3165 #3177 #3188 #3294 open |
| AH-72 | Carried by open PR | #3061 #3044 #3073 #3118 #3126 #3133 #3171 #3186 open |
| AH71-G-B01 | Carried by open PR | #3091 #3099 #3101 #3106 #3107 #3111 #3122 open |
| AH71-G-B02 | Carried by open PR | #3099 #3101 #3106 #3107 #3111 #3122 #3091 open |
| AH71-G-B03 | Carried by open PR | #3188 open |
| AH71-G-B04 | Carried by open PR | #3062 #3063 #3065 open |
| AH71-G-B05 | Carried by open PR | #3026 #3039 #3104 open |
| AH71-G-B06 | Carried by open PR | #3026 #3039 #3104 open |
| AH71-G-B07 | Carried by open PR | #3104 open |
| AH71-G-B08 | Done |  |
| AH71-G-B09 | Carried by open PR | #2939 #3103 open |
| AH71-G-B10 | Carried by open PR | #2075 #3108 #3103 open |
| AH71-G-B11 | Carried by open PR | #3177 #3103 open |
| AH71-G-B12 | Carried by open PR | #3177 #3165 open |
| AH71-G-B13 | Carried by open PR | #3177 #3103 open |
| AH71-G-B14 | Carried by open PR | #3182 #3103 open |
| AH71-G-B15 | Carried by open PR | #3041 open |
| AH71-G-B16 | Carried by open PR | #3042 #3026 #3039 open |
| AH71-G-B17 | Carried by open PR | #3045 #3026 #3039 open |
| AH71-G-B18 | Carried by open PR | #3044 #3026 #3039 open |
| AH71-G-B19 | Carried by open PR | #3044 #3026 #3039 open |
| AH71-G-B20 | Carried by open PR | #3046 #3026 #3039 open |
| AH71-G-B21 | Carried by open PR | #3046 #3026 #3039 open |
| AH71-G-B22 | Done |  |
| AH71-G-B23 | Done |  |
| AH71-G-B24 | Done |  |
| AH71-G-B25 | Carried by open PR | #3066 #3068 open |
| AH71-G-B26 | Carried by open PR | #3068 #3066 open |
| AH71-G-C1 | Carrier merged; item not reassessed | #3043 merged |
| AH71-G-C10 | Carried by open PR | #3095 #3175 #3184 open |
| AH71-G-C11 | Carried by open PR | #3052 open |
| AH71-G-C12 | Carried by open PR | #3069 open |
| AH71-G-C13 | Carried by open PR | #3071 open |
| AH71-G-C2 | Carried by open PR | #3047 open |
| AH71-G-C3 | Carried by open PR | #3049 open |
| AH71-G-C4 | Carried by open PR | #3050 open |
| AH71-G-C5 | Carried by open PR | #3049 open |
| AH71-G-C6 | Carried by open PR | #3058 open |
| AH71-G-C7 | Carried by open PR | #3047 open |
| AH71-G-C8 | Done |  |
| AH71-G-C9 | Carried by open PR | #3048 open |
| AH72-I1 | Carried by open PR | #3061 #3070 open |
| AH72-I2 | Carried by open PR | #3044 open |
| AH72-I3 | Carried by open PR | #3073 #3072 open |
| AH72-I4 | Carried by open PR | #3118 open |
| AH72-I5 | Carried by open PR | #3126 open |
| AH72-I6 | Carried by open PR | #3133 #3171 open |
| AH72-I7 | Carried by open PR | #3186 open |
| AI-1 | Carried by open PR | #1784 #1785 #1786 #1787 #1788 #1795 #1796 #1797 #1798 #1799 open |
| AI-2 | Carried by open PR | #1788 #1795 #1799 #1811 open |
| AI-3 | Carried by open PR | #2000 #2001 #2002 open |
| AI-INT-A | Carried by open PR | #1770 #1784 #1799 #1807 #1811 #2000 #2001 #2784 open |
| AI-INT-B | In progress |  |
| AI-INT-C | In progress |  |
| AI-INT-D | In progress |  |
| AI-INT-E | In progress |  |
| AI-INT-F | In progress |  |
| AI-INT-G | In progress |  |
| AI-INT-H | In progress |  |
| ALERT-ROLE-1948 | Carried by open PR | #2641 open |
| ARIA-LABELS | Carried by open PR | #2617 #2637 #2641 #2649 #2655 #2664 #2672 #2674 #2678 #2683 #2702 #2703 open |
| ASK-1 | Carried by open PR | #1949 open |
| ASK-2 | Carried by open PR | #1981 open |
| ASK-3 | Carried by open PR | #1986 open |
| ASK-4 | Carried by open PR | #1797 open |
| ASK-5 | Carried by open PR | #3249 open |
| ASSIGN-NOTES-1923 | Duplicate (see canonical row) |  |
| ASSIGN-NOTES-1923-FULL-1 | Duplicate (see canonical row) |  |
| ASSIGN-NOTES-1923-FULL-2 | Duplicate (see canonical row) |  |
| ASSIGN-NOTES-1923-FULL-3 | Duplicate (see canonical row) |  |
| ASSIGN-NOTES-1935-0 | Duplicate (see canonical row) |  |
| ASSIGN-NOTES-1935-1 | Duplicate (see canonical row) |  |
| ASSIGN-NOTES-2036 | Duplicate (see canonical row) |  |
| AT-01 | Done |  |
| AT-02 | Done |  |
| AU-01 | Carried by open PR | #853 open |
| AU-02 | Carried by open PR | #853 open |
| AUD-AU-09-RETURN-CLAIMED-TASKS | Carried by open PR | #3105 open |
| AUD-AU-11-OVERLAP-SKIP | In progress |  |
| AUD-DB-04 | Done |  |
| AUD-DB-05 | Carried by open PR | #3080 open |
| AUD-DB-06 | Carried by open PR | #2882 open |
| AUD-DB-10 | Carried by open PR | #3083 open |
| AUD-DISMANTLE-EXCEL-TEMPLATE | Carried by open PR | #2887 open |
| AUD-DL-10-GUARD-TEST | Carried by open PR | #2895 open |
| AUD-LISTS-LIBRARY-TREE | Carried by open PR | #2888 #2923 open |
| AUD-MB-02-PHOTO-STAMP | Carried by open PR | #2892 open |
| AUD-MB-03-GEOFENCE-RESULT | Carried by open PR | #2929 open |
| AUD-MB-04-CAMERA-SIGNATURE | Carried by open PR | #2894 open |
| AUD-MENU-HIDE-PER-USER | Carried by open PR | #2891 open |
| AUD-RG-ASB-D8-PAC-LINK | Done |  |
| AUD-RG-CHG-APPROVAL-EFFECTS | Carried by open PR | #2909 open |
| AUD-RG-GEC-EXACTLY-ONE-ROW | Carried by open PR | #2836 open |
| AUD-RG-Optical Fiber-D52-FIBER-ALERT | Carried by open PR | #2904 open |
| AUD-RG-ISS-DQ24-ORDERING | Carried by open PR | #3087 open |
| AUD-RG-PRC-PR-TO-PO-WD | Carried by open PR | #2907 open |
| AUD-RG-QI-ITP-READY-BLOCKING | Carried by open PR | #3195 open |
| AUD-RG-RDY-CALCS | Carried by open PR | #3092 open |
| AUD-RG-RSK-CREATE-ISSUE | Done |  |
| AUD-RG-RSK-LEVEL-BANDS | Carried by open PR | #3252 open |
| AUD-RG-WH-SUMMARY-SHORTFALL | Carried by open PR | #2908 open |
| AUD-SITEMASTER-PENDING-CHIP | Carried by open PR | #2890 #2924 open |
| AUD-SPEC-STALE-WF-MX | Carried by open PR | #3079 open |
| AUD-TI-02-GRACE-14D | Carried by open PR | #3081 open |
| AUD-WF-03-DEFAULT-START-TE-MOS | Carried by open PR | #3082 open |
| AUD-WF-03-LOCK-REASON-TEXT | Done |  |
| AUD-WF-07-COMMENT-EDIT-15MIN | Carried by open PR | #3189 open |
| AUD-WH-MOVEMENT-SCREEN-STEP9 | Carried by open PR | #2886 open |
| AUD-WIDE-VIEW-VISUAL-REVIEW | Carried by open PR | #2893 #2890 open |
| AUD-WRITETHROUGH-WORKVIEW-2E | In progress |  |
| AUDIT-1050-1099 | Done |  |
| AUDIT-1100-1199 | Carried by open PR | #1000 #1756 #1997 open |
| AUDIT-1200-1299 | Carried by open PR | #1065 #1069 #1168 #1203 #1214 #1224 #1229 #1238 #1242 #1253 #1261 #1264 #1265 #1267 #1269 #1272 #1273 #1274 #1276 #1278 #1281 #1293 #1620 open |
| AUDIT-1300-1399 | Done |  |
| AUDIT-1400-1499 | Carried by open PR | #1418 #1423 #1426 #1427 #1437 #1443 #1452 #1455 #1481 #1482 #1486 #1489 #1494 #1495 #1496 #1500 #1503 #1512 #1695 open |
| AUDIT-1500-1599 | Carried by open PR | #1500 #1506 #1512 #1529 #1530 #1536 #1538 #1543 #1560 #1579 #1582 #1588 #1595 #1596 #1597 #1831 open |
| AUDIT-1600-1699 | Carried by open PR | #900 #999 #1100 #1199 #1299 #1600 #1604 #1605 #1606 #1617 #1619 #1624 #1627 #1644 #1675 #1800 open |
| AUDIT-1700-1799 | Done |  |
| AUDIT-1800-1899 | Done |  |
| AUDIT-1900-1999 | Done |  |
| AUDIT-2000-2099 | Carried by open PR | #2000 #2005 #2006 #2007 #2162 open |
| AUDIT-800-899 | Carried by open PR | #1348 #1577 #1767 #1840 open |
| AUDIT-900-999 | Done |  |
| AUDIT-FIX-383-799 | Done |  |
| AUDIT-LOG-RETENTION | Carried by open PR | #3583 open |
| AUTO-3070-DATECOPY-STARTERS | Carried by open PR | #2075 open |
| AUTO-3070-GAPS | Carried by open PR | #3070 #3175 open |
| AUTO-3070-PM-DRAFT-ACTION | In progress |  |
| AUTO-7-MISSING-REGISTERS | Carried by open PR | #3091 #3099 #3101 #3106 #3107 #3111 #3122 open |
| AUTO-ACT-ENFORCE-FLIP | In progress |  |
| AUTO-ACT-SMTP-VAPID-JOBS | Carried by open PR | #3675 open |
| AUTO-DUE-RECURRING | Carried by open PR | #1103 open |
| AUTO-FREEZE-MONTHEND | Carried by open PR | #1648 open |
| AUTO-G1 | Carried by open PR | #2939 open |
| AUTO-G1-CONSOLIDATED | Carried by open PR | #3633 open |
| AUTO-G10 | Carrier merged; item not reassessed | #3155 merged |
| AUTO-G11 | Carried by open PR | #3157 open |
| AUTO-G12 | Carried by open PR | #3160 open |
| AUTO-G13 | Dropped (recorded) |  |
| AUTO-G13-IMPORT-RECALC | Carried by open PR | #3329 open |
| AUTO-G14 | In progress |  |
| AUTO-G15 | Carried by open PR | #3160 open |
| AUTO-G2 | Carried by open PR | #2075 #2640 open |
| AUTO-G3 | Carried by open PR | #2075 #2640 open |
| AUTO-G4 | Carried by open PR | #3108 open |
| AUTO-G5 | Carried by open PR | #2694 open |
| AUTO-G6 | Carried by open PR | #1934 open |
| AUTO-G7 | Carried by open PR | #3151 #3174 open |
| AUTO-G8 | Carried by open PR | #3179 open |
| AUTO-G9 | Carried by open PR | #3158 open |
| AUTO-GAP2-STUDIOADD | Carried by open PR | #3173 open |
| AUTO-GEN-ON-APPROVAL | Carried by open PR | #3154 open |
| AUTO-MATRIX-HOLDERS-8REG | Carried by open PR | #3167 open |
| AUTO-ONPICKED-3019 | Carried by open PR | #3172 #3019 open |
| AUTO-SLA-HOURLY | Carrier merged; item not reassessed | #3150 merged |
| AUTO-TASK-SOURCES-SEEDS-4REG | Carried by open PR | #3160 open |
| AUTO-TRIG-BACKBONE | Carried by open PR | #1272 #2172 #1249 open |
| BACKUP-RB3113-V1 | Carried by open PR |  |
| BACKUP-U09 | Carried by open PR |  |
| BR-PHOTO-SETTINGS-DOORS | Duplicate (see canonical row) |  |
| BR-settings-ui-confirmations | Carried by open PR | #2733 open |
| BRN-01 | Done |  |
| BRN-02 | Done |  |
| BRN-03 | In progress |  |
| BRN-04 | Done |  |
| BRN-05 | Done |  |
| BRN-06 | In progress |  |
| BRN-07 | Done |  |
| BRN-08 | Carried by open PR | #2643 open |
| BRN-08-PR | Carried by open PR | #2643 open |
| BRN-09 | Done |  |
| BRN-10 | Done |  |
| BRN-11 | Done |  |
| BRN-12 | Done |  |
| BRN-13 | Carried by open PR | #2136 open |
| BRN-14 | Carried by open PR | #2644 #3212 open |
| BRN-14-PR | Carried by open PR | #2644 #3212 open |
| BRN-15 | Carried by open PR | #2134 #2645 open |
| BRN-15A-PR | Carried by open PR | #2645 open |
| BRN-15B-PR | Carried by open PR | #2645 open |
| BRN-16 | In progress |  |
| BRN-17 | In progress |  |
| BRN-18 | Carried by open PR | #2647 #3204 open |
| BRN-18-PR | Carried by open PR | #2647 #3204 open |
| BRN-19 | In progress |  |
| BRN-20 | Done |  |
| BRN-21 | Carried by open PR | #2125 open |
| BRN-22 | Carried by open PR | #2140 open |
| BRN-23 | Carried by open PR | #874 open |
| BRN-24 | Carried by open PR | #1329 open |
| BRN-25 | Carried by open PR | #1330 open |
| BRN-26 | Carried by open PR | #1341 open |
| BRN-27 | Carried by open PR | #1342 open |
| BRN-28 | Carried by open PR | #2148 open |
| BUILD-B1 | Carried by open PR | #1480 open |
| BUILD-B10 | Carried by open PR | #3344 #3074 #3221 #2312 #2296 open |
| BUILD-B11 | Carried by open PR | #3712 open |
| BUILD-B12 | Carried by open PR | #3739 open |
| BUILD-B13 | Carried by open PR | #3716 open |
| BUILD-B14 | Carried by open PR | #3737 #3719 open |
| BUILD-B15 | In progress |  |
| BUILD-B16 | Done |  |
| BUILD-B17 | Carried by open PR | #3706 open |
| BUILD-B2 | Carried by open PR | #3707 open |
| BUILD-B3 | In progress |  |
| BUILD-B4 | Done |  |
| BUILD-B5 | Done |  |
| BUILD-B6 | In progress |  |
| BUILD-B7 | In progress |  |
| BUILD-B8 | Carried by open PR | #548 open |
| BUILD-B9 | Carried by open PR | #2897 open |
| C-01 | Carried by open PR | #830 #3200 open |
| C-02 | Carried by open PR | #1461 open |
| C-03 | Carried by open PR | #873 open |
| C-04 | Carried by open PR | #1494 #1495 #1496 #1773 open |
| C-05 | Carried by open PR | #2298 #2805 open |
| C3-01 | Carried by open PR | #2992 open |
| C3-02 | Carried by open PR | #2982 open |
| C3-03 | Carried by open PR | #2987 open |
| C3-04 | Carried by open PR | #2970 open |
| C3-05 | Carried by open PR | #2968 open |
| C3-06 | Carried by open PR | #3004 open |
| C3-07 | Done |  |
| C3-16 | Carried by open PR | #2962 open |
| C3-19 | Done |  |
| CARRIED-BY-PART2 | In progress |  |
| CC-07 | Carried by open PR | #1994 #3346 #1840 #1871 #1821 #1707 open |
| CC07-M166 | Carried by open PR | #1821 open |
| CHG-01 | Done |  |
| CHG-02 | Done |  |
| CHG-03 | Closed - carried, awaiting merge |  |
| CHG-04 | In progress |  |
| CHG-05 | Done |  |
| CHG-06 | Done |  |
| CHG-07 | Done |  |
| CHG-08 | Done |  |
| CHG-09 | Done |  |
| CHG-10 | In progress |  |
| CHG-11 | Done |  |
| CHG-12 | Carried by open PR | #3497 open |
| CHG-13 | Closed - carried, awaiting merge |  |
| CHG-14 | Done |  |
| CHG-15 | Done |  |
| CHG-16 | Done |  |
| CHG-17 | Done |  |
| CHG-18 | Done |  |
| CHG-19 | Done |  |
| CHG-20 | Carried by open PR | #3491 open |
| CHG-21 | Closed - carried, awaiting merge |  |
| CHG-22 | Carried by open PR | #3497 open |
| CI-FLAKE-UIF | In progress |  |
| CI-PURGE-1 | Closed - carried, awaiting merge |  |
| CI-REPAIR | In progress |  |
| CI-REQCHECK-RLS | In progress |  |
| CI-THR-1 | In progress |  |
| CI-THR-2 | Carried by open PR | #3666 open |
| CI-THR-3 | Carried by open PR | #3666 open |
| CI-THR-4 | Carried by open PR | #3666 open |
| CI-THR-5 | Carried by open PR | #3666 open |
| CI-THR-6 | Carried by open PR | #3666 open |
| CI-THR-7 | Carried by open PR | #3666 open |
| CI-THR-8 | Carried by open PR | #3666 open |
| CLAUDE-1874 | In progress |  |
| CLAUDE-2689-NOTE | In progress |  |
| CLAUDE-3109 | In progress |  |
| CLAUDE-3425-INCIDENT | In progress |  |
| CLAUDE-3463 | In progress |  |
| CLAUDE-3471-NOTE | In progress |  |
| CLAUDE-3474 | In progress |  |
| CLAUDE-3474-PURGE-NOTE | Carried by open PR |  |
| CLAUDE-3501-NOTE | In progress |  |
| CLAUDE-3580 | In progress |  |
| CLAUDE-B2-2508-1 | In progress |  |
| CLAUDE-B2-2508-2 | In progress |  |
| CLAUDE-B2-2508-3363 | Duplicate (see canonical row) |  |
| CLAUDE-B2-2860-1 | In progress |  |
| CLAUDE-B2-2860-2 | In progress |  |
| CLAUDE-B2-2860-3 | In progress |  |
| CLAUDE-B2-3363-1 | Done |  |
| CLAUDE-B2-3363-2 | Done |  |
| CLAUDE-B2-3363-3 | Done |  |
| CLAUDE-B2-3437-NOTE | In progress |  |
| CLAUDE-B3-3404-NOTES | In progress |  |
| CLAUDE-B3-3422 | In progress |  |
| CLAUDE-B3-3488 | Carried by open PR |  |
| CLAUDE-B3-3592 | In progress |  |
| CLAUDE-B3-3593 | In progress |  |
| CLAUDE-B3-3594-NOTE | Carried by open PR |  |
| CLAUDE-B3-3595-NOTE | In progress |  |
| CLAUDE-B3-3596 | Done |  |
| CLAUDE-B4-2488 | In progress |  |
| CLAUDE-B4-3067 | In progress |  |
| CLAUDE-B4-3102 | In progress |  |
| CLAUDE-B4-3539-853 | In progress |  |
| CLAUDE-GAP-3102-B | In progress |  |
| CLAUDE-GAP-3592-GRANTS | In progress |  |
| CLAUDE-GAP-3593-ROWLOCK | In progress |  |
| CLAUDE-GAP-3594-CAP | In progress |  |
| CLAUDE-GAP-3596-REGION | In progress |  |
| CLOSURE-G1-IDEM-DOORS-4 | In progress |  |
| CLOSURE-G2-LOW-14-DECISION | Carried by open PR | #3701 open |
| CLOSURE-G3-MED-FUNCTION-RECONCILE | Closed - carried, awaiting merge |  |
| CLOSURE-G4-CALLS-GATED-88-ORDER | In progress |  |
| CLOSURE-G5-CLASS-C-CARRIER-HEADS | Closed - carried, awaiting merge |  |
| CLOSURE-G6-MIGRATIONS-FROM-SCRATCH | In progress |  |
| CLOSURE-G7-APP-GRANTS-DUP-LINES | In progress |  |
| CLOSURE-G8-3693-CALLERS-9120-9420 | Closed - carried, awaiting merge |  |
| CODE-C3-01 | Carried by open PR | #2992 open |
| CODE-C3-02 | Carried by open PR | #2982 open |
| CODE-C3-03 | In progress |  |
| CODE-C3-04 | Carried by open PR | #2970 open |
| CODE-C3-05 | Carried by open PR | #2968 open |
| CODE-C3-06 | Carried by open PR | #3004 open |
| CODE-C3-07 | Done |  |
| CODE-C3-19 | In progress |  |
| COLLISION-SCAN-2387 | In progress |  |
| COMMITTEE-POLICY-MAPPING-REPORT | Carried by open PR | #3321 open |
| COMPONENTS-STATES | Carried by open PR | #2638 open |
| CON-1 | Done |  |
| CONTRAST | Carried by open PR | #2413 open |
| CP-01 | Carried by open PR | #2961 open |
| CP-02 | Carried by open PR | #2971 open |
| CP-03 | Carried by open PR | #3001 open |
| CP-04 | Carried by open PR | #2993 open |
| CP-05 | Carried by open PR | #3003 open |
| DASH-OPS-THRESHOLDS | Carried by open PR | #2482 open |
| DATA-RESET-DELETE-UNKEPT-TBL-VALIDATE | Carried by open PR | #3697 open |
| DAY1-1 | Carried by open PR | #2123 #2122 open |
| DAY1-10 | In progress |  |
| DAY1-11 | Carried by open PR | #2174 open |
| DAY1-12 | Done |  |
| DAY1-13 | Carried by open PR | #2132 open |
| DAY1-14 | Carried by open PR | #2118 open |
| DAY1-15 | Carried by open PR | #2155 open |
| DAY1-16 | In progress |  |
| DAY1-16b | Carried by open PR | #3608 open |
| DAY1-17 | Done |  |
| DAY1-18 | In progress |  |
| DAY1-19 | In progress |  |
| DAY1-2 | Carried by open PR | #2117 open |
| DAY1-20 | Done |  |
| DAY1-21 | Carried by open PR | #2367 open |
| DAY1-22 | Carried by open PR | #2175 open |
| DAY1-23 | In progress |  |
| DAY1-24 | Carried by open PR | #2112 open |
| DAY1-25 | Done |  |
| DAY1-26 | Carried by open PR | #2978 open |
| DAY1-27 | Carried by open PR | #1861 open |
| DAY1-28 | In progress |  |
| DAY1-29 | Done |  |
| DAY1-3 | Carried by open PR | #2121 open |
| DAY1-30 | Carried by open PR | #2809 open |
| DAY1-31 | In progress |  |
| DAY1-32 | Carried by open PR | #2809 open |
| DAY1-33 | Carried by open PR | #1348 open |
| DAY1-34 | In progress |  |
| DAY1-35 | Done |  |
| DAY1-36 | In progress |  |
| DAY1-37 | In progress |  |
| DAY1-38 | Carried by open PR | #2150 open |
| DAY1-39 | Carried by open PR | #2149 open |
| DAY1-4 | Carried by open PR | #2107 open |
| DAY1-40 | In progress |  |
| DAY1-41 | Done |  |
| DAY1-42 | In progress |  |
| DAY1-43 | Done |  |
| DAY1-44 | Carried by open PR | #2143 open |
| DAY1-45 | In progress |  |
| DAY1-46 | In progress |  |
| DAY1-47 | Carried by open PR | #2144 open |
| DAY1-48 | Carried by open PR | #1628 #1629 #1635 open |
| DAY1-49 | Carried by open PR | #905 #1621 #2146 open |
| DAY1-5 | Done |  |
| DAY1-50 | Done |  |
| DAY1-50-P2 | Carried by open PR | #3268 open |
| DAY1-50-P3 | Carried by open PR | #3269 open |
| DAY1-6 | Carried by open PR | #2314 open |
| DAY1-7 | Carried by open PR | #2147 open |
| DAY1-8 | In progress |  |
| DAY1-9 | Carried by open PR | #2176 open |
| DB-1 | Carried by open PR | #1037 #1038 open |
| DB-2 | Done |  |
| DB-3 | Carried by open PR | #876 #1042 #1767 #1820 open |
| DB-4 | Carried by open PR | #1037 open |
| DB-5 | Carried by open PR | #1041 open |
| DB-6 | Done |  |
| DB-AG | Carried by open PR | #1048 #1049 #1050 open |
| DB-F | Carried by open PR | #1137 #1147 #1154 #1168 open |
| DB-F2 | Carried by open PR | #1052 open |
| DB-H | Carried by open PR | #1043 open |
| DB-IDX | Carried by open PR | #1049 open |
| DB-K | Carried by open PR | #1996 open |
| DB-M | In progress |  |
| DB-M2 | Done |  |
| DB-N | Carried by open PR | #1124 open |
| DB-O | Carried by open PR | #1046 open |
| DB-P1 | Done |  |
| DB-P10 | Done |  |
| DB-P10b | Carried by open PR | #1717 #1727 open |
| DB-P11 | Carried by open PR | #1045 open |
| DB-P12 | Done |  |
| DB-P13 | Done |  |
| DB-P14 | Done |  |
| DB-P15 | Done |  |
| DB-P16 | Done |  |
| DB-P2 | Carried by open PR | #1201 #1608 open |
| DB-P3 | Carried by open PR | #1206 #1608 #1611 open |
| DB-P4 | Carried by open PR | #1210 #1608 #1611 #1616 #1618 open |
| DB-P5 | Carried by open PR | #1044 open |
| DB-P6 | Carried by open PR | #1216 #1608 #1611 #1616 #1618 #1625 open |
| DB-P7 | Carried by open PR | #1044 open |
| DB-P8 | Carried by open PR | #1047 #1909 open |
| DB-P9 | Done |  |
| DB-R | Done |  |
| DB-SECURITY-CASES | In progress |  |
| DB-T | Done |  |
| DB-X | Done |  |
| DB-Y | In progress |  |
| DE-BATCH-2 | Carried by open PR | #1342 #1343 #1345 #1346 open |
| DECISION-2668-VS-3359 | Done |  |
| DEFECT-2758-DIRTY-GUARD | Carrier merged; item not reassessed | #3373 merged |
| DEFECT-3253-INBOX-COMPILE | In progress |  |
| DEFECT-9402-EXPIRE-GATE | Done |  |
| DEFECT-LOADING-POLISH-MARKERS | In progress |  |
| DEFECT-OPENAPI-PHOTO-GEOFENCE-KEY | Carried by open PR | #3644 open |
| DEFECT-U02-BASE-MARKERS | Carried by open PR |  |
| DEMAND-TRUNC-FLAG | Carried by open PR | #2403 open |
| DEP-1 | Duplicate (see canonical row) |  |
| DI-1 | Done |  |
| DI-10 | Carried by open PR | #876 #1767 open |
| DI-11 | Carried by open PR | #964 #982 open |
| DI-12 | Done |  |
| DI-13 | Done |  |
| DI-14 | Carried by open PR | #921 #1146 #1897 open |
| DI-15 | Carried by open PR | #2159 open |
| DI-2 | Done |  |
| DI-3 | Done |  |
| DI-4 | Duplicate (see canonical row) |  |
| DI-5 | Carried by open PR | #898 #1686 #1876 open |
| DI-6 | Done |  |
| DI-7 | Carried by open PR | #1692 #1702 open |
| DI-8 | Carried by open PR | #1682 open |
| DI-9 | Carried by open PR | #2090 open |
| DIRTY-REBASE | Carried by open PR | #1001 open |
| DISMANTLE-API-STREAM | Carried by open PR | #2751 #2757 open |
| DOC-LIB-FINAL-DELETE | Carried by open PR | #3366 open |
| DOC-LIB-LEVEL-POINT | Carried by open PR | #3366 open |
| DOC-MERGEGATE-FRAG | Done |  |
| DOCFAM-T | Carried by open PR | #2157 open |
| DOCFAM-T-SCOPE | Carried by open PR | #2827 open |
| DOCS-FOLLOWUP-3-FILES | Done |  |
| DONE-A1-19 | Done |  |
| DONE-DEP-1 | Done |  |
| DONE-DI-4 | Done |  |
| DONE-GRYPE-12-13 | Closed - carried, awaiting merge |  |
| DONE-HOLD-BACKUP-NIGHTLY | Done |  |
| DONE-LNK-4-CRIT | Done |  |
| DONE-LOSS-1164 | Done |  |
| DONE-LOSS-1407 | Done |  |
| DONE-LOSS-1473 | Done |  |
| DONE-LOSS-1935 | Done |  |
| DONE-LOSS-2092 | Done |  |
| DONE-LOSS-215 | Done |  |
| DONE-LOSS-2366 | Done |  |
| DONE-LOSS-2573 | Done |  |
| DONE-LOSS-2591 | Done |  |
| DONE-LOSS-2838 | Done |  |
| DONE-LOSS-2839 | Done |  |
| DONE-LOSS-2840 | Done |  |
| DONE-LOSS-2843 | Done |  |
| DONE-LOSS-2990 | In progress |  |
| DONE-LOSS-484 | Done |  |
| DONE-LOSS-860 | In progress |  |
| DONE-N-045 | Done |  |
| DONE-N-045G | Done |  |
| DONE-N-094 | Done |  |
| DONE-P-1326 | Done |  |
| DONE-P-1344 | Done |  |
| DONE-P-1401 | Done |  |
| DONE-P-1465 | Done |  |
| DONE-P-1666 | Done |  |
| DONE-P-1863 | Done |  |
| DONE-P-1865 | Done |  |
| DONE-P-1866 | Done |  |
| DONE-P-2092 | Done |  |
| DONE-P-816 | Done |  |
| DONE-P-819 | Done |  |
| DONE-P-884 | Done |  |
| DONE-POINTER | Duplicate (see canonical row) |  |
| DONE-PR-1262 | Done |  |
| DONE-PR-1542 | Done |  |
| DONE-PR-2179 | Done |  |
| DONE-PR-2359 | Done |  |
| DONE-PR-2366 | Done |  |
| DONE-PR-2421 | Done |  |
| DONE-PR-2573 | Done |  |
| DONE-PR-2591 | Done |  |
| DONE-PR-2593 | Done |  |
| DONE-PR-2597 | Done |  |
| DONE-PR-2689 | Done |  |
| DONE-PR-2760 | Done |  |
| DONE-PR-2846 | Done |  |
| DONE-PR-2889 | Done |  |
| DONE-PR-2896 | Done |  |
| DONE-PR-2918 | Done |  |
| DONE-PR-2919 | Done |  |
| DONE-PR-2920 | Done |  |
| DONE-PR-2921 | In progress |  |
| DONE-PR-2934 | Done |  |
| DONE-PR-2935 | Done |  |
| DONE-PR-2941 | Done |  |
| DONE-PR-2942 | Closed - carried, awaiting merge |  |
| DONE-PR-2943 | Closed - carried, awaiting merge |  |
| DONE-PR-2951 | In progress |  |
| DONE-PR-2972 | Done |  |
| DONE-PR-3489 | Done |  |
| DONE-PR-3547 | Done |  |
| DONE-PR-3548 | Done |  |
| DONE-PR-529 | Done |  |
| DONE-PR-584 | Done |  |
| DONE-PR-611 | Done |  |
| DONE-PR-693 | In progress |  |
| DONE-PR-940 | Done |  |
| DONE-PRROW-2754 | Done |  |
| DONE-PRROW-2760 | Done |  |
| DONE-SUP-65 | Done |  |
| DONE-m001 | Done |  |
| DRIVE-1 | Closed - carried, awaiting merge |  |
| DROP-F1-952 | Carried by open PR | #2770 #2159 open |
| DROP-F2-1112 | Carried by open PR | #1840 open |
| DROP-F3-1772-1263 | Carried by open PR | #2771 open |
| DROP-F5-LEFTOVERS | Carried by open PR | #2773 #2774 #2775 #2781 #2797 open |
| DROP-ONPURPOSE-484 | Dropped (recorded) |  |
| DROP-ONPURPOSE-541 | Dropped (recorded) |  |
| DROP-ONPURPOSE-543 | Dropped (recorded) |  |
| DROP-ONPURPOSE-6 | Duplicate (see canonical row) |  |
| DROP-RESTORE-251 | Carried by open PR | #2762 #2767 #2770 open |
| DROP-RESTORE-591 | Carried by open PR | #2767 open |
| DROP-RESTORE-599 | Carried by open PR | #1701 open |
| DS-1 | Carried by open PR | #990 open |
| DS-10 | Carried by open PR | #992 #1563 open |
| DS-11 | Carried by open PR | #924 #1000 open |
| DS-12 | Carried by open PR | #924 #1858 #1859 #1016 #1850 #1853 open |
| DS-2 | Carried by open PR | #991 open |
| DS-3 | Carried by open PR | #999 #1177 open |
| DS-4 | Carried by open PR | #1204 #1243 #911 open |
| DS-5 | Carried by open PR | #1004 open |
| DS-6 | Carried by open PR | #1002 open |
| DS-7 | Carried by open PR | #895 #1212 #1828 open |
| DS-8 | Done |  |
| DS-9 | Carried by open PR | #1139 open |
| DS4-BATCH-20-29 | Carried by open PR | #2266 #2270 #2271 #2272 #2273 #2274 #2275 #2276 #2282 #2283 #2284 #2285 #2286 #2288 #2292 #2313 #2315 #2317 #2318 #2319 #2321 #2322 #2327 #2329 open |
| DUP-Grid Power-PRNO | In progress |  |
| E4-FU | Carried by open PR | #1993 open |
| EMPTY-STATES | Carried by open PR | #2848 #2710 #1016 open |
| ENG-1 | Carried by open PR | #1627 #1661 open |
| ENG-10 | Carried by open PR | #1552 open |
| ENG-11 | Carried by open PR | #1532 #1533 open |
| ENG-12 | Carried by open PR | #1168 #1595 open |
| ENG-13 | Carried by open PR | #1549 open |
| ENG-14 | Carried by open PR | #1552 open |
| ENG-15 | Carried by open PR | #1536 open |
| ENG-16 | Carried by open PR | #1550 open |
| ENG-17 | Carried by open PR | #1538 open |
| ENG-18 | Carried by open PR | #1540 open |
| ENG-19 | Carried by open PR | #1944 open |
| ENG-2 | Carried by open PR | #1531 open |
| ENG-20 | Carried by open PR | #1932 #1934 open |
| ENG-20-TRANSMITTAL-CORE | Carried by open PR | #1921 #1934 open |
| ENG-21 | Carried by open PR | #1939 open |
| ENG-22 | Carried by open PR | #1940 open |
| ENG-23 | Carried by open PR | #1948 open |
| ENG-24 | Done |  |
| ENG-25 | Carried by open PR | #1947 open |
| ENG-26 | Carried by open PR | #1942 open |
| ENG-27 | Carried by open PR | #1941 open |
| ENG-28 | Carried by open PR | #1983 open |
| ENG-3 | Carried by open PR | #1554 open |
| ENG-4 | Carried by open PR | #1553 open |
| ENG-5 | Carried by open PR | #1530 #1564 open |
| ENG-6 | Carried by open PR | #1529 open |
| ENG-7 | Carried by open PR | #1604 open |
| ENG-8 | Done |  |
| ENG-9 | Carried by open PR | #1545 open |
| ENG-PROPOSALS | Carried by open PR | #3007 open |
| ERP-00-OVERVIEW | In progress |  |
| ERP-01 | In progress |  |
| ERP-01-SCREENS | In progress |  |
| ERP-02 | In progress |  |
| ERP-02-PERMISSIONS | In progress |  |
| ERP-03 | In progress |  |
| ERP-03-DATA | In progress |  |
| ERP-03-DATAMODEL | In progress |  |
| ERP-04 | In progress |  |
| ERP-04-AUTOMATION | In progress |  |
| ERP-05 | In progress |  |
| ERP-05-RULES | In progress |  |
| ERP-06 | In progress |  |
| ERP-06-TESTPLAN | In progress |  |
| ERP-06-TESTS | In progress |  |
| ERP-07 | In progress |  |
| ERP-07-PLAN-2PR | In progress |  |
| ERP-07-PRPLAN | In progress |  |
| ERP-08 | In progress |  |
| ERP-08-ISOLATION | In progress |  |
| ERP-09 | In progress |  |
| ERP-09-OUT-OF-SCOPE | In progress |  |
| ERP-09-OUTOFSCOPE | In progress |  |
| ERP-10 | In progress |  |
| ERP-10-MENU | In progress |  |
| ERP-11 | In progress |  |
| ERP-11-CATALOGUE | In progress |  |
| ERP-12 | In progress |  |
| ERP-13 | In progress |  |
| ERP-14 | In progress |  |
| ERP-15 | In progress |  |
| ERP-16 | In progress |  |
| ERP-17 | In progress |  |
| ERP-18 | In progress |  |
| ERP-19 | In progress |  |
| ERP-20 | In progress |  |
| ERP-21 | In progress |  |
| ERP-22 | In progress |  |
| ERP-23 | In progress |  |
| ERP-24 | In progress |  |
| ERP-25 | In progress |  |
| ERP-26 | In progress |  |
| ERP-27 | In progress |  |
| ERP-28 | In progress |  |
| ERP-29 | In progress |  |
| ERP-30 | In progress |  |
| ERP-31 | In progress |  |
| ERP-32 | In progress |  |
| ERP-33 | In progress |  |
| ERP-34 | In progress |  |
| ERP-35 | In progress |  |
| ERP-36 | In progress |  |
| ERP-37 | In progress |  |
| ERP-38 | In progress |  |
| ERP-39 | In progress |  |
| ERP-40 | In progress |  |
| ERP-41 | In progress |  |
| ERP-42 | In progress |  |
| ERP-FM-1 | In progress |  |
| ERP-FM-10 | In progress |  |
| ERP-FM-11 | In progress |  |
| ERP-FM-12 | In progress |  |
| ERP-FM-13 | In progress |  |
| ERP-FM-14 | In progress |  |
| ERP-FM-15 | In progress |  |
| ERP-FM-16 | In progress |  |
| ERP-FM-17 | In progress |  |
| ERP-FM-18 | In progress |  |
| ERP-FM-19 | In progress |  |
| ERP-FM-2 | In progress |  |
| ERP-FM-20 | In progress |  |
| ERP-FM-21 | In progress |  |
| ERP-FM-22 | In progress |  |
| ERP-FM-23 | In progress |  |
| ERP-FM-24 | In progress |  |
| ERP-FM-25 | In progress |  |
| ERP-FM-26 | In progress |  |
| ERP-FM-27 | In progress |  |
| ERP-FM-28 | In progress |  |
| ERP-FM-29 | In progress |  |
| ERP-FM-3 | In progress |  |
| ERP-FM-30 | In progress |  |
| ERP-FM-31 | In progress |  |
| ERP-FM-32 | In progress |  |
| ERP-FM-33 | In progress |  |
| ERP-FM-34 | In progress |  |
| ERP-FM-35 | In progress |  |
| ERP-FM-36 | In progress |  |
| ERP-FM-37 | In progress |  |
| ERP-FM-38 | In progress |  |
| ERP-FM-39 | In progress |  |
| ERP-FM-4 | In progress |  |
| ERP-FM-40 | In progress |  |
| ERP-FM-41 | In progress |  |
| ERP-FM-42 | In progress |  |
| ERP-FM-5 | In progress |  |
| ERP-FM-6 | In progress |  |
| ERP-FM-7 | In progress |  |
| ERP-FM-8 | In progress |  |
| ERP-FM-9 | In progress |  |
| ERP-FM-G1 | In progress |  |
| ERP-FM-G10 | In progress |  |
| ERP-FM-G2 | In progress |  |
| ERP-FM-G3 | In progress |  |
| ERP-FM-G4 | In progress |  |
| ERP-FM-G5 | In progress |  |
| ERP-FM-G6 | In progress |  |
| ERP-FM-G7 | In progress |  |
| ERP-FM-G8 | In progress |  |
| ERP-FM-G9 | In progress |  |
| ERP-FM-H1 | In progress |  |
| ERP-FM-H2 | In progress |  |
| ERP-FM-H3 | In progress |  |
| ERP-FM-H4 | In progress |  |
| ERP-FM-H5 | In progress |  |
| ERP-FM-H6 | In progress |  |
| ERP-FM-H7 | In progress |  |
| ERP-FM-H8 | In progress |  |
| ERP-FM-H9 | In progress |  |
| ERP-G1 | In progress |  |
| ERP-G10 | In progress |  |
| ERP-G2 | In progress |  |
| ERP-G3 | In progress |  |
| ERP-G4 | In progress |  |
| ERP-G5 | In progress |  |
| ERP-G6 | In progress |  |
| ERP-G7 | In progress |  |
| ERP-G8 | In progress |  |
| ERP-G9 | In progress |  |
| ERP-H1 | In progress |  |
| ERP-H2 | In progress |  |
| ERP-H3 | In progress |  |
| ERP-H4 | In progress |  |
| ERP-H5 | In progress |  |
| ERP-H6 | In progress |  |
| ERP-H7 | In progress |  |
| ERP-H8 | In progress |  |
| ERP-H9 | In progress |  |
| ERP-SET-Destination-001 | In progress |  |
| ERP-SET-Destination-002 | In progress |  |
| ERP-SET-Destination-003 | In progress |  |
| ERP-SET-Destination-004 | In progress |  |
| ERP-SET-Destination-005 | In progress |  |
| ERP-SET-Destination-006 | In progress |  |
| ERP-SET-Destination-007 | In progress |  |
| ERP-SET-Field-001 | In progress |  |
| ERP-SET-Field-002 | In progress |  |
| ERP-SET-Field-003 | In progress |  |
| ERP-SET-Global-001 | In progress |  |
| ERP-SET-Global-002 | In progress |  |
| ERP-SET-Global-003 | In progress |  |
| ERP-SET-Global-004 | In progress |  |
| ERP-SET-Global-005 | In progress |  |
| ERP-SET-Global-006 | In progress |  |
| ERP-SET-Global-007 | In progress |  |
| ERP-SET-Global-008 | In progress |  |
| ERP-SET-Global-009 | In progress |  |
| ERP-SET-Global-010 | In progress |  |
| ERP-SET-Global-011 | In progress |  |
| ERP-SET-Global-012 | In progress |  |
| ERP-SET-Global-013 | In progress |  |
| ERP-SET-Global-014 | In progress |  |
| ERP-SET-Global-015 | In progress |  |
| ERP-SET-Global-016 | In progress |  |
| ERP-SET-Global-017 | In progress |  |
| ERP-SET-Global-018 | In progress |  |
| ERP-SET-Global-019 | In progress |  |
| ERP-SET-Global-020 | In progress |  |
| ERP-SET-Global-021 | In progress |  |
| ERP-SET-Global-022 | In progress |  |
| ERP-SET-Global-023 | In progress |  |
| ERP-SET-Global-024 | In progress |  |
| ERP-SET-Global-025 | In progress |  |
| ERP-SET-Global-026 | In progress |  |
| ERP-SET-Global-027 | In progress |  |
| ERP-SET-Identity-001 | In progress |  |
| ERP-SET-Identity-002 | In progress |  |
| ERP-SET-Identity-003 | In progress |  |
| ERP-SET-Links-001 | In progress |  |
| ERP-SET-Links-002 | In progress |  |
| ERP-SET-Links-003 | In progress |  |
| ERP-SET-Links-004 | In progress |  |
| ERP-SET-Links-005 | In progress |  |
| ERP-SET-Links-006 | In progress |  |
| ERP-SET-Links-007 | In progress |  |
| ERP-SET-Odata-001 | In progress |  |
| ERP-SET-Perlink-001 | In progress |  |
| ERP-SET-Perlink-002 | In progress |  |
| ERP-SET-Perlink-003 | In progress |  |
| ERP-SET-Perlink-004 | In progress |  |
| ERP-SET-Perlink-005 | In progress |  |
| ERP-SET-Perlink-006 | In progress |  |
| ERP-SET-Perlink-007 | In progress |  |
| ERP-SET-Perlink-008 | In progress |  |
| ERP-SET-Perlink-009 | In progress |  |
| ERP-SET-Perlink-010 | In progress |  |
| ERP-SET-Perlink-011 | In progress |  |
| ERP-SET-Perlink-012 | In progress |  |
| ERP-SET-Perlink-013 | In progress |  |
| ERP-SET-Perlink-014 | In progress |  |
| ERP-SET-Perlink-015 | In progress |  |
| ERP-SET-Perlink-016 | In progress |  |
| ERP-SET-Perlink-017 | In progress |  |
| ERP-SET-Perlink-018 | In progress |  |
| ERP-SET-Perlink-019 | In progress |  |
| ERP-SET-Perlink-020 | In progress |  |
| ERP-SET-Perlink-021 | In progress |  |
| ERP-SET-Perlink-022 | In progress |  |
| ERP-SET-Perlink-023 | In progress |  |
| ERP-SET-Perlink-024 | In progress |  |
| ERP-SET-Perlink-025 | In progress |  |
| ERP-SET-Perlink-026 | In progress |  |
| ERP-SET-Perlink-027 | In progress |  |
| ERP-SET-Perlink-028 | In progress |  |
| ERP-SET-Perregis-001 | In progress |  |
| ERP-SET-Perregis-002 | In progress |  |
| ERP-SET-Perregis-003 | In progress |  |
| ERP-SET-Perregis-004 | In progress |  |
| ERP-SET-Perregis-005 | In progress |  |
| ERP-SET-Perregis-006 | In progress |  |
| ERP-SET-Perregis-007 | In progress |  |
| ERP-SET-Perregis-008 | In progress |  |
| ERP-SET-Perregis-009 | In progress |  |
| ERP-SET-Perregis-010 | In progress |  |
| ERP-SET-Perregis-011 | In progress |  |
| ERP-SET-Perregis-012 | In progress |  |
| ERP-SET-Perregis-013 | In progress |  |
| ERP-SET-Perregis-014 | In progress |  |
| ERP-SET-Perregis-015 | In progress |  |
| ERP-SET-Persourc-001 | In progress |  |
| ERP-SET-Persourc-002 | In progress |  |
| ERP-SET-Persourc-003 | In progress |  |
| ERP-SET-Persourc-004 | In progress |  |
| ERP-SET-Persourc-005 | In progress |  |
| ERP-SET-Persourc-006 | In progress |  |
| ERP-SET-Persourc-007 | In progress |  |
| ERP-SET-Persourc-008 | In progress |  |
| ERP-SET-Persourc-009 | In progress |  |
| ERP-SET-Persourc-010 | In progress |  |
| ERP-SET-Persourc-011 | In progress |  |
| ERP-SET-Persourc-012 | In progress |  |
| ERP-SET-Persourc-013 | In progress |  |
| ERP-SET-Persourc-014 | In progress |  |
| ERP-SET-Persourc-015 | In progress |  |
| ERP-SET-Persourc-016 | In progress |  |
| ERP-SET-Persourc-017 | In progress |  |
| ERP-SET-Persourc-018 | In progress |  |
| ERP-SET-Register-001 | In progress |  |
| ERP-SET-Register-002 | In progress |  |
| ERP-SET-Register-003 | In progress |  |
| ERP-SET-Register-004 | In progress |  |
| ERP-SET-Source-001 | In progress |  |
| ERP-SET-Source-002 | In progress |  |
| ERP-SET-Source-003 | In progress |  |
| ERP-SET-Source-004 | In progress |  |
| ERP-SET-Source-005 | In progress |  |
| ERP-SET-Source-006 | In progress |  |
| ERP-SET-Source-007 | In progress |  |
| ERP-SET-Source-008 | In progress |  |
| ERP-TPL-PACKS | In progress |  |
| EXC-1938-VS-2488 | In progress |  |
| EXC-2488-DEFINER-DOORS | In progress |  |
| EXC-3169-RECIPES-RUNNER | In progress |  |
| EXC-3261-ODATA-WIRING | In progress |  |
| EXC-3378-SESSION | In progress |  |
| EXC-3380-FORCE-RLS | In progress |  |
| EXC-3383-WORKFLOWS | In progress |  |
| EXC-3490-GITHUB-CI | In progress |  |
| EXC-3497-DIR-RENAME | In progress |  |
| EXC-3562-GLOB | In progress |  |
| EXC-3596-REVIEW-FIXES | In progress |  |
| EXC-3645-BEARER-WRITE | In progress |  |
| EXC-AH-52-UNLOCK | In progress |  |
| EXC-AH71-G-C10-DATECOPY | In progress |  |
| EXC-AUDITLOG-RETENTION | In progress |  |
| EXC-CI-SORT-ORDERS | In progress |  |
| EXC-DEC-WEBHOOK-HEADERS | In progress |  |
| EXC-DECISIONS-20261208 | In progress |  |
| EXC-G-UNKNOWN | In progress |  |
| EXC-GOLIVE-CHECKLIST | In progress |  |
| EXC-GRANTS-CATCHALL-PROPOSAL | In progress |  |
| EXC-GSDN-PKG-ICS | In progress |  |
| EXC-ICS-STRINGS | In progress |  |
| EXC-M205-JOB-EXEMPT | In progress |  |
| EXC-PR-3631 | In progress |  |
| EXC-STEPUP-CONTRACTOR-INBOX | In progress |  |
| EXC-WH21-TEXT-DOORS | In progress |  |
| F-1 | Duplicate (see canonical row) |  |
| F-10 | Carried by open PR | #2985 open |
| F-11 | Carried by open PR | #2982 open |
| F-12 | Carried by open PR | #2986 open |
| F-13 | Duplicate (see canonical row) |  |
| F-15 | Carried by open PR | #2964 #2967 open |
| F-2 | Duplicate (see canonical row) |  |
| F-3 | Carried by open PR | #2979 open |
| F-4 | Duplicate (see canonical row) |  |
| F-5 | Carried by open PR | #2939 open |
| F-6 | Carried by open PR | #2984 open |
| F-7 | Carried by open PR | #2985 open |
| F-8 | Carried by open PR | #2986 open |
| F-9 | Carried by open PR | #2986 open |
| F15 | Carried by open PR | #2964 open |
| F3-151-PARSE-ERROR-PRS | Carried by open PR | #1550 #1641 #1741 #1760 #1897 #1992 #2792 #1020 #1182 #1549 #1595 #1355 open |
| F5-23-DUP-CLAIM-GROUPS | In progress |  |
| F5-88-CONTRACT-COLLISIONS | In progress |  |
| F6-I18N-ASYMMETRY | In progress |  |
| F7-TESTS | Carried by open PR | #2229 open |
| F8-1406-ALIGNMENT-CHECK | Carried by open PR | #2800 open |
| F8-P1-1415 | Carried by open PR | #2803 open |
| F8-P2-1416 | Done |  |
| F8-P3-1838 | Carried by open PR | #2804 open |
| FINAL-C1 | Carried by open PR | #771 #1066 open |
| FINAL-C2 | Carried by open PR | #1562 open |
| FINAL-C3 | Carried by open PR | #805 #807 #930 #932 #951 #1067 #1071 open |
| FINAL-C4 | Carried by open PR | #1065 #1073 #1074 #1076 #1881 open |
| FINAL-C5 | Carried by open PR | #876 #1108 #1598 #1701 #1767 open |
| FINAL-CHECK | Carried by open PR | #1209 #1215 #1709 #1710 open |
| FINAL-D1 | Carried by open PR | #1261 open |
| FINAL-D1b | Carried by open PR | #987 #1168 #1229 open |
| FINAL-D1c | Carried by open PR | #1620 open |
| FINAL-D2 | Carried by open PR | #1070 open |
| FINAL-D3 | Carried by open PR | #1419 #1455 open |
| FINAL-D4 | Carried by open PR | #978 #1083 open |
| FINAL-D5 | Carried by open PR | #1257 #1325 open |
| FINAL-H1 | Carried by open PR | #876 #987 #1168 #1229 #1767 #1777 open |
| FINAL-H2 | Carried by open PR | #1128 #1140 open |
| FINAL-H3 | Carried by open PR | #994 open |
| FINAL-H4 | Carried by open PR | #1242 open |
| FINAL-H5 | Carried by open PR | #1128 #1140 open |
| FINAL-H6 | Carried by open PR | #1156 #1159 open |
| FINAL-N1 | Carried by open PR | #1090 open |
| FINAL-N2a | Carried by open PR | #1156 #1159 #1202 open |
| FINAL-N2b | Carried by open PR | #1091 #1092 #1095 open |
| FINAL-N3 | Carried by open PR | #1090 open |
| FINAL-N4 | Carried by open PR | #1156 #1159 #1199 open |
| FINAL-N5 | Carried by open PR | #1105 open |
| FINAL-N6 | Carried by open PR | #1161 open |
| FINAL-N7 | Carried by open PR | #1090 open |
| FINAL-R1 | Carried by open PR | #1265 #1779 #1870 open |
| FINAL-R2 | Carried by open PR | #876 #983 #985 #1681 #1711 #1767 open |
| FINAL-R3 | Carried by open PR | #1645 open |
| FINAL-R4 | Carried by open PR | #1247 open |
| FINAL-R5 | Carried by open PR | #876 #1250 #1767 #1816 open |
| FINAL-S1 | Carried by open PR | #871 #1203 #1886 open |
| FINAL-S2 | Carried by open PR | #876 #1712 #1767 open |
| FINAL-S3 | Carried by open PR | #1205 open |
| FINAL-S3-IND-FIELD | Carried by open PR | #1205 #2187 #2350 open |
| FINAL-S4 | Carried by open PR | #1060 open |
| FINAL-S5 | Carried by open PR | #1058 #1480 open |
| FINAL-T1 | Carried by open PR | #1061 open |
| FINAL-T2 | Done |  |
| FINAL-T3 | Carried by open PR | #766 #1057 #1272 #2156 #1739 #1789 open |
| FINAL-T4 | Carried by open PR | #1452 open |
| FINAL-T5 | Carried by open PR | #1061 #1478 #1512 open |
| FINAL-U1 | Carried by open PR | #1317 #1318 #1319 #1320 #1321 open |
| FINAL-U2 | Carried by open PR | #1172 #1891 open |
| FINAL-U3 | Carried by open PR | #1408 #1410 #1518 open |
| FINAL-U4a | Carried by open PR | #1119 open |
| FINAL-U4b | Carried by open PR | #1079 #1183 open |
| FINAL-U4c | Carried by open PR | #1110 open |
| FINAL-U4d | Carried by open PR | #1027 #1121 #1142 #1144 open |
| FINAL-U5 | Carried by open PR | #1163 open |
| FIX-3580-LOCAL-LOGIN-403 | Carried by open PR | #3580 open |
| FLAKE-WH-P7-DOCNO | In progress |  |
| FOLLOWUP-3348-GATE | Carried by open PR |  |
| FR-1 | Carried by open PR | #801 #876 #1716 open |
| FR-10 | Carried by open PR | #1249 open |
| FR-11 | Carried by open PR | #1036 open |
| FR-12 | Carried by open PR | #1039 #1126 #1135 #1162 #1284 #1381 #1382 #1383 #1386 #1520 #1116 #1214 #1363 #1364 #1366 #1367 #1370 #1373 #1375 #1378 #1379 open |
| FR-12-DEMAND-GRID | Carried by open PR | #2623 open |
| FR-12-FLOW-GRID | Carried by open PR | #2620 open |
| FR-12-GATE-LOG-GRID | Carried by open PR | #2622 open |
| FR-13 | Carried by open PR | #1027 open |
| FR-14 | Carried by open PR | #1238 open |
| FR-15 | Carried by open PR | #1030 open |
| FR-16 | Carried by open PR | #966 #3217 open |
| FR-17 | Carried by open PR | #1257 open |
| FR-2 | Carried by open PR | #801 #876 #1720 #1723 #1767 open |
| FR-3 | Carried by open PR | #876 #1222 #1767 #1815 open |
| FR-4 | Carried by open PR | #801 #1470 #1485 #1490 #1497 #1501 #1506 open |
| FR-5 | Carried by open PR | #801 #886 #1778 #1782 #1781 open |
| FR-6 | Carried by open PR | #876 #919 #1141 #1481 #1504 #1767 #1831 #1852 open |
| FR-7 | Done |  |
| FR-8 | Carried by open PR | #1676 open |
| FR-9 | Carried by open PR | #1683 open |
| FT-01 | Carried by open PR | #3053 open |
| FT-02 | Carried by open PR | #3096 open |
| FT-03 | Carried by open PR | #3093 #3190 open |
| FT-04 | Carried by open PR | #3098 open |
| FT-05 | Carried by open PR | #1770 #1811 open |
| FT-06 | Carried by open PR | #3318 open |
| FT-07 | Carried by open PR | #3100 open |
| FT-08 | In progress |  |
| FT-09 | Carried by open PR | #3109 open |
| FT-10 | Carried by open PR | #3088 open |
| FT-11 | Carried by open PR | #3056 open |
| FT-12 | Carried by open PR | #3086 open |
| FT-13 | Carried by open PR | #3121 open |
| FT-14 | Carried by open PR | #3102 open |
| FT-15 | Carried by open PR | #3054 open |
| FT-16 | Carried by open PR | #3316 open |
| FT-17 | Carried by open PR | #3067 open |
| FT-18 | Carried by open PR | #3148 open |
| FT-19 | Carried by open PR | #3117 open |
| FT-20 | Carried by open PR | #3176 open |
| FT-21 | Carried by open PR | #3170 open |
| FT-22 | Carried by open PR | #3153 open |
| FT-23 | Carried by open PR | #3055 open |
| FT-24 | Carried by open PR | #3149 open |
| FT-25 | Carried by open PR | #3147 open |
| FT-26 | Carried by open PR | #3162 open |
| FT-27 | Carried by open PR | #3325 open |
| FT-28 | Carried by open PR | #3326 open |
| FT-29 | Carried by open PR | #3326 open |
| FT-30 | Carried by open PR | #3326 open |
| FT-31 | Done |  |
| FT-32 | In progress |  |
| FT-33 | In progress |  |
| FT-34 | Carried by open PR | #3325 open |
| FT-35 | Carried by open PR | #3320 open |
| FT-36 | Carried by open PR | #3320 open |
| FT-37 | Carried by open PR | #3320 open |
| FT-38 | Carried by open PR | #3327 open |
| FT-39 | Carried by open PR | #3325 open |
| FT-40 | Carried by open PR | #3320 open |
| FT-41 | Carried by open PR | #3320 open |
| FT-42 | Carried by open PR | #3325 open |
| FT-43 | Carried by open PR | #3325 open |
| FT-44 | Carried by open PR | #3320 open |
| FT-45 | Carried by open PR | #3472 open |
| FT-46 | Done |  |
| FT2-01 | Carried by open PR | #3385 open |
| FT2-02 | Carried by open PR | #3386 #3388 open |
| FT2-03 | Carried by open PR | #3387 #3389 open |
| FT2-04 | Carried by open PR | #3390 open |
| FT2-05 | Carried by open PR | #3391 open |
| FT2-06 | Done |  |
| FT2-07 | Carried by open PR | #3396 open |
| FT2-08 | Carried by open PR | #3398 open |
| FT2-09 | Carried by open PR | #3399 open |
| FT2-10 | Carried by open PR | #3392 open |
| FT2-11 | Done |  |
| FT2-12 | Carried by open PR | #3397 open |
| FT2-13 | Carried by open PR | #3400 open |
| FT2-14 | Carried by open PR | #3393 open |
| FT2-15 | Carried by open PR | #3401 open |
| FT2-16 | Done |  |
| FU-117 | Carried by open PR | #877 open |
| FU-DATA-RESET-COVERAGE | In progress |  |
| G-1 | Done |  |
| G-10 | Done |  |
| G-11 | Carried by open PR | #1954 open |
| G-12 | Carried by open PR | #980 #1143 #1144 #1984 open |
| G-13 | Carried by open PR | #1971 open |
| G-14 | Carried by open PR | #1970 open |
| G-15 | Carried by open PR | #977 open |
| G-16 | Carried by open PR | #1973 open |
| G-17 | Carried by open PR | #1965 open |
| G-18 | Carried by open PR | #2230 open |
| G-2 | Done |  |
| G-3 | Carried by open PR | #968 open |
| G-4 | Carried by open PR | #987 open |
| G-5 | Carried by open PR | #855 open |
| G-6 | Carried by open PR | #977 #980 open |
| G-7 | Carried by open PR | #989 open |
| G-8 | Carried by open PR | #969 #1874 #1927 open |
| G-9 | Carried by open PR | #970 open |
| GAP-1424-LTREE-BUILD | Carried by open PR | #1424 open |
| GAP-1601-WH10-BUILD | Carried by open PR | #1636 open |
| GAP-1646-RESTACK | Carried by open PR | #2609 open |
| GAP-1907-WH29-BUILD | Carried by open PR | #1607 open |
| GAP-1976-1906-FINALREVIEW | In progress |  |
| GAP-2375-UICHECK | Carried by open PR | #2375 open |
| GAP-2376-HANDOVER-PLAN | Carried by open PR | #2376 open |
| GAP-2379-PLAN | Carried by open PR | #2379 open |
| GAP-2381-CUSTDOC | Carried by open PR | #2381 open |
| GAP-2382-DUP0941 | Carried by open PR | #2382 open |
| GAP-2386-TESTS | Carried by open PR | #2386 open |
| GAP-2387-TESTS-PLAN | Carried by open PR | #2387 open |
| GAP-6 | Carried by open PR | #3064 open |
| GAP-847-TESTS | Carried by open PR | #847 #2391 open |
| GAP-874-TESTS | Carried by open PR | #874 #2393 open |
| GAP-CLAUDE-20261206 | In progress |  |
| GAP-E6-REGISTER-MERGE | In progress |  |
| GAP-INTAKE-REVOKE | In progress |  |
| GAP-LTREE-CONFORMANCE | Carried by open PR | #1424 #2394 open |
| GAP-REVIEW-20261206 | Carried by open PR | #3426 open |
| GAP2-01 | Carried by open PR | #3405 open |
| GAP2-02 | Carried by open PR | #3412 open |
| GAP2-03 | Done |  |
| GAP2-04 | Done |  |
| GAP2-05 | Carried by open PR | #853 open |
| GAP2-06 | Carried by open PR | #2119 #3069 open |
| GAP2-07 | Done |  |
| GAP2-08 | Done |  |
| GAP2-09 | Carried by open PR | #1946 #3532 open |
| GAP2-10 | Carried by open PR | #3402 open |
| GAP2-11 | Carried by open PR | #3404 open |
| GAP2-12 | Carried by open PR | #3406 open |
| GAP2-13 | Carried by open PR | #3407 open |
| GAP2-14 | Carried by open PR | #3408 open |
| GAP2-15 | Carried by open PR | #3409 open |
| GAP2-16 | Carried by open PR | #3410 open |
| GAP2-17 | Carried by open PR | #3411 open |
| GAP2-18 | In progress |  |
| Grid Power-SRC-FIELD | In progress |  |
| GR-1 | Carried by open PR | #978 #1755 open |
| GR-10 | Done |  |
| GR-11 | Carried by open PR | #997 open |
| GR-12 | Carried by open PR | #1922 #1924 open |
| GR-13 | Carried by open PR | #1924 open |
| GR-14 | Carried by open PR | #1922 open |
| GR-15 | Carried by open PR | #1934 open |
| GR-16 | Carried by open PR | #1925 open |
| GR-2 | Carried by open PR | #971 open |
| GR-3 | Carried by open PR | #972 open |
| GR-4 | Carried by open PR | #2384 open |
| GR-5 | Carried by open PR | #980 open |
| GR-5P | Carried by open PR | #980 open |
| GR-6 | Carried by open PR | #974 open |
| GR-7 | Done |  |
| GR-7c | Carried by open PR | #979 open |
| GR-8 | Carried by open PR | #975 open |
| GR-9 | Carried by open PR | #976 open |
| GRANT-INTAKE-REVOKE | In progress |  |
| GRYPE-12-13 | Duplicate (see canonical row) |  |
| HELD-F16-GRID-TOGGLE | In progress |  |
| HELD-SNAG-1 | Duplicate (see canonical row) |  |
| HELD-SNAG-1-R | In progress |  |
| HELD-STANDARDTABLE-UNIF | In progress |  |
| HIST-10 | Done |  |
| HIST-100 | Done |  |
| HIST-101 | Done |  |
| HIST-102 | Done |  |
| HIST-103 | Done |  |
| HIST-104 | Done |  |
| HIST-105 | Done |  |
| HIST-106 | Done |  |
| HIST-107 | Done |  |
| HIST-108 | Done |  |
| HIST-109 | Done |  |
| HIST-11 | Done |  |
| HIST-110 | Done |  |
| HIST-111 | Done |  |
| HIST-112 | Done |  |
| HIST-113 | Done |  |
| HIST-114 | Done |  |
| HIST-115 | Done |  |
| HIST-116 | Done |  |
| HIST-117 | Done |  |
| HIST-118 | Done |  |
| HIST-119 | Done |  |
| HIST-120 | Done |  |
| HIST-121 | Done |  |
| HIST-122 | Done |  |
| HIST-123 | Done |  |
| HIST-124 | Done |  |
| HIST-125 | Done |  |
| HIST-126 | Done |  |
| HIST-127 | Done |  |
| HIST-128 | Done |  |
| HIST-129 | Done |  |
| HIST-13 | Done |  |
| HIST-130 | Done |  |
| HIST-131 | Done |  |
| HIST-132 | Done |  |
| HIST-133 | Done |  |
| HIST-134 | Done |  |
| HIST-135 | Done |  |
| HIST-136 | Done |  |
| HIST-137 | Done |  |
| HIST-138 | Done |  |
| HIST-139 | Done |  |
| HIST-14 | Done |  |
| HIST-140 | Done |  |
| HIST-141 | Done |  |
| HIST-142 | Done |  |
| HIST-143 | Done |  |
| HIST-144 | Done |  |
| HIST-145 | Done |  |
| HIST-146 | Done |  |
| HIST-148 | Done |  |
| HIST-15 | Done |  |
| HIST-150 | Done |  |
| HIST-151 | Done |  |
| HIST-152 | Done |  |
| HIST-153 | Done |  |
| HIST-154 | Done |  |
| HIST-155 | Done |  |
| HIST-156 | Done |  |
| HIST-157 | Done |  |
| HIST-158 | Done |  |
| HIST-159 | Done |  |
| HIST-161 | Done |  |
| HIST-162 | Done |  |
| HIST-163 | Done |  |
| HIST-165 | Done |  |
| HIST-166 | Done |  |
| HIST-167 | Done |  |
| HIST-168 | Done |  |
| HIST-169 | Done |  |
| HIST-170 | Done |  |
| HIST-171 | Done |  |
| HIST-172 | Done |  |
| HIST-173 | Done |  |
| HIST-174 | Done |  |
| HIST-175 | Done |  |
| HIST-176 | Done |  |
| HIST-177 | Done |  |
| HIST-178 | Done |  |
| HIST-179 | Done |  |
| HIST-18 | Done |  |
| HIST-180 | Done |  |
| HIST-181 | Done |  |
| HIST-182 | Done |  |
| HIST-183 | Done |  |
| HIST-184 | Done |  |
| HIST-185 | Done |  |
| HIST-186 | Done |  |
| HIST-187 | Done |  |
| HIST-188 | Done |  |
| HIST-189 | Done |  |
| HIST-19 | Done |  |
| HIST-190 | Done |  |
| HIST-191 | Done |  |
| HIST-192 | Done |  |
| HIST-193 | Done |  |
| HIST-194 | Done |  |
| HIST-195 | Done |  |
| HIST-196 | Done |  |
| HIST-197 | Done |  |
| HIST-198 | Done |  |
| HIST-199 | Done |  |
| HIST-20 | Done |  |
| HIST-200 | Done |  |
| HIST-201 | Done |  |
| HIST-202 | Done |  |
| HIST-203 | Done |  |
| HIST-204 | Done |  |
| HIST-205 | Done |  |
| HIST-206 | Done |  |
| HIST-207 | Done |  |
| HIST-208 | Done |  |
| HIST-209 | Done |  |
| HIST-21 | Done |  |
| HIST-210 | Done |  |
| HIST-211 | Done |  |
| HIST-212 | Done |  |
| HIST-22 | Done |  |
| HIST-24 | Done |  |
| HIST-242 | Done |  |
| HIST-25 | Done |  |
| HIST-26 | Done |  |
| HIST-27 | Done |  |
| HIST-28 | Done |  |
| HIST-282 | Done |  |
| HIST-290 | Done |  |
| HIST-3 | Done |  |
| HIST-31 | Done |  |
| HIST-312 | Done |  |
| HIST-32 | Done |  |
| HIST-322 | Done |  |
| HIST-33 | Done |  |
| HIST-3342 | Done |  |
| HIST-34 | Done |  |
| HIST-36 | Done |  |
| HIST-37 | Done |  |
| HIST-38 | Done |  |
| HIST-39 | Done |  |
| HIST-4 | Done |  |
| HIST-40 | Done |  |
| HIST-41 | Done |  |
| HIST-42 | Done |  |
| HIST-43 | Done |  |
| HIST-44 | Done |  |
| HIST-45 | Done |  |
| HIST-46 | Done |  |
| HIST-47 | Done |  |
| HIST-48 | Done |  |
| HIST-49 | Done |  |
| HIST-5 | Done |  |
| HIST-50 | Done |  |
| HIST-51 | Done |  |
| HIST-52 | Done |  |
| HIST-53 | Done |  |
| HIST-54 | Done |  |
| HIST-55 | Done |  |
| HIST-56 | Done |  |
| HIST-565 | Done |  |
| HIST-569 | Done |  |
| HIST-57 | Done |  |
| HIST-570 | Done |  |
| HIST-58 | Done |  |
| HIST-59 | Done |  |
| HIST-60 | Done |  |
| HIST-61 | Done |  |
| HIST-62 | Done |  |
| HIST-63 | Done |  |
| HIST-64 | Done |  |
| HIST-65 | Done |  |
| HIST-66 | Done |  |
| HIST-67 | Done |  |
| HIST-68 | Done |  |
| HIST-69 | Done |  |
| HIST-70 | Done |  |
| HIST-71 | Done |  |
| HIST-712 | Done |  |
| HIST-72 | Done |  |
| HIST-73 | Done |  |
| HIST-74 | Done |  |
| HIST-75 | Done |  |
| HIST-76 | Done |  |
| HIST-77 | Done |  |
| HIST-78 | Done |  |
| HIST-79 | Done |  |
| HIST-8 | Done |  |
| HIST-80 | Done |  |
| HIST-81 | Done |  |
| HIST-82 | Done |  |
| HIST-83 | Done |  |
| HIST-84 | Done |  |
| HIST-85 | Done |  |
| HIST-86 | Done |  |
| HIST-87 | Done |  |
| HIST-88 | Done |  |
| HIST-89 | Done |  |
| HIST-9 | Done |  |
| HIST-90 | Done |  |
| HIST-902 | Done |  |
| HIST-91 | Done |  |
| HIST-92 | Done |  |
| HIST-93 | Done |  |
| HIST-94 | Done |  |
| HIST-95 | Done |  |
| HIST-96 | Done |  |
| HIST-97 | Done |  |
| HIST-98 | Done |  |
| HIST-99 | Done |  |
| HOLD-1036-VIEWSUBS | Carried by open PR | #1036 open |
| HOLD-1112-SHARES | Duplicate (see canonical row) |  |
| HOLD-1168-RLS | Carried by open PR | #1168 open |
| HOLD-1214 | Carried by open PR | #1214 open |
| HOLD-1238 | Carried by open PR | #1238 open |
| HOLD-1357 | Carried by open PR | #886 open |
| HOLD-1369 | Carried by open PR | #1369 open |
| HOLD-1371 | Carried by open PR | #1300 open |
| HOLD-1385 | Carried by open PR | #1300 open |
| HOLD-1409 | In progress |  |
| HOLD-1437 | In progress |  |
| HOLD-1511 | Carried by open PR | #1831 #3355 open |
| HOLD-1512 | Carried by open PR | #1512 open |
| HOLD-1529 | In progress |  |
| HOLD-1530 | Carried by open PR | #1530 open |
| HOLD-1536 | Carried by open PR | #1536 open |
| HOLD-1538 | Carried by open PR | #1538 open |
| HOLD-1541 | Done |  |
| HOLD-1543 | Carried by open PR | #1543 open |
| HOLD-1545 | Carried by open PR | #1545 open |
| HOLD-1560 | Carried by open PR | #1560 open |
| HOLD-1569 | Done |  |
| HOLD-1577 | Carried by open PR | #1577 open |
| HOLD-1588 | Carried by open PR | #1588 open |
| HOLD-1595 | Carried by open PR | #1595 open |
| HOLD-1597 | Carried by open PR | #1597 open |
| HOLD-1606 | Carried by open PR | #1606 open |
| HOLD-1612 | Done |  |
| HOLD-1636 | Carried by open PR | #1636 open |
| HOLD-1664 | Carried by open PR | #1664 open |
| HOLD-1694 | Carried by open PR | #1694 open |
| HOLD-1809 | Carried by open PR | #1809 open |
| HOLD-1821 | Carried by open PR | #1821 open |
| HOLD-1831 | Carried by open PR | #1831 open |
| HOLD-1846 | Duplicate (see canonical row) |  |
| HOLD-819-OCR | Duplicate (see canonical row) |  |
| HOLD-850-VIEWAS | Carried by open PR | #850 open |
| HOLD-868-CODEOWNERS | Done |  |
| HOLD-886-ENTITYFEAT | Carried by open PR | #886 open |
| HOLD-979-TABLE | Carried by open PR | #979 open |
| HOLD-982-IMPORT | Carried by open PR | #982 open |
| HOLD-983-ROLLUP | Carried by open PR | #983 open |
| HOLD-AUTH-DOCS-LICENSE-MOVE | Carried by open PR | #3322 open |
| HOLD-BACKUP-NIGHTLY | Duplicate (see canonical row) |  |
| HOLD-CI-READYTYPES | Duplicate (see canonical row) |  |
| HOLD-CLEANUP-REPO-AB | Duplicate (see canonical row) |  |
| HOLD-COMPLETION-CRITERION | Closed - carried, awaiting merge |  |
| HOLD-DASHBOARD-V2 | Duplicate (see canonical row) |  |
| HOLD-DAY1-33-TESTCOL | Carried by open PR | #2180 open |
| HOLD-EMAIL-RESET-TEST | In progress |  |
| HOLD-END-OF-WORK-ITEMS | In progress |  |
| HOLD-F01-TRANSFER | Duplicate (see canonical row) |  |
| HOLD-FA-NEW-DRAFT-NON-L1-APPROVER | Carried by open PR | #2024 open |
| HOLD-FINAL-DOCS | Duplicate (see canonical row) |  |
| HOLD-FINAL-TESTS | In progress |  |
| HOLD-FORMAT-CONFLICT | In progress |  |
| HOLD-FT38-GRANTS | Cancelled |  |
| HOLD-GRANT-TEMPLATE | Carried by open PR | #1188 open |
| HOLD-MOBILE-APP | In progress |  |
| HOLD-MULTI-PROJECT | Carried by open PR | #1938 open |
| HOLD-PARKED-ITEMS | In progress |  |
| HOLD-PRIVATE-REPO-PLAN | Duplicate (see canonical row) |  |
| HOLD-R2-12-PUBLIC-SHARE-LINKS | Carried by open PR | #2860 #2859 open |
| HOLD-REC-4-8-AS-BUILT-SERIALS | In progress |  |
| HOLD-REC-4-8-CAR-DISPATCHER-REFS | In progress |  |
| HOLD-REC-4-8-CONTRACT-SCOPES-LIST | In progress |  |
| HOLD-REC-4-8-CONTRACTORS-LICENCE | In progress |  |
| HOLD-REC-4-8-DELIVERABLES-LINKS | In progress |  |
| HOLD-REC-4-8-FIN-ADVANCES | In progress |  |
| HOLD-REC-4-8-PROCUREMENT-DUP-CHECK | In progress |  |
| HOLD-REC-4-8-QUALITY-LINKED-RECORD | In progress |  |
| HOLD-REC-4-8-RF-DESIGN-PER-SECTOR | In progress |  |
| HOLD-REC-4-8-RISKS-AFFECTED-SITES | In progress |  |
| HOLD-REC-4-8-RISKS-APPETITE | In progress |  |
| HOLD-REC-4-8-STRUCTURAL | Superseded |  |
| HOLD-SCRUB-REPO-APPROVAL-TEXT | Duplicate (see canonical row) |  |
| HOLD-VISUAL-L3 | In progress |  |
| HOLD-WIKI-TABLES-AHMED | Done |  |
| HOLD-ZAP | In progress |  |
| I18N-ALL-HEADS | Carried by open PR | #2557 #2559 #2560 #2562 #2572 #2575 open |
| I18N-ERRORS-ALL | Carried by open PR | #2708 open |
| IDENTITY-CENSUS | In progress |  |
| INSTALLER-CHECKSUM-APPLIED-MIGRATIONS | In progress |  |
| INT-EXEC-ALL | In progress |  |
| INT-EXEC-AUDITOR | In progress |  |
| INT-EXEC-PR-A | In progress |  |
| INT-EXEC-PR-B | In progress |  |
| INVITE-EXPIRY-2826 | Carried by open PR | #2826 open |
| ITEM-NO-HARD-CAPS | Partial: site-count change on main; broader volume limits open | #3789 merged; #3783 open |
| K5-COMPANY-SCORE | Done |  |
| KEYBOARD-ALT-1923 | Carried by open PR | #2637 #1923 open |
| KEYBOARD-PLAN-PIN | Carried by open PR | #2637 open |
| L-A1 | Carried by open PR | #1423 #1426 open |
| L-A2 | Carried by open PR | #1219 open |
| L-A3 | Carried by open PR | #1221 open |
| L-A4 | Carried by open PR | #1213 open |
| L-A5 | Carried by open PR | #1223 open |
| L-A6 | Carried by open PR | #1228 open |
| L-A7 | Carried by open PR | #1231 open |
| L-A8 | Carried by open PR | #876 #931 #1219 #1221 #1223 #1228 #1231 #1246 #1767 open |
| LEDGER-2860-ALIGN | In progress |  |
| LI-1 | Carried by open PR | #913 open |
| LI-2 | Carried by open PR | #876 #924 #953 #955 #1767 open |
| LI-3 | Carried by open PR | #1184 open |
| LI-4 | Carried by open PR | #924 open |
| LI-5 | Carried by open PR | #1139 open |
| LI-6 | Carried by open PR | #908 #1004 open |
| LI-7 | Carried by open PR | #2368 open |
| LI-8 | Carried by open PR | #1015 #1029 open |
| LI-EXPLORER | Carried by open PR | #1424 #1431 #1432 #1437 #1438 open |
| LNK-1 | Carried by open PR | #2057 open |
| LNK-10 | Carried by open PR | #1231 open |
| LNK-12 | Carried by open PR | #2097 open |
| LNK-13 | Carried by open PR | #2080 open |
| LNK-14 | Carried by open PR | #2103 open |
| LNK-15 | Carried by open PR | #2115 open |
| LNK-16 | Carried by open PR | #2085 open |
| LNK-17 | Carried by open PR | #2079 open |
| LNK-18 | Carried by open PR | #2071 open |
| LNK-19 | Carried by open PR | #2066 open |
| LNK-2 | Carried by open PR | #2098 open |
| LNK-20 | Carried by open PR | #2103 open |
| LNK-21 | Carried by open PR | #2072 open |
| LNK-22 | Carried by open PR | #2248 open |
| LNK-23 | Carried by open PR | #2059 open |
| LNK-24 | Carried by open PR | #2064 open |
| LNK-25 | Carried by open PR | #2074 open |
| LNK-26 | Carried by open PR | #2099 open |
| LNK-27 | Carrier merged; item not reassessed | #2094 merged |
| LNK-28 | Carried by open PR | #2084 open |
| LNK-28-CRIT | Carried by open PR | #2976 open |
| LNK-29 | Carried by open PR | #2081 open |
| LNK-3 | Carried by open PR | #1610 open |
| LNK-30 | Carried by open PR | #2058 open |
| LNK-31 | Carried by open PR | #2047 open |
| LNK-32 | Carried by open PR | #2062 open |
| LNK-33 | Carried by open PR | #2204 open |
| LNK-34 | Carried by open PR | #2204 open |
| LNK-35 | Carried by open PR | #2204 open |
| LNK-36 | Carried by open PR | #2204 open |
| LNK-38 | Carried by open PR | #2068 open |
| LNK-39 | Carried by open PR | #2111 open |
| LNK-4 | Carried by open PR | #2067 open |
| LNK-4-CRIT | Duplicate (see canonical row) |  |
| LNK-40 | Carried by open PR | #2095 open |
| LNK-5 | Carried by open PR | #2076 open |
| LNK-8 | Carried by open PR | #2065 open |
| LNK-9 | Carried by open PR | #2070 open |
| LNK-EDITOR | Carried by open PR | #2375 #2396 open |
| LNK-S1 | Carried by open PR | #2109 open |
| LNK-S2 | Carried by open PR | #2110 open |
| LNK-S3 | Carried by open PR | #2108 open |
| LNK-S4 | Carried by open PR | #2115 open |
| LNK-S5 | Carried by open PR | #2105 open |
| LOAD-1 | Carried by open PR | #1447 open |
| LOC-API-SETUP-VIS | Carried by open PR | #3565 open |
| LOC-F20-WH | Carried by open PR | #3564 open |
| LOC-NL31-NAV | Carried by open PR | #3611 open |
| LOC-SEC-GRANTS | Done |  |
| LOC-SEC-WH | Carried by open PR | #3613 open |
| LOC-WEB-ASYNC-UTIL | Carried by open PR | #3566 open |
| LOSS-1003 | Superseded (auditor re-verification) |  |
| LOSS-1112 | Carried by open PR | #1840 open |
| LOSS-1120 | Done | #3359 open |
| LOSS-1164 | Done |  |
| LOSS-1407 | Carried by open PR | #3372 open |
| LOSS-1467 | Carried by open PR | #3367 open |
| LOSS-1473 | Carried by open PR | #3070 open |
| LOSS-1487 | Carried by open PR | #3265 open |
| LOSS-1825 | Carried by open PR | #3355 open |
| LOSS-1935 | Carried by open PR | #2299 open |
| LOSS-2092 | Done |  |
| LOSS-215 | Duplicate (see canonical row) |  |
| LOSS-2305 | Carried by open PR | #2369 open |
| LOSS-2310 | Carried by open PR | #2819 open |
| LOSS-2366 | Carried by open PR | #2371 open |
| LOSS-2568 | Done |  |
| LOSS-2573 | Carried by open PR | #3232 #2195 open |
| LOSS-2591 | Carried by open PR | #1983 open |
| LOSS-2595 | Carried by open PR | #2031 open |
| LOSS-2765 | Carried by open PR | #2100 open |
| LOSS-2838 | Carried by open PR | #2953 open |
| LOSS-2839 | Carried by open PR | #3767 open |
| LOSS-2840 | Carried by open PR | #3767 open |
| LOSS-2843 | Done |  |
| LOSS-286 | Superseded (auditor re-verification) |  |
| LOSS-2884 | Superseded (auditor re-verification) |  |
| LOSS-2927 | Superseded (auditor re-verification) |  |
| LOSS-2944 | In progress | #3115 open |
| LOSS-2973 | Carried by open PR | #3004 open |
| LOSS-2990 | Done |  |
| LOSS-315 | Superseded (auditor re-verification) |  |
| LOSS-3198 | Done |  |
| LOSS-3258 | Carried by open PR | #2616 open |
| LOSS-375 | Superseded (auditor re-verification) |  |
| LOSS-484 | Carried by open PR | #2389 open |
| LOSS-6 | Cancelled, Ahmed 11:47 (not related to the... |  |
| LOSS-834 | Carried by open PR | #1689 open |
| LOSS-860 | Done |  |
| LOSS-923 | Carried by open PR | #1692 open |
| LOSS-944 | Carried by open PR | #1822 open |
| LOSS-958 | Carried by open PR | #3523 open |
| LS-1 | Dropped (recorded) |  |
| LS-2 | Carried by open PR | #1525 #1527 open |
| LS-3 | Done |  |
| LS-4 | Carried by open PR | #871 open |
| LS-5 | Done |  |
| LS-6 | Done |  |
| LZ-1 | Carried by open PR | #1999 open |
| M-2 | Carried by open PR | #3187 open |
| M1 | Carried by open PR | #1916 open |
| M10 | Carried by open PR | #1991 open |
| M11 | Carried by open PR | #1920 open |
| M2 | Carried by open PR | #1918 open |
| M3 | Carried by open PR | #1920 open |
| M4 | Carried by open PR | #1915 open |
| M5 | Done |  |
| M6 | Carried by open PR | #1919 open |
| M7 | Carried by open PR | #1920 open |
| M8 | Carried by open PR | #1989 open |
| M9 | Carried by open PR | #1990 open |
| MAIL-COMPOSE-ARIA | Carried by open PR | #2649 open |
| MAPS-GOOGLE-PROVIDER | Carried by open PR | #3453 open |
| MF-1207 | Carried by open PR | #2301 #2351 open |
| MF-1207-HELD-TOKENS | Duplicate (see canonical row) |  |
| MF-1404 | Carrier merged; item not reassessed | #2300 merged |
| MF-1417 | Carried by open PR | #2298 #2805 open |
| MF-1440-1442 | Carried by open PR | #1440 #1441 #1442 #2309 open |
| MF-1444-1448 | Carried by open PR | #2308 open |
| MF-1487-1499 | Carried by open PR | #2306 open |
| MF-1935 | Carried by open PR | #2299 open |
| MF-421-SEC-2 | In progress |  |
| MF-440 | Carried by open PR | #2100 open |
| MF-664-HELD | Done |  |
| MF-665 | Carried by open PR | #1684 #1840 #2311 open |
| MF-854-S-1 | Carried by open PR | #2369 #2306 #1707 open |
| MF-854-S-1-2FA-HELD | Carried by open PR | #2369 open |
| MF-944 | Carried by open PR | #1822 open |
| MF-958 | Carried by open PR | #2160 #2303 open |
| MF-FR2-CHANGELOG-AR | Carried by open PR | #1767 open |
| MF-GRANT-OUTBOUND-CHANNELS | Carried by open PR | #2372 open |
| MF-REPORTCENTER-I18N | Carried by open PR | #1684 open |
| MF-UNLOCKNOTE-I18N | Carried by open PR | #1831 open |
| MIG-37-COLLISIONS | In progress |  |
| MIG-COLLISIONS | Carried by open PR | #3310 open |
| MIG-LEFT-1931 | Duplicate (see canonical row) |  |
| MIG-LEFT-2225 | Carried by open PR | #2225 open |
| MIG-LEFT-791 | Done |  |
| ML-01 | Carried by open PR | #2997 open |
| ML-02 | Carried by open PR | #2996 open |
| ML-03 | Carried by open PR | #2977 open |
| ML-04 | Carried by open PR | #3005 open |
| ML-04-DAILYSTEP | Carried by open PR | #3005 open |
| ML-04-RESTORE-VS-3000 | Carried by open PR | #3005 open |
| ML-05 | Carried by open PR | #3002 open |
| ML-05-CHECK-VS-3000 | Carried by open PR | #3002 open |
| ML-05-COUNTERS | Carried by open PR | #3002 open |
| ML-06 | Carried by open PR | #2994 open |
| ML-07 | Carried by open PR | #2988 open |
| ML-08 | Carried by open PR | #2999 open |
| MO-1 | Carried by open PR | #901 open |
| MO-2 | Carried by open PR | #1006 open |
| MO-3 | Carried by open PR | #1079 #1021 #1740 open |
| MO-4 | Carried by open PR | #1017 #1022 #1713 open |
| MO-5 | Carried by open PR | #1187 #1186 open |
| MO-6 | Carried by open PR | #901 #929 #1878 open |
| MOBILE-CARDS | Carried by open PR | #2397 #2398 open |
| MOBILE-NONSETTINGS | Carried by open PR | #2397 #2398 open |
| MSG-1 | Carried by open PR | #1916 open |
| MSG-1-GAP1 | Carried by open PR | #1916 open |
| MSG-1-GAP2 | Carried by open PR | #2011 open |
| MSG-1-GAP3 | Carried by open PR | #2014 open |
| MSG-1-GAP4 | Carried by open PR | #2009 open |
| MSG-1-GAP5 | Carried by open PR | #2010 open |
| MSG-1-GAP6 | Carried by open PR | #1916 #2005 #2006 #2007 open |
| MSG-1-GAP7 | Carried by open PR | #2008 open |
| MSG-1-GAP8 | Carried by open PR | #1913 open |
| MUSE-LOCAL-9 | In progress |  |
| N-001 | Done |  |
| N-002 | Done |  |
| N-003 | Carried by open PR | #707 open |
| N-004 | Done |  |
| N-005 | Done |  |
| N-006 | Carried by open PR | #808 open |
| N-007 | Carried by open PR | #787 open |
| N-008 | Done |  |
| N-009 | Done |  |
| N-010 | Done |  |
| N-011 | Done |  |
| N-012 | Carried by open PR | #806 open |
| N-013 | Carried by open PR | #749 open |
| N-014 | Done |  |
| N-015 | Done |  |
| N-016 | Carried by open PR | #723 #3205 open |
| N-017 | Done |  |
| N-018 | Done |  |
| N-019 | Carried by open PR | #619 #701 #2340 #3203 open |
| N-020 | Carried by open PR | #794 #1999 open |
| N-021 | Carried by open PR | #788 open |
| N-022 | Carried by open PR | #701 #3203 open |
| N-023 | Done |  |
| N-024 | Done |  |
| N-025 | Carried by open PR | #813 open |
| N-026 | Done |  |
| N-027 | Done |  |
| N-028 | Carried by open PR | #788 open |
| N-029 | Done |  |
| N-030 | Done |  |
| N-031 | Done |  |
| N-032 | Done |  |
| N-033 | Done |  |
| N-034 | Done |  |
| N-035 | Done |  |
| N-036 | Done |  |
| N-037 | Done |  |
| N-038 | Done |  |
| N-039 | Done |  |
| N-040 | Done |  |
| N-041 | Done |  |
| N-042 | Done |  |
| N-043 | Done |  |
| N-044 | Done |  |
| N-045 | Duplicate (see canonical row) |  |
| N-045G | Duplicate (see canonical row) |  |
| N-045G-CARRIER | Done |  |
| N-046 | Done |  |
| N-047 | Done |  |
| N-048 | Done |  |
| N-049 | Done |  |
| N-050 | Done |  |
| N-051 | Done |  |
| N-052 | Carried by open PR | #759 open |
| N-053 | Carried by open PR | #788 open |
| N-054 | Carried by open PR | #1013 #1774 open |
| N-055 | Carried by open PR | #813 open |
| N-056 | Carried by open PR | #796 #3227 open |
| N-057 | Carried by open PR | #725 #1974 open |
| N-057-SITE-STAGE-LINKS-HELD | Carried by open PR | #1974 open |
| N-058 | Done |  |
| N-059 | Done |  |
| N-060 | Carried by open PR | #806 open |
| N-061 | Carried by open PR | #1680 open |
| N-062 | Carried by open PR | #1182 open |
| N-063 | Carried by open PR | #1512 open |
| N-063-CHANNELS-REBUILD | Carried by open PR | #2189 #2819 open |
| N-064 | Done |  |
| N-065 | Carried by open PR | #853 open |
| N-066 | Carried by open PR | #613 open |
| N-067 | Done |  |
| N-068 | In progress |  |
| N-069 | Done |  |
| N-070 | Done |  |
| N-071 | Done |  |
| N-072 | Carried by open PR | #777 open |
| N-073 | Carried by open PR | #808 open |
| N-074 | Done |  |
| N-075 | Carried by open PR | #1577 open |
| N-076 | Done |  |
| N-077 | Done |  |
| N-078 | Done |  |
| N-079 | Carried by open PR | #805 open |
| N-080 | Done |  |
| N-081 | Done |  |
| N-082 | Done |  |
| N-083 | Done |  |
| N-084 | Carried by open PR | #1066 open |
| N-085 | Carried by open PR | #807 open |
| N-086 | Carried by open PR | #725 open |
| N-087 | Carried by open PR | #1664 open |
| N-088 | Done |  |
| N-089 | Done |  |
| N-090 | Done |  |
| N-091 | Done |  |
| N-092 | Carried by open PR | #850 open |
| N-093 | Done |  |
| N-094 | Duplicate (see canonical row) |  |
| N-094-SMS-CAL | Carried by open PR | #2817 open |
| N-095 | Done |  |
| N-096 | Carried by open PR | #714 #795 #801 #802 open |
| N-097 | Done |  |
| N-098 | Carried by open PR | #735 open |
| N-099 | Done |  |
| N-100 | Carried by open PR | #1264 #1998 open |
| N-101 | Done |  |
| N-102 | Carried by open PR | #779 open |
| N-103 | Carried by open PR | #840 open |
| N-104 | Done |  |
| N-105 | Done |  |
| N-106 | Done |  |
| N-107 | Done |  |
| N-108 | Carried by open PR | #822 #3199 open |
| N-109 | Done |  |
| N-112 | Done |  |
| N-113 | Done |  |
| N-114 | Carried by open PR | #1675 open |
| N-115 | Done |  |
| N-116 | Done |  |
| N-117 | Done |  |
| N-118 | Done |  |
| N-119 | Done |  |
| N-120 | Carried by open PR | #770 open |
| N-121 | Done |  |
| N-123 | Done |  |
| N-124 | Carried by open PR | #1912 open |
| N-125 | Carried by open PR | #1946 open |
| N-126 | Carried by open PR | #1921 open |
| N-127 | Carried by open PR | #1923 open |
| N-128 | Carried by open PR | #1020 open |
| N-129 | Carried by open PR | #1972 open |
| N-130 | Carried by open PR | #1926 open |
| N-131 | Carried by open PR | #1930 open |
| N-132 | Carried by open PR | #1936 open |
| N-133 | Carried by open PR | #1938 #1944 #1945 open |
| N-134 | Carried by open PR | #1933 open |
| N-135 | Carried by open PR | #1937 open |
| N-136 | Carried by open PR | #1931 open |
| N-137 | Carried by open PR | #1929 open |
| N-138 | Carried by open PR | #1992 open |
| N-139 | Done |  |
| N-140 | Carried by open PR | #1949 #1981 #1986 open |
| N-141 | Carried by open PR | #1352 open |
| N-142 | Carried by open PR | #1280 open |
| N-143 | Carried by open PR | #876 open |
| N-144 | Carried by open PR | #2820 open |
| N-145 | Duplicate (see canonical row) |  |
| N-146 | Carried by open PR | #2101 open |
| N-147 | Carried by open PR | #3346 #3386 #3387 open |
| N-148 | Carried by open PR | #2860 #1684 #3219 #3346 #1994 #2311 #1698 #1707 #2799 open |
| N-149 | Carried by open PR | #3392 #3400 open |
| N-150 | Carried by open PR | #3346 #3219 #1684 #2799 #1698 #1707 open |
| N-151 | Carried by open PR | #3390 #3386 #3388 open |
| N-IB | Done |  |
| NAMES-ADDS-107 | In progress |  |
| NAMES-GENERIC | In progress |  |
| NC-3114-LINE-VARIANTS | Carried by open PR |  |
| NC-3114-LOTS | Carried by open PR |  |
| NC-3114-RADAR-RESET | Carried by open PR |  |
| NC-3114-VALUATION | Carried by open PR |  |
| NOTE-3490-PASSWORD-NULL | Done |  |
| NOTE-3588-FOLLOWUP | In progress |  |
| NOTE-9336-GITLEAKS-HUNKS | Duplicate (see canonical row) |  |
| NOTE-GH-TOKEN | Duplicate (see canonical row) |  |
| NOTE-REVOKE-ITEMS | In progress |  |
| OOS-INTERFACE-SETTINGS | Carried by open PR | #3468 open |
| OOS-LOADING-POLISH | Carried by open PR |  |
| OOS-P4C-REGISTER | Carried by open PR |  |
| OOS-PILE-ENUMERATION | Carried by open PR | #3467 #3468 #3469 open |
| OOS-SETTINGS-ANCHORS | Carried by open PR | #3469 open |
| ORPHAN-PR-2919 | Done |  |
| OV-10 | Carried by open PR | #2878 open |
| OVERLAP-3474-3113-REPORT | In progress |  |
| OVR-1 | Carried by open PR | #1729 open |
| OVR-2 | Carried by open PR | #1846 open |
| P-03 | Done |  |
| P-1000 | Carried by open PR | #1000 open |
| P-1001 | Carried by open PR | #1001 open |
| P-1002 | Audit PASS - waiting merge | #1002 open |
| P-1003 | Done |  |
| P-1004 | Carried by open PR | #1004 open |
| P-1005 | Done |  |
| P-1006 | Carried by open PR | #1006 open |
| P-1008 | Carried by open PR | #1008 open |
| P-1009 | Carried by open PR | #1009 open |
| P-1010 | Audit PASS - waiting merge | #1010 open |
| P-1012 | Carried by open PR | #1012 open |
| P-1013 | Audit PASS - waiting merge | #1013 open |
| P-1014 | Carried by open PR | #1014 open |
| P-1015 | Audit PASS - waiting merge | #1015 open |
| P-1016 | Carried by open PR | #1016 open |
| P-1017 | Carried by open PR | #1017 open |
| P-1018 | Audit PASS - waiting merge | #1018 open |
| P-1019 | Carried by open PR | #1019 open |
| P-1020 | Audit PASS - waiting merge | #1020 open |
| P-1021 | Carried by open PR | #1021 open |
| P-1022 | Carried by open PR | #1017 open |
| P-1023 | Carried by open PR | #1023 open |
| P-1024 | Carried by open PR | #1024 open |
| P-1025 | Carried by open PR | #1025 open |
| P-1027 | Audit PASS - waiting merge | #1027 open |
| P-1029 | Carried by open PR | #1029 open |
| P-1030 | Carried by open PR | #1030 open |
| P-1031 | Carried by open PR | #1031 open |
| P-1033 | Carried by open PR | #1033 open |
| P-1034 | Carried by open PR | #1034 open |
| P-1035 | Carried by open PR | #1035 open |
| P-1036 | Audit PASS - waiting merge | #1036 open |
| P-1037 | Carried by open PR | #1000 #1037 open |
| P-1038 | Carried by open PR | #1038 open |
| P-1039 | Audit PASS - waiting merge | #1039 open |
| P-1040 | Carried by open PR | #1040 open |
| P-1041 | Carried by open PR | #1000 #1041 open |
| P-1042 | Carried by open PR | #1042 open |
| P-1043 | Carried by open PR | #1043 open |
| P-1044 | Carried by open PR | #1044 open |
| P-1045 | Carried by open PR | #1045 open |
| P-1046 | Carried by open PR | #1046 open |
| P-1047 | Audit PASS - waiting merge | #1047 open |
| P-1048 | Carried by open PR | #1048 open |
| P-1049 | Carried by open PR | #1049 open |
| P-1050 | Carried by open PR | #1050 open |
| P-1052 | Carried by open PR | #1052 open |
| P-1056 | Done |  |
| P-1057 | Carried by open PR | #1057 open |
| P-1058 | Audit PASS - waiting merge | #1058 open |
| P-1059 | Audit PASS - waiting merge | #1059 open |
| P-1060 | Carried by open PR | #1060 open |
| P-1061 | Carried by open PR | #1061 open |
| P-1062 | Audit PASS - waiting merge | #1062 open |
| P-1063 | Carried by open PR | #1063 open |
| P-1065 | Audit PASS - waiting merge | #1065 open |
| P-1066 | Carried by open PR | #1066 open |
| P-1067 | Audit PASS - waiting merge | #1067 open |
| P-1068 | Carried by open PR | #1068 open |
| P-1069 | Carried by open PR | #1069 open |
| P-1070 | Audit PASS - waiting merge | #1070 open |
| P-1071 | Carried by open PR | #1071 open |
| P-1073 | Carried by open PR | #1073 open |
| P-1074 | Carried by open PR | #1074 open |
| P-1075 | Carried by open PR | #1075 open |
| P-1076 | Carried by open PR | #1076 open |
| P-1078 | Audit PASS - waiting merge | #1078 open |
| P-1079 | Carried by open PR | #1079 open |
| P-1080 | Done |  |
| P-1081 | Audit PASS - waiting merge | #1081 open |
| P-1082 | Carried by open PR | #1082 open |
| P-1083 | Carried by open PR | #1083 open |
| P-1084 | Audit PASS - waiting merge | #1084 open |
| P-1085 | Carried by open PR | #1085 open |
| P-1086 | Carried by open PR | #1086 open |
| P-1087 | Carried by open PR | #1087 open |
| P-1088 | Carried by open PR | #1088 open |
| P-1089 | Carried by open PR | #1089 open |
| P-1090 | Audit PASS - waiting merge | #1090 open |
| P-1091 | Carried by open PR | #1091 open |
| P-1092 | Audit PASS - waiting merge | #1092 open |
| P-1093 | Carried by open PR | #1093 open |
| P-1094 | Audit PASS - waiting merge | #1094 open |
| P-1095 | Audit PASS - waiting merge | #1095 open |
| P-1096 | Carried by open PR | #1096 open |
| P-1097 | Carried by open PR | #1097 open |
| P-1098 | Carried by open PR | #1098 open |
| P-1099 | Carried by open PR | #1099 open |
| P-1100 | Carried by open PR | #1100 open |
| P-1101 | Carried by open PR | #1101 open |
| P-1102 | Carried by open PR | #1102 open |
| P-1103 | Audit PASS - waiting merge | #1103 open |
| P-1105 | Carried by open PR | #1105 open |
| P-1106 | Carried by open PR | #1106 open |
| P-1108 | Carried by open PR | #1108 open |
| P-1109 | Carried by open PR | #1109 open |
| P-1110 | Carried by open PR | #1110 open |
| P-1111 | Carried by open PR | #1066 open |
| P-1112 | Carried by open PR | #1100 open |
| P-1113 | Carried by open PR | #1113 open |
| P-1115 | Carried by open PR | #1115 open |
| P-1116 | Carried by open PR | #1007 open |
| P-1118 | Carried by open PR | #1118 open |
| P-1119 | Carried by open PR | #1119 open |
| P-1120 | Carried by open PR | #1100 open |
| P-1121 | Audit PASS - waiting merge | #1121 open |
| P-1122 | Carried by open PR | #1122 open |
| P-1124 | Carried by open PR | #1124 open |
| P-1125 | Carried by open PR | #1125 open |
| P-1126 | Audit PASS - waiting merge | #1126 open |
| P-1127 | Audit PASS - waiting merge | #1127 open |
| P-1128 | Carried by open PR | #1128 open |
| P-1129 | Carried by open PR | #1129 open |
| P-1130 | Carried by open PR | #1130 open |
| P-1131 | Carried by open PR | #1131 open |
| P-1132 | Carried by open PR | #1132 open |
| P-1133 | Carried by open PR | #1133 open |
| P-1135 | Carried by open PR | #1100 open |
| P-1137 | Carried by open PR | #1137 open |
| P-1138 | Carried by open PR | #1138 open |
| P-1139 | Carried by open PR | #1139 open |
| P-1140 | Carried by open PR | #1100 open |
| P-1141 | Carried by open PR | #1100 open |
| P-1142 | Carried by open PR | #1142 open |
| P-1143 | Carried by open PR | #1100 open |
| P-1144 | Carried by open PR | #1100 #1144 open |
| P-1145 | Carried by open PR | #1100 open |
| P-1146 | Carried by open PR | #1146 open |
| P-1147 | Carried by open PR | #1147 open |
| P-1148 | Audit PASS - waiting merge | #1148 open |
| P-1149 | Carried by open PR | #1149 open |
| P-1150 | Carried by open PR | #1150 open |
| P-1152 | Carried by open PR | #1152 open |
| P-1154 | Carried by open PR | #1154 open |
| P-1155 | Audit PASS - waiting merge | #1155 open |
| P-1156 | Carried by open PR | #1156 open |
| P-1157 | Carried by open PR | #1157 open |
| P-1158 | Carried by open PR | #1158 open |
| P-1159 | Carried by open PR | #1159 open |
| P-1160 | Carried by open PR | #1160 open |
| P-1161 | Carried by open PR | #1161 open |
| P-1162 | Carried by open PR | #1162 open |
| P-1163 | Done |  |
| P-1165 | Carried by open PR | #1165 open |
| P-1166 | Carried by open PR | #1166 open |
| P-1168 | Carried by open PR | #1100 open |
| P-1169 | Carried by open PR | #1152 open |
| P-1170 | Carried by open PR | #1170 open |
| P-1172 | Carried by open PR | #1172 open |
| P-1173 | Carried by open PR | #1173 open |
| P-1174 | Carried by open PR | #1174 open |
| P-1175 | Carried by open PR | #1175 open |
| P-1176 | Carried by open PR | #1176 open |
| P-1177 | Carried by open PR | #999 #1100 #1143 #1177 #1267 open |
| P-1178 | Carried by open PR | #1178 open |
| P-1179 | Carried by open PR | #1179 open |
| P-1180 | Carried by open PR | #1180 open |
| P-1182 | Carried by open PR | #1182 open |
| P-1183 | Carried by open PR | #1183 open |
| P-1184 | Carried by open PR | #1184 open |
| P-1185 | Done |  |
| P-1186 | Carried by open PR | #1186 open |
| P-1187 | Carried by open PR | #1187 open |
| P-1188 | Carried by open PR | #498 #817 #912 #1015 #1100 #1188 #1455 #3215 open |
| P-1189 | Carried by open PR | #1189 open |
| P-1190 | Carried by open PR | #1190 open |
| P-1191 | Carried by open PR | #1191 open |
| P-1197 | Carried by open PR | #1197 open |
| P-1198 | Carried by open PR | #1198 open |
| P-1199 | Carried by open PR | #1199 open |
| P-12 | Carried by open PR | #872 open |
| P-1201 | Carried by open PR | #1201 open |
| P-1202 | Carried by open PR | #1202 open |
| P-1203 | Carried by open PR | #1203 open |
| P-1204 | Carried by open PR | #1204 open |
| P-1205 | Carried by open PR | #1205 open |
| P-1206 | Carried by open PR | #1206 open |
| P-1209 | Duplicate (see canonical row) |  |
| P-1210 | Carried by open PR | #1210 open |
| P-1212 | Carried by open PR | #1212 open |
| P-1213 | Carried by open PR | #1213 open |
| P-1214 | Carried by open PR | #1214 open |
| P-1215 | Carried by open PR | #1215 open |
| P-1216 | Carried by open PR | #1216 open |
| P-1219 | Carried by open PR | #1219 open |
| P-1221 | Carried by open PR | #1221 open |
| P-1222 | Carried by open PR | #1222 open |
| P-1223 | Carried by open PR | #1223 open |
| P-1224 | Carried by open PR | #1224 open |
| P-1227 | Audit PASS - waiting merge | #1227 open |
| P-1228 | Carried by open PR | #1228 open |
| P-1229 | Carried by open PR | #1168 #1229 #1242 #1261 open |
| P-1237 | Carried by open PR | #1237 open |
| P-1238 | Audit PASS - waiting merge | #1238 open |
| P-1242 | Carried by open PR | #1229 open |
| P-1243 | Carried by open PR | #1204 open |
| P-1246 | Carried by open PR | #1246 open |
| P-1247 | Carried by open PR | #1247 open |
| P-1249 | Carried by open PR | #1249 open |
| P-1250 | Carried by open PR | #1250 open |
| P-1253 | Carried by open PR | #1253 open |
| P-1256 | Carried by open PR | #1256 open |
| P-1257 | Carried by open PR | #1257 open |
| P-1261 | Carried by open PR | #1261 open |
| P-1263 | Carried by open PR | #3108 open |
| P-1264 | Carried by open PR | #1264 open |
| P-1265 | Carried by open PR | #1265 open |
| P-1267 | Carried by open PR | #1267 open |
| P-1269 | Carried by open PR | #1253 open |
| P-1271 | Carried by open PR | #1271 open |
| P-1272 | Audit PASS - waiting merge | #1272 open |
| P-1273 | Carried by open PR | #1273 open |
| P-1274 | Carried by open PR | #1273 open |
| P-1275 | Carried by open PR | #1275 open |
| P-1276 | Carried by open PR | #1273 open |
| P-1277 | Carried by open PR | #1277 open |
| P-1278 | Carried by open PR | #1273 open |
| P-1279 | Carried by open PR | #1279 open |
| P-1280 | Carried by open PR | #1280 open |
| P-1281 | Carried by open PR | #1273 open |
| P-1282 | Carried by open PR | #1282 open |
| P-1283 | Carried by open PR | #1283 open |
| P-1284 | Carried by open PR | #1284 open |
| P-1285 | Carried by open PR | #1285 open |
| P-1286 | Carried by open PR | #1286 open |
| P-1287 | Carried by open PR | #1287 open |
| P-1288 | Carried by open PR | #1288 open |
| P-1289 | Carried by open PR | #1289 open |
| P-1290 | Carried by open PR | #1290 open |
| P-1291 | Carried by open PR | #1291 open |
| P-1292 | Carried by open PR | #1292 open |
| P-1293 | Carried by open PR | #1293 open |
| P-1294 | Carried by open PR | #1294 open |
| P-1295 | Carried by open PR | #1295 open |
| P-1296 | Carried by open PR | #1296 open |
| P-1297 | Carried by open PR | #1297 open |
| P-1298 | Carried by open PR | #1298 open |
| P-1299 | Carried by open PR | #1299 open |
| P-1300 | Carried by open PR | #1300 open |
| P-1301 | Carried by open PR | #1301 open |
| P-1302 | Carried by open PR | #1302 open |
| P-1303 | Carried by open PR | #1303 open |
| P-1304 | Carried by open PR | #1304 open |
| P-1305 | Carried by open PR | #1305 open |
| P-1306 | In progress |  |
| P-1307 | Carried by open PR | #1307 open |
| P-1308 | Carried by open PR | #1308 open |
| P-1309 | Carried by open PR | #1309 open |
| P-1310 | Carried by open PR | #1310 open |
| P-1311 | Carried by open PR | #1311 open |
| P-1312 | Carried by open PR | #1312 open |
| P-1313 | Carried by open PR | #1313 open |
| P-1314 | Carried by open PR | #1314 open |
| P-1315 | Carried by open PR | #1315 open |
| P-1316 | Carried by open PR | #1316 open |
| P-1317 | Carried by open PR | #1300 open |
| P-1318 | Carried by open PR | #1300 open |
| P-1319 | Carried by open PR | #1300 open |
| P-1320 | Carried by open PR | #1300 open |
| P-1321 | Carried by open PR | #1300 open |
| P-1322 | Carried by open PR | #1322 open |
| P-1323 | Carried by open PR | #1323 open |
| P-1324 | Carried by open PR | #1324 open |
| P-1325 | Carried by open PR | #1325 open |
| P-1326 | Duplicate (see canonical row) |  |
| P-1327 | Carried by open PR | #1327 open |
| P-1328 | Carried by open PR | #1328 open |
| P-1329 | Carried by open PR | #1329 open |
| P-1330 | Carried by open PR | #1330 open |
| P-1331 | Carried by open PR | #1331 open |
| P-1332 | Carried by open PR | #1332 open |
| P-1333 | Carried by open PR | #1333 open |
| P-1334 | Carried by open PR | #1334 open |
| P-1335 | Carried by open PR | #1335 open |
| P-1336 | Carried by open PR | #1336 open |
| P-1337 | Carried by open PR | #1337 open |
| P-1338 | Carried by open PR | #1338 open |
| P-1339 | Carried by open PR | #1339 open |
| P-1340 | Carried by open PR | #1340 open |
| P-1341 | Carried by open PR | #1341 open |
| P-1342 | Carried by open PR | #1342 open |
| P-1343 | Carried by open PR | #1343 open |
| P-1344 | Duplicate (see canonical row) |  |
| P-1345 | Carried by open PR | #1345 open |
| P-1346 | Carried by open PR | #1399 open |
| P-1348 | Carried by open PR | #1311 #1348 #1355 open |
| P-1352 | Carried by open PR | #1352 open |
| P-1355 | Carried by open PR | #1348 open |
| P-1356 | Carried by open PR | #1356 open |
| P-1357 | Done |  |
| P-1363 | Carried by open PR | #1363 open |
| P-1364 | Carried by open PR | #1364 open |
| P-1365 | Carried by open PR | #1365 open |
| P-1366 | Carried by open PR | #1366 open |
| P-1367 | Carried by open PR | #1399 open |
| P-1369 | Carried by open PR | #1369 open |
| P-1370 | Carried by open PR | #1370 open |
| P-1371 | Carried by open PR | #1300 open |
| P-1372 | Carried by open PR | #1372 open |
| P-1373 | Carried by open PR | #1373 open |
| P-1374 | Carried by open PR | #1374 open |
| P-1375 | Carried by open PR | #1375 open |
| P-1377 | Carried by open PR | #1377 open |
| P-1378 | Carried by open PR | #1378 open |
| P-1379 | Carried by open PR | #1379 open |
| P-1380 | Carried by open PR | #1380 open |
| P-1381 | Carried by open PR | #1381 open |
| P-1382 | Carried by open PR | #1382 open |
| P-1383 | Carried by open PR | #1383 open |
| P-1384 | Carried by open PR | #1006 open |
| P-1385 | Carried by open PR | #1999 open |
| P-1386 | Carried by open PR | #1386 open |
| P-1387 | Carried by open PR | #1387 open |
| P-1388 | Carried by open PR | #1006 open |
| P-1389 | Carried by open PR | #1300 open |
| P-1395 | Carried by open PR | #1395 open |
| P-1399 | Carried by open PR | #1399 open |
| P-1401 | Duplicate (see canonical row) |  |
| P-1405 | Carried by open PR | #1405 open |
| P-1406 | Carried by open PR | #1406 open |
| P-1408 | Carried by open PR | #1408 open |
| P-1409 | Carried by open PR | #1188 open |
| P-1410 | Carried by open PR | #1410 open |
| P-1415 | Done |  |
| P-1416 | In progress |  |
| P-1418 | Carried by open PR | #1418 open |
| P-1419 | Carried by open PR | #1419 open |
| P-1421 | Carried by open PR | #1421 open |
| P-1423 | Carried by open PR | #1423 open |
| P-1424 | Carried by open PR | #1424 open |
| P-1426 | Carried by open PR | #1423 open |
| P-1427 | Carried by open PR | #1427 open |
| P-1428 | Carried by open PR | #1428 open |
| P-1431 | Carried by open PR | #1431 open |
| P-1432 | Carried by open PR | #1432 open |
| P-1437 | Carried by open PR | #1437 open |
| P-1438 | Carried by open PR | #1438 open |
| P-1443 | Carried by open PR | #1443 open |
| P-1447 | Carried by open PR | #1447 open |
| P-1452 | Carried by open PR | #1452 open |
| P-1455 | Carried by open PR | #1455 open |
| P-1458 | Carried by open PR | #1458 open |
| P-1461 | Carried by open PR | #1461 open |
| P-1465 | Duplicate (see canonical row) |  |
| P-1468 | Carried by open PR | #1468 open |
| P-1469 | Carried by open PR | #1469 open |
| P-1470 | Carried by open PR | #1470 open |
| P-1475 | Carried by open PR | #1475 open |
| P-1478 | Carried by open PR | #1478 open |
| P-1480 | Carried by open PR | #1480 open |
| P-1481 | Audit PASS - waiting merge | #1481 open |
| P-1482 | Carried by open PR | #1482 open |
| P-1484 | Carried by open PR | #1484 open |
| P-1485 | Carried by open PR | #1485 open |
| P-1486 | Carried by open PR | #1486 open |
| P-1488 | Carried by open PR | #1488 open |
| P-1489 | Carried by open PR | #1489 open |
| P-1490 | Carried by open PR | #1490 open |
| P-1494 | Carried by open PR | #1494 open |
| P-1495 | Carried by open PR | #1495 open |
| P-1496 | Carried by open PR | #1496 open |
| P-1500 | Carried by open PR | #2799 open |
| P-1501 | Carried by open PR | #1501 open |
| P-1503 | Carried by open PR | #1503 open |
| P-1504 | Audit PASS - waiting merge | #1504 open |
| P-1506 | Carried by open PR | #1506 open |
| P-1511 | Carried by open PR | #2316 open |
| P-1512 | Audit PASS - waiting merge | #1512 open |
| P-1514 | Carried by open PR | #3367 open |
| P-1516 | Carried by open PR | #1516 open |
| P-1517 | Carried by open PR | #3367 open |
| P-1518 | Carried by open PR | #1518 open |
| P-1519 | Carried by open PR | #1519 open |
| P-1520 | Carried by open PR | #1520 open |
| P-1521 | Carried by open PR | #1521 open |
| P-1522 | Carried by open PR | #1522 open |
| P-1523 | Carried by open PR | #1523 open |
| P-1525 | Carried by open PR | #1525 open |
| P-1527 | Carried by open PR | #1527 open |
| P-1529 | Carried by open PR | #1529 open |
| P-1530 | Carried by open PR | #1530 open |
| P-1531 | Carried by open PR | #1531 open |
| P-1532 | Carried by open PR | #1532 open |
| P-1533 | Carried by open PR | #1533 open |
| P-1534 | Carried by open PR | #1534 open |
| P-1536 | Audit PASS - waiting merge | #1536 open |
| P-1538 | Carried by open PR | #1538 open |
| P-1539 | Carried by open PR | #1539 open |
| P-1540 | Carried by open PR | #1540 open |
| P-1541 | In progress |  |
| P-1543 | Carried by open PR | #1543 open |
| P-1545 | Carried by open PR | #1545 open |
| P-1546 | Carried by open PR | #1546 open |
| P-1547 | Carried by open PR | #1547 open |
| P-1549 | Carried by open PR | #1549 open |
| P-1550 | Carried by open PR | #1550 open |
| P-1551 | Audit PASS - waiting merge | #1551 open |
| P-1553 | Audit PASS - waiting merge | #1553 open |
| P-1554 | Carried by open PR | #1554 open |
| P-1555 | Carried by open PR | #1555 open |
| P-1556 | Carried by open PR | #1556 #1500 open |
| P-1557 | Carried by open PR | #1557 open |
| P-1558 | Carried by open PR | #1558 open |
| P-1559 | Carried by open PR | #1559 open |
| P-1560 | Carried by open PR | #1560 open |
| P-1562 | Carried by open PR | #1562 open |
| P-1563 | Carried by open PR | #1563 open |
| P-1564 | Carried by open PR | #1564 open |
| P-1565 | Carried by open PR | #1565 open |
| P-1566 | Carried by open PR | #1566 #1500 open |
| P-1567 | Carried by open PR | #1567 open |
| P-1568 | Carried by open PR | #1568 open |
| P-1569 | Done |  |
| P-1570 | Carried by open PR | #1570 open |
| P-1571 | Carried by open PR | #1607 open |
| P-1573 | Carried by open PR | #1573 open |
| P-1574 | Carried by open PR | #1574 open |
| P-1575 | Carried by open PR | #1575 open |
| P-1576 | Carried by open PR | #1576 open |
| P-1577 | Carried by open PR | #1577 open |
| P-1578 | Carried by open PR | #1578 open |
| P-1579 | Done |  |
| P-1580 | Carried by open PR | #1580 open |
| P-1581 | Carried by open PR | #1581 open |
| P-1582 | Carried by open PR | #1582 open |
| P-1585 | Done |  |
| P-1587 | Carried by open PR | #1587 open |
| P-1588 | Carried by open PR | #1588 open |
| P-1589 | Carried by open PR | #1589 open |
| P-1590 | Carried by open PR | #1590 open |
| P-1591 | Carried by open PR | #1591 open |
| P-1592 | Carried by open PR | #1592 open |
| P-1593 | Audit PASS - waiting merge | #1593 open |
| P-1594 | Carried by open PR | #1594 open |
| P-1595 | Carried by open PR | #1595 open |
| P-1596 | Carried by open PR | #1596 open |
| P-1597 | Carried by open PR | #1597 open |
| P-1598 | Carried by open PR | #1598 open |
| P-1599 | Carried by open PR | #1599 open |
| P-1600 | Audit PASS - waiting merge | #1591 #1600 open |
| P-1601 | Carried by open PR | #1600 open |
| P-1603 | Carried by open PR | #1600 open |
| P-1604 | Carried by open PR | #1600 open |
| P-1605 | Carried by open PR | #1600 open |
| P-1606 | Carried by open PR | #1600 open |
| P-1607 | Carried by open PR | #1607 open |
| P-1608 | Carried by open PR | #1608 open |
| P-1609 | Carried by open PR | #1600 open |
| P-1610 | Carried by open PR | #1600 open |
| P-1611 | Carried by open PR | #1600 open |
| P-1612 | Done |  |
| P-1613 | Carried by open PR | #1600 open |
| P-1614 | Carried by open PR | #1600 open |
| P-1615 | Carried by open PR | #1600 open |
| P-1616 | Carried by open PR | #1600 open |
| P-1617 | Carried by open PR | #1600 open |
| P-1618 | Carried by open PR | #1600 #1618 open |
| P-1619 | Carried by open PR | #1600 open |
| P-1620 | Carried by open PR | #1620 open |
| P-1621 | Carried by open PR | #1600 open |
| P-1622 | Carried by open PR | #1622 open |
| P-1623 | Carried by open PR | #1623 open |
| P-1624 | Carried by open PR | #1600 open |
| P-1625 | Carried by open PR | #1600 open |
| P-1626 | Audit PASS - waiting merge | #1600 open |
| P-1627 | Carried by open PR | #1600 open |
| P-1628 | Carried by open PR | #1600 open |
| P-1629 | Carried by open PR | #1600 open |
| P-1630 | Carried by open PR | #1600 open |
| P-1631 | Carried by open PR | #1600 #1631 open |
| P-1632 | Carried by open PR | #1600 open |
| P-1633 | Carried by open PR | #1600 open |
| P-1634 | Carried by open PR | #1600 open |
| P-1635 | Carried by open PR | #1635 open |
| P-1636 | Carried by open PR | #1600 open |
| P-1637 | Carried by open PR | #1600 open |
| P-1638 | Carried by open PR | #1600 open |
| P-1639 | Carried by open PR | #1600 open |
| P-1640 | Carried by open PR | #1600 open |
| P-1641 | Carried by open PR | #1600 open |
| P-1642 | Done |  |
| P-1643 | Carried by open PR | #1600 open |
| P-1644 | Audit PASS - waiting merge | #1644 open |
| P-1645 | Audit PASS - waiting merge | #1600 open |
| P-1646 | Audit PASS - waiting merge | #1600 open |
| P-1647 | Carried by open PR | #1600 open |
| P-1648 | Carried by open PR | #1600 open |
| P-1649 | In progress |  |
| P-1650 | Audit PASS - waiting merge | #1650 open |
| P-1651 | Carried by open PR | #1600 open |
| P-1652 | Audit PASS - waiting merge | #1600 open |
| P-1653 | Carried by open PR | #1600 open |
| P-1654 | Audit PASS - waiting merge | #1600 open |
| P-1655 | Carried by open PR | #1600 open |
| P-1656 | Audit PASS - waiting merge | #1600 open |
| P-1657 | Audit PASS - waiting merge | #1600 open |
| P-1658 | Audit PASS - waiting merge | #1600 open |
| P-1659 | Done |  |
| P-1660 | Audit PASS - waiting merge | #1600 open |
| P-1661 | Audit PASS - waiting merge | #1600 open |
| P-1662 | Done |  |
| P-1663 | Done |  |
| P-1664 | Audit PASS - waiting merge | #1600 open |
| P-1665 | Carried by open PR | #1600 open |
| P-1666 | Carried by open PR | #2090 open |
| P-1667 | Done |  |
| P-1668 | Carried by open PR | #1600 open |
| P-1669 | Carried by open PR | #1669 open |
| P-1670 | Carried by open PR | #1670 open |
| P-1671 | Carried by open PR | #1671 open |
| P-1672 | Carried by open PR | #1672 open |
| P-1673 | Carried by open PR | #1600 open |
| P-1674 | Carried by open PR | #1600 #1674 open |
| P-1675 | Audit PASS - waiting merge | #1600 open |
| P-1676 | Audit PASS - waiting merge | #1600 open |
| P-1678 | Carried by open PR | #1600 open |
| P-1680 | Carried by open PR | #1680 open |
| P-1681 | Carried by open PR | #1600 open |
| P-1682 | Carried by open PR | #1600 open |
| P-1683 | Audit PASS - waiting merge | #1600 open |
| P-1684 | Audit PASS - waiting merge | #1840 open |
| P-1685 | Done |  |
| P-1686 | Carried by open PR | #1600 open |
| P-1687 | Audit PASS - waiting merge | #1600 open |
| P-1688 | Audit PASS - waiting merge | #1600 open |
| P-1689 | Audit PASS - waiting merge | #1600 open |
| P-1690 | Audit PASS - waiting merge | #1600 open |
| P-1692 | Carried by open PR | #1692 open |
| P-1693 | Carried by open PR | #1693 open |
| P-1694 | Audit PASS - waiting merge | #1600 open |
| P-1698 | Audit PASS - waiting merge | #1698 open |
| P-1700 | Carried by open PR | #1700 open |
| P-1701 | Audit PASS - waiting merge | #1701 open |
| P-1702 | Carried by open PR | #1702 open |
| P-1703 | Audit PASS - waiting merge | #1703 open |
| P-1704 | Audit PASS - waiting merge | #1704 open |
| P-1705 | Carried by open PR | #1705 open |
| P-1706 | Carried by open PR | #1706 open |
| P-1707 | Carried by open PR | #1707 open |
| P-1708 | Carried by open PR | #1708 open |
| P-1709 | Audit PASS - waiting merge | #1703 open |
| P-1710 | Carried by open PR | #1710 open |
| P-1711 | Carried by open PR | #1711 open |
| P-1712 | Carried by open PR | #1712 open |
| P-1713 | Audit PASS - waiting merge | #1300 open |
| P-1714 | Audit PASS - waiting merge | #1714 open |
| P-1715 | Audit PASS - waiting merge | #1715 open |
| P-1716 | Audit PASS - waiting merge | #1716 open |
| P-1717 | Audit PASS - waiting merge | #1717 open |
| P-1718 | Carried by open PR | #1700 #1710 #1767 open |
| P-1719 | Carried by open PR | #1719 open |
| P-1720 | Carried by open PR | #1720 open |
| P-1721 | Carried by open PR | #1721 open |
| P-1722 | Audit PASS - waiting merge | #1722 open |
| P-1723 | Carried by open PR | #1723 open |
| P-1724 | Carried by open PR | #3517 open |
| P-1725 | Carried by open PR | #3519 open |
| P-1726 | Carried by open PR | #1726 open |
| P-1727 | Audit PASS - waiting merge | #1717 open |
| P-1728 | Carried by open PR | #1728 open |
| P-1729 | Carried by open PR | #1729 open |
| P-1730 | Carried by open PR | #1730 open |
| P-1731 | Audit PASS - waiting merge | #1731 open |
| P-1732 | Carried by open PR | #1732 open |
| P-1733 | Carried by open PR | #1733 open |
| P-1734 | Carried by open PR | #1734 open |
| P-1735 | Carried by open PR | #1735 open |
| P-1736 | Audit PASS - waiting merge | #1736 open |
| P-1737 | Carried by open PR | #1737 open |
| P-1738 | Carried by open PR | #1738 open |
| P-1739 | Audit PASS - waiting merge | #1739 open |
| P-1740 | Carried by open PR | #1740 open |
| P-1741 | Carried by open PR | #1741 open |
| P-1742 | Carried by open PR | #1742 open |
| P-1743 | Carried by open PR | #1743 open |
| P-1744 | Carried by open PR | #1744 open |
| P-1745 | Carried by open PR | #1745 open |
| P-1746 | Carried by open PR | #1746 open |
| P-1747 | Carried by open PR | #1747 open |
| P-1748 | Done |  |
| P-1749 | Carried by open PR | #1749 open |
| P-1750 | Carried by open PR | #1750 open |
| P-1751 | Done |  |
| P-1752 | Audit PASS - waiting merge | #1752 open |
| P-1753 | Carried by open PR | #1753 open |
| P-1754 | Carried by open PR | #1754 open |
| P-1755 | Carried by open PR | #1755 open |
| P-1756 | Carried by open PR | #1756 open |
| P-1757 | Carried by open PR | #1757 open |
| P-1758 | Done |  |
| P-1759 | Carried by open PR | #1759 open |
| P-1760 | Carried by open PR | #1760 open |
| P-1761 | Done |  |
| P-1762 | Carried by open PR | #1762 open |
| P-1763 | Audit PASS - waiting merge | #1763 open |
| P-1764 | Carried by open PR | #1764 open |
| P-1765 | Audit PASS - waiting merge | #1765 open |
| P-1766 | Carried by open PR | #1766 open |
| P-1767 | Audit PASS - waiting merge | #1767 open |
| P-1768 | Carried by open PR | #1768 open |
| P-1769 | Carried by open PR | #1769 open |
| P-1770 | Audit PASS - waiting merge | #1770 open |
| P-1771 | Audit PASS - waiting merge | #1770 open |
| P-1772 | Audit PASS - waiting merge | #1770 #1772 open |
| P-1773 | Carried by open PR | #1773 open |
| P-1774 | Carried by open PR | #1770 open |
| P-1775 | Carried by open PR | #1775 open |
| P-1776 | Carried by open PR | #1776 open |
| P-1777 | Carried by open PR | #1777 open |
| P-1778 | Carried by open PR | #1770 open |
| P-1779 | Carried by open PR | #1770 open |
| P-1780 | Done |  |
| P-1781 | Carried by open PR | #1781 open |
| P-1789 | Carried by open PR | #1789 open |
| P-1790 | Audit PASS - waiting merge | #1790 open |
| P-1791 | Audit PASS - waiting merge | #1791 open |
| P-1792 | Audit PASS - waiting merge | #1792 open |
| P-1793 | Audit PASS - waiting merge | #1793 open |
| P-1794 | Carried by open PR | #1794 open |
| P-18 | Done |  |
| P-1800 | Audit PASS - waiting merge | #1800 open |
| P-1801 | Carried by open PR | #1800 open |
| P-1802 | Carried by open PR | #1800 open |
| P-1803 | Carried by open PR | #1803 open |
| P-1804 | Carried by open PR | #1804 open |
| P-1805 | Done |  |
| P-1807 | Carried by open PR | #1807 open |
| P-1808 | Carried by open PR | #1808 open |
| P-1809 | Carried by open PR | #1809 open |
| P-1810 | Carried by open PR | #3012 open |
| P-1811 | Carried by open PR | #1811 open |
| P-1812 | Carried by open PR | #1812 open |
| P-1813 | Carried by open PR | #1813 open |
| P-1814 | Carried by open PR | #1814 open |
| P-1815 | Carried by open PR | #1800 open |
| P-1816 | In progress |  |
| P-1817 | Carried by open PR | #1817 open |
| P-1818 | Carried by open PR | #1800 open |
| P-1819 | Carried by open PR | #1800 open |
| P-1820 | Carried by open PR | #1800 open |
| P-1821 | Carried by open PR | #1800 open |
| P-1822 | Carried by open PR | #1822 open |
| P-1823 | Carried by open PR | #1800 open |
| P-1824 | Carried by open PR | #1800 open |
| P-1825 | Carried by open PR | #1800 open |
| P-1826 | Carried by open PR | #1826 open |
| P-1827 | Audit PASS - waiting merge | #1827 open |
| P-1828 | Audit PASS - waiting merge | #1800 open |
| P-1829 | Carried by open PR | #1800 open |
| P-1830 | Carried by open PR | #1830 open |
| P-1831 | Carried by open PR | #1800 #1831 open |
| P-1832 | Audit PASS - waiting merge | #1832 open |
| P-1833 | Carried by open PR | #1800 open |
| P-1834 | Carried by open PR | #1834 open |
| P-1835 | In progress |  |
| P-1836 | Carried by open PR | #1800 #1836 open |
| P-1837 | Carried by open PR | #1800 #1837 open |
| P-1838 | In progress |  |
| P-1839 | In progress |  |
| P-1840 | Carried by open PR | #1840 #1800 #1684 #1698 #1767 open |
| P-1841 | In progress |  |
| P-1842 | In progress |  |
| P-1843 | In progress |  |
| P-1844 | In progress |  |
| P-1845 | In progress |  |
| P-1846 | In progress |  |
| P-1847 | In progress |  |
| P-1848 | Carried by open PR | #1800 #1848 open |
| P-1849 | Closed - carried, awaiting merge |  |
| P-1850 | Carried by open PR | #1800 #1850 open |
| P-1851 | In progress |  |
| P-1852 | In progress |  |
| P-1853 | Carried by open PR | #1800 #1853 open |
| P-1854 | In progress |  |
| P-1855 | In progress |  |
| P-1857 | Audit PASS - waiting merge |  |
| P-1860 | In progress |  |
| P-1861 | In progress |  |
| P-1862 | In progress |  |
| P-1863 | In progress |  |
| P-1864 | In progress |  |
| P-1865 | In progress |  |
| P-1866 | In progress |  |
| P-1868 | In progress |  |
| P-1869 | Audit PASS - waiting merge |  |
| P-1870 | Carried by open PR | #1870 open |
| P-1871 | Carried by open PR | #1800 #1871 #1684 open |
| P-1872 | Closed - carried, awaiting merge |  |
| P-1873 | Audit PASS - waiting merge |  |
| P-1874 | In progress |  |
| P-1875 | Carried by open PR |  |
| P-1876 | Carried by open PR | #1800 #1876 open |
| P-1877 | Carried by open PR |  |
| P-1878 | In progress |  |
| P-1879 | Carried by open PR | #1879 open |
| P-1880 | Carried by open PR | #907 #1800 #1880 open |
| P-1882 | In progress |  |
| P-1884 | In progress |  |
| P-1885 | In progress |  |
| P-1886 | In progress |  |
| P-1887 | Carried by open PR | #1800 #1887 open |
| P-1888 | Carried by open PR | #1888 open |
| P-1889 | Done |  |
| P-1890 | Carried by open PR | #1890 open |
| P-1891 | In progress |  |
| P-1892 | In progress |  |
| P-1893 | In progress |  |
| P-1894 | In progress |  |
| P-1895 | In progress |  |
| P-1896 | Carried by open PR | #1800 #1896 open |
| P-1897 | Carried by open PR | #1800 #1897 open |
| P-1898 | Done |  |
| P-1899 | In progress |  |
| P-1900 | Duplicate (see canonical row) |  |
| P-1901 | In progress |  |
| P-1906 | In progress |  |
| P-1907 | In progress |  |
| P-1908 | In progress |  |
| P-1909 | In progress |  |
| P-1912 | In progress |  |
| P-1913 | In progress |  |
| P-1914 | In progress |  |
| P-1915 | In progress |  |
| P-1916 | In progress |  |
| P-1917 | Duplicate (see canonical row) |  |
| P-1918 | In progress |  |
| P-1919 | Carried by open PR | #1919 open |
| P-1920 | In progress |  |
| P-1921 | In progress |  |
| P-1922 | In progress |  |
| P-1923 | In progress |  |
| P-1927 | Carried by open PR |  |
| P-1931 | In progress |  |
| P-1933 | In progress |  |
| P-1934 | In progress |  |
| P-1936 | In progress |  |
| P-1939 | Carried by open PR | #1939 #536 #578 #581 #452 open |
| P-1940 | In progress |  |
| P-1941 | In progress |  |
| P-1942 | In progress |  |
| P-1948 | In progress |  |
| P-1949 | In progress |  |
| P-1951 | In progress |  |
| P-1952 | Audit PASS - waiting merge |  |
| P-1953 | In progress |  |
| P-1954 | In progress |  |
| P-1955 | In progress |  |
| P-1956 | In progress |  |
| P-1957 | In progress |  |
| P-1958 | In progress |  |
| P-1959 | In progress |  |
| P-1960 | In progress |  |
| P-1961 | In progress |  |
| P-1962 | Carried by open PR | #1962 open |
| P-1963 | In progress |  |
| P-1965 | In progress |  |
| P-1966 | In progress |  |
| P-1967 | In progress |  |
| P-1968 | In progress |  |
| P-1969 | In progress |  |
| P-1970 | In progress |  |
| P-1971 | In progress |  |
| P-1972 | Carried by open PR | #1972 open |
| P-1973 | In progress |  |
| P-1975 | In progress |  |
| P-1976 | In progress |  |
| P-1977 | In progress |  |
| P-1978 | In progress |  |
| P-1979 | Carried by open PR | #1979 open |
| P-1980 | Audit PASS - waiting merge |  |
| P-1981 | In progress |  |
| P-1982 | In progress |  |
| P-1984 | In progress |  |
| P-1985 | In progress |  |
| P-1986 | In progress |  |
| P-1987 | Carried by open PR | #1987 open |
| P-1988 | Done |  |
| P-1994 | Carried by open PR | #1994 open |
| P-1995 | Done |  |
| P-1996 | In progress |  |
| P-1997 | Carried by open PR | #1997 open |
| P-1998 | In progress |  |
| P-1999 | In progress |  |
| P-2000 | In progress |  |
| P-2001 | In progress |  |
| P-2003 | Closed - carried, awaiting merge |  |
| P-2004 | Done |  |
| P-2005 | Carried by open PR | #2005 open |
| P-2006 | In progress |  |
| P-2007 | Carried by open PR | #2007 #2005 open |
| P-2008 | In progress |  |
| P-2009 | In progress |  |
| P-2010 | In progress |  |
| P-2011 | Carried by open PR | #2011 open |
| P-2012 | In progress |  |
| P-2013 | In progress |  |
| P-2014 | In progress |  |
| P-2024 | In progress |  |
| P-2025 | Carried by open PR | #2025 open |
| P-2027 | In progress |  |
| P-2028 | Carried by open PR | #2028 open |
| P-2029 | Carried by open PR | #2029 open |
| P-2030 | In progress |  |
| P-2031 | In progress |  |
| P-2032 | Carried by open PR | #2032 open |
| P-2033 | Carried by open PR | #2033 open |
| P-2034 | Carried by open PR | #2034 open |
| P-2035 | Carried by open PR | #2035 open |
| P-2036 | Carried by open PR | #2036 open |
| P-2037 | Carried by open PR | #2037 open |
| P-2038 | Carried by open PR | #2038 open |
| P-2039 | In progress |  |
| P-2040 | In progress |  |
| P-2041 | In progress |  |
| P-2042 | Carried by open PR | #2042 open |
| P-2043 | In progress |  |
| P-2044 | Carried by open PR | #2044 open |
| P-2045 | In progress |  |
| P-2046 | Carried by open PR | #2046 open |
| P-2047 | Carried by open PR | #2047 open |
| P-2048 | In progress |  |
| P-2049 | Carried by open PR | #2049 open |
| P-2050 | Carried by open PR | #2050 open |
| P-2051 | In progress |  |
| P-2052 | Done |  |
| P-2053 | Carried by open PR | #2053 open |
| P-2054 | In progress |  |
| P-2055 | In progress |  |
| P-2056 | In progress |  |
| P-2057 | In progress |  |
| P-2058 | In progress |  |
| P-2059 | Carried by open PR | #2059 #2068 #2064 open |
| P-2060 | In progress |  |
| P-2061 | Carried by open PR | #2061 open |
| P-2062 | In progress |  |
| P-2063 | In progress |  |
| P-2064 | Carried by open PR | #2064 #2068 #2059 open |
| P-2065 | Carried by open PR | #2065 open |
| P-2066 | In progress |  |
| P-2067 | In progress |  |
| P-2068 | Carried by open PR | #2068 #2059 #2064 open |
| P-2069 | In progress |  |
| P-2070 | Carried by open PR | #2070 open |
| P-2071 | In progress |  |
| P-2072 | In progress |  |
| P-2073 | In progress |  |
| P-2074 | Carried by open PR | #2074 open |
| P-2075 | In progress |  |
| P-2076 | In progress |  |
| P-2077 | In progress |  |
| P-2078 | In progress |  |
| P-2079 | In progress |  |
| P-2080 | Carried by open PR | #2080 open |
| P-2081 | Carried by open PR | #2081 open |
| P-2082 | In progress |  |
| P-2083 | In progress |  |
| P-2084 | In progress |  |
| P-2085 | In progress |  |
| P-2086 | Carried by open PR | #2086 open |
| P-2087 | Done |  |
| P-2088 | In progress |  |
| P-2089 | In progress |  |
| P-2090 | In progress |  |
| P-2091 | In progress |  |
| P-2092 | Done |  |
| P-2093 | Carried by open PR | #2093 open |
| P-2094 | Carried by open PR | #2094 open |
| P-2095 | In progress |  |
| P-2096 | Done |  |
| P-2097 | In progress |  |
| P-2098 | In progress |  |
| P-2099 | In progress |  |
| P-2100 | In progress |  |
| P-2101 | In progress |  |
| P-2102 | In progress |  |
| P-2103 | In progress |  |
| P-2104 | In progress |  |
| P-2105 | In progress |  |
| P-2106 | In progress |  |
| P-2107 | In progress |  |
| P-2108 | Carried by open PR | #2108 open |
| P-2109 | In progress |  |
| P-2110 | In progress |  |
| P-2111 | In progress |  |
| P-2112 | In progress |  |
| P-2113 | Closed - carried, awaiting merge |  |
| P-2114 | In progress |  |
| P-2115 | In progress |  |
| P-2116 | In progress |  |
| P-2117 | In progress |  |
| P-2118 | Carried by open PR | #2118 open |
| P-2119 | In progress |  |
| P-2120 | In progress |  |
| P-2121 | In progress |  |
| P-2122 | In progress |  |
| P-2123 | In progress |  |
| P-2124 | In progress |  |
| P-2125 | In progress |  |
| P-2126 | Done |  |
| P-2127 | In progress |  |
| P-2128 | Done |  |
| P-2129 | In progress |  |
| P-2130 | In progress |  |
| P-2131 | In progress |  |
| P-2132 | In progress |  |
| P-2133 | In progress |  |
| P-2134 | In progress |  |
| P-2135 | In progress |  |
| P-2136 | In progress |  |
| P-2137 | In progress |  |
| P-2138 | In progress |  |
| P-2139 | In progress |  |
| P-2140 | In progress |  |
| P-2141 | In progress |  |
| P-2142 | In progress |  |
| P-2143 | In progress |  |
| P-2144 | In progress |  |
| P-2145 | In progress |  |
| P-2146 | In progress |  |
| P-2147 | In progress |  |
| P-2148 | In progress |  |
| P-2149 | In progress |  |
| P-2150 | In progress |  |
| P-2151 | In progress |  |
| P-2152 | In progress |  |
| P-2153 | In progress |  |
| P-2154 | In progress |  |
| P-2155 | Carried by open PR | #2155 open |
| P-2156 | Carried by open PR | #1057 #2156 open |
| P-2157 | Carried by open PR | #2157 #1124 #1328 #1329 #1330 #1341 #1342 #1494 #1519 #1773 #1356 #1455 #2153 open |
| P-2158 | In progress |  |
| P-2159 | In progress |  |
| P-2160 | In progress |  |
| P-2161 | Done |  |
| P-2162 | Carried by open PR | #2162 open |
| P-2163 | Done |  |
| P-2164 | In progress |  |
| P-2165 | In progress |  |
| P-2166 | In progress |  |
| P-2167 | In progress |  |
| P-2168 | Done |  |
| P-2169 | In progress |  |
| P-2170 | Done |  |
| P-2171 | Carried by open PR | #2171 #1999 open |
| P-2172 | Carried by open PR | #2172 open |
| P-2173 | Carried by open PR | #2173 open |
| P-2174 | In progress |  |
| P-2175 | In progress |  |
| P-2176 | In progress |  |
| P-2177 | Done |  |
| P-25 | In progress |  |
| P-27 | In progress |  |
| P-382 | In progress |  |
| P-383 | Done |  |
| P-384 | Done |  |
| P-385 | Done |  |
| P-386 | Done |  |
| P-387 | Done |  |
| P-388 | In progress |  |
| P-389 | Done |  |
| P-390 | Done |  |
| P-391 | Done |  |
| P-393 | Done |  |
| P-446 | Done |  |
| P-452 | In progress |  |
| P-466 | In progress |  |
| P-498 | In progress |  |
| P-504 | In progress |  |
| P-512 | In progress |  |
| P-523 | In progress |  |
| P-531 | In progress |  |
| P-536 | In progress |  |
| P-539 | In progress |  |
| P-545 | In progress |  |
| P-548 | In progress |  |
| P-549 | In progress |  |
| P-551 | In progress |  |
| P-555 | In progress |  |
| P-558 | In progress |  |
| P-559 | In progress |  |
| P-578 | In progress |  |
| P-581 | In progress |  |
| P-585 | In progress |  |
| P-586 | In progress |  |
| P-593 | In progress |  |
| P-598 | Done |  |
| P-610 | Duplicate (see canonical row) |  |
| P-613 | Carried by open PR | #613 open |
| P-616 | Carried by open PR | #616 open |
| P-617 | In progress |  |
| P-619 | In progress |  |
| P-622 | Carried by open PR | #622 open |
| P-625 | In progress |  |
| P-626 | In progress |  |
| P-627 | In progress |  |
| P-630 | Carried by open PR | #630 open |
| P-631 | Carried by open PR | #631 open |
| P-632 | In progress |  |
| P-633 | In progress |  |
| P-645 | In progress |  |
| P-648 | Done |  |
| P-653 | In progress |  |
| P-671 | Done |  |
| P-681 | Done |  |
| P-690 | In progress |  |
| P-691 | Done |  |
| P-698 | In progress |  |
| P-701 | In progress |  |
| P-708 | In progress |  |
| P-714 | In progress |  |
| P-723 | In progress |  |
| P-723-SETTINGS | Duplicate (see canonical row) |  |
| P-725 | In progress |  |
| P-735 | In progress |  |
| P-738 | Done |  |
| P-749 | In progress |  |
| P-750 | Done |  |
| P-751 | Done |  |
| P-753 | Done |  |
| P-759 | In progress |  |
| P-760 | In progress |  |
| P-761 | Done |  |
| P-765 | In progress |  |
| P-766 | In progress |  |
| P-770 | In progress |  |
| P-771 | In progress |  |
| P-774 | Done |  |
| P-777 | Audit PASS - waiting merge |  |
| P-779 | In progress |  |
| P-784 | Done |  |
| P-787 | In progress |  |
| P-788 | In progress |  |
| P-791 | Done |  |
| P-794 | In progress |  |
| P-795 | In progress |  |
| P-797 | In progress |  |
| P-801 | In progress |  |
| P-802 | In progress |  |
| P-804 | In progress |  |
| P-805 | In progress |  |
| P-806 | In progress |  |
| P-807 | In progress |  |
| P-808 | In progress |  |
| P-810 | Carried by open PR | #810 open |
| P-811 | Done |  |
| P-813 | Carried by open PR | #813 open |
| P-816 | Duplicate (see canonical row) |  |
| P-817 | In progress |  |
| P-819 | Duplicate (see canonical row) |  |
| P-821 | In progress |  |
| P-822 | In progress |  |
| P-823 | Done |  |
| P-824 | In progress |  |
| P-825 | In progress |  |
| P-826 | In progress |  |
| P-827 | In progress |  |
| P-829 | In progress |  |
| P-833 | In progress |  |
| P-838 | In progress |  |
| P-840 | In progress |  |
| P-841 | In progress |  |
| P-843 | In progress |  |
| P-845 | In progress |  |
| P-846 | In progress |  |
| P-847 | In progress |  |
| P-848 | In progress |  |
| P-849 | In progress |  |
| P-850 | In progress |  |
| P-853 | In progress |  |
| P-855 | In progress |  |
| P-858 | Carried by open PR | #858 open |
| P-861 | Duplicate (see canonical row) |  |
| P-868 | Duplicate (see canonical row) |  |
| P-872 | Done |  |
| P-874 | In progress |  |
| P-875 | Closed - carried, awaiting merge |  |
| P-876 | In progress |  |
| P-881 | In progress |  |
| P-883 | In progress |  |
| P-884 | Duplicate (see canonical row) |  |
| P-886 | In progress |  |
| P-891 | In progress |  |
| P-892 | Done |  |
| P-893 | In progress |  |
| P-896 | Carried by open PR | #896 open |
| P-897 | In progress |  |
| P-898 | In progress |  |
| P-901 | In progress |  |
| P-903 | In progress |  |
| P-905 | In progress |  |
| P-906 | In progress |  |
| P-907 | In progress |  |
| P-909 | Done |  |
| P-910 | In progress |  |
| P-912 | In progress |  |
| P-919 | In progress |  |
| P-920 | In progress |  |
| P-922 | In progress |  |
| P-925 | Audit PASS - waiting merge |  |
| P-926 | In progress |  |
| P-928 | In progress |  |
| P-929 | In progress |  |
| P-930 | In progress |  |
| P-932 | In progress |  |
| P-936 | In progress |  |
| P-938 | In progress |  |
| P-941 | In progress |  |
| P-942 | In progress |  |
| P-943 | In progress |  |
| P-945 | In progress |  |
| P-946 | In progress |  |
| P-950 | In progress |  |
| P-952 | Carried by open PR | #962 open |
| P-955 | In progress |  |
| P-957 | In progress |  |
| P-959 | In progress |  |
| P-961 | In progress |  |
| P-962 | In progress |  |
| P-964 | In progress |  |
| P-965 | In progress |  |
| P-966 | In progress |  |
| P-967 | Done |  |
| P-968 | In progress |  |
| P-969 | In progress |  |
| P-970 | In progress |  |
| P-971 | In progress |  |
| P-972 | In progress |  |
| P-974 | In progress |  |
| P-975 | In progress |  |
| P-976 | In progress |  |
| P-977 | In progress |  |
| P-978 | In progress |  |
| P-979 | In progress |  |
| P-980 | In progress |  |
| P-981 | In progress |  |
| P-982 | In progress |  |
| P-983 | In progress |  |
| P-984 | In progress |  |
| P-985 | In progress |  |
| P-987 | In progress |  |
| P-988 | Done |  |
| P-989 | In progress |  |
| P-990 | In progress |  |
| P-991 | In progress |  |
| P-992 | In progress |  |
| P-993 | In progress |  |
| P-996 | Audit PASS - waiting merge |  |
| P-997 | In progress |  |
| P-999 | Carried by open PR | #999 #1143 #1177 #1267 open |
| P-H1 | In progress |  |
| P-H2 | In progress |  |
| P-H3 | In progress |  |
| P-H4 | In progress |  |
| P-H5 | In progress |  |
| P-M1 | In progress |  |
| P-M10 | In progress |  |
| P-M11 | In progress |  |
| P-M12 | In progress |  |
| P-M13 | In progress |  |
| P-M14 | In progress |  |
| P-M15 | In progress |  |
| P-M16 | In progress |  |
| P-M17 | In progress |  |
| P-M18 | In progress |  |
| P-M19 | In progress |  |
| P-M2 | Done |  |
| P-M3 | In progress |  |
| P-M4 | In progress |  |
| P-M5 | In progress |  |
| P-M6 | In progress |  |
| P-M7 | In progress |  |
| P-M8 | Done |  |
| P-M9 | In progress |  |
| P1263-UNBUILT | In progress |  |
| P18-RESOLVER-WIRING | In progress |  |
| P27-MIG-4125-PR-2954 | In progress |  |
| P27-MIG-4159-PR-3455 | In progress |  |
| P27-MIG-5071-PR-3358 | In progress |  |
| P27-MIG-7221-PR-3345 | In progress |  |
| P27-MIG-7223-PR-3364 | In progress |  |
| P27-MIG-7230-PR-3334 | In progress |  |
| P27-MIG-7230-PR-3366 | In progress |  |
| P27-MIG-7231-PR-3336 | In progress |  |
| P27-MIG-8037-PR-3377 | In progress |  |
| P27-MIG-8037-PR-3384 | In progress |  |
| P27-MIG-8040-PR-3426 | In progress |  |
| P27-MIG-8081-PR-3440 | In progress |  |
| P27-MIRROR-3113 | In progress |  |
| P27-MIRROR-3136 | Closed - carried, awaiting merge |  |
| PACKAGE-C-MAP | In progress | #3713 open |
| PACKAGE-F-MAP | In progress |  |
| PB-596 | Carried by open PR | #1603 open |
| PEND-1825-1852 | In progress |  |
| PERMIT-EXPIRING-DAYS-SETTING | In progress |  |
| PIN-1 | In progress |  |
| PIN-2 | In progress |  |
| PIN-3 | In progress |  |
| PIN-4 | In progress |  |
| PIN-5 | In progress |  |
| PIN-6 | Done |  |
| PIN-7 | Carried by open PR | #1728 open |
| PLAN-CARRIED-20261209 | In progress |  |
| PLAN-REPO-CLEANUP | In progress |  |
| PLAN-REPO-DOCS-REFRESH | In progress |  |
| PLAN-STAGE-DOCS-REVIEW | Audit PASS - waiting merge |  |
| PP-1 | In progress |  |
| PP-2 | In progress |  |
| PR-1001 | Audit PASS - waiting merge |  |
| PR-1002 | Audit PASS - waiting merge |  |
| PR-1003 | Duplicate (see canonical row) |  |
| PR-1004 | Audit PASS - waiting merge |  |
| PR-1006 | Audit PASS - waiting merge |  |
| PR-1007 | Audit PASS - waiting merge |  |
| PR-1009 | Carried by open PR | #1009 open |
| PR-1012 | Audit PASS - waiting merge |  |
| PR-1013 | Audit PASS - waiting merge |  |
| PR-1014 | Audit PASS - waiting merge |  |
| PR-1015 | Audit PASS - waiting merge |  |
| PR-1017 | Audit PASS - waiting merge |  |
| PR-1018 | Audit PASS - waiting merge |  |
| PR-1020 | Audit PASS - waiting merge |  |
| PR-1022 | In progress |  |
| PR-1023 | Audit PASS - waiting merge |  |
| PR-1024 | Audit PASS - waiting merge |  |
| PR-1025 | Audit PASS - waiting merge |  |
| PR-1027 | Carried by open PR | #1027 open |
| PR-1030 | Audit PASS - waiting merge |  |
| PR-1031 | Audit PASS - waiting merge |  |
| PR-1034 | Audit PASS - waiting merge |  |
| PR-1035 | Audit PASS - waiting merge |  |
| PR-1036 | Audit PASS - waiting merge |  |
| PR-1037 | Audit PASS - waiting merge |  |
| PR-1039 | Audit PASS - waiting merge |  |
| PR-1040 | Audit PASS - waiting merge |  |
| PR-1041 | Audit PASS - waiting merge |  |
| PR-1042 | In progress - audit fix | #1042 open |
| PR-1043 | Audit PASS - waiting merge |  |
| PR-1044 | Audit PASS - waiting merge |  |
| PR-1045 | Audit PASS - waiting merge |  |
| PR-1046 | Audit PASS - waiting merge |  |
| PR-1047 | Audit PASS - waiting merge |  |
| PR-1048 | Audit PASS - waiting merge |  |
| PR-1050 | Audit PASS - waiting merge |  |
| PR-1053 | Done |  |
| PR-1057 | Audit PASS - waiting merge |  |
| PR-1058 | Audit PASS - waiting merge |  |
| PR-1060 | Audit PASS - waiting merge |  |
| PR-1061 | Carried by open PR | #1061 open |
| PR-1064 | Done |  |
| PR-1065 | Audit PASS - waiting merge |  |
| PR-1067 | Audit PASS - waiting merge |  |
| PR-1070 | Carried by open PR | #1070 open |
| PR-1072 | Done |  |
| PR-1078 | Audit PASS - waiting merge |  |
| PR-1080 | Duplicate (see canonical row) |  |
| PR-1084 | Audit PASS - waiting merge |  |
| PR-1085 | Superseded |  |
| PR-1086 | Audit PASS - waiting merge |  |
| PR-1087 | Audit PASS - waiting merge |  |
| PR-1088 | Audit PASS - waiting merge |  |
| PR-1089 | Audit PASS - waiting merge |  |
| PR-1090 | Audit PASS - waiting merge |  |
| PR-1091 | Audit PASS - waiting merge |  |
| PR-1092 | Audit PASS - waiting merge |  |
| PR-1093 | Audit PASS - waiting merge |  |
| PR-1094 | Carried by open PR | #1094 open |
| PR-1095 | Audit PASS - waiting merge |  |
| PR-1096 | Audit PASS - waiting merge |  |
| PR-1097 | Audit PASS - waiting merge |  |
| PR-1098 | Audit PASS - waiting merge |  |
| PR-1100 | In progress - needs audit |  |
| PR-1101 | In progress - needs audit |  |
| PR-1102 | Audit PASS - waiting merge |  |
| PR-1103 | Audit PASS - waiting merge |  |
| PR-1105 | Audit PASS - waiting merge |  |
| PR-1109 | Audit PASS - waiting merge |  |
| PR-1113 | Carried by open PR | #1113 open |
| PR-1114 | Done |  |
| PR-1115 | Audit PASS - waiting merge |  |
| PR-1118 | Audit PASS - waiting merge |  |
| PR-1120 | Duplicate (see canonical row) |  |
| PR-1121 | Audit PASS - waiting merge |  |
| PR-1123 | Done |  |
| PR-1124 | Duplicate (see canonical row) |  |
| PR-1125 | Audit PASS - waiting merge |  |
| PR-1126 | Audit PASS - waiting merge |  |
| PR-1127 | Audit PASS - waiting merge |  |
| PR-1128 | Audit PASS - waiting merge |  |
| PR-1129 | Audit PASS - waiting merge |  |
| PR-1130 | In progress - needs audit |  |
| PR-1131 | In progress - needs audit |  |
| PR-1132 | In progress - needs audit |  |
| PR-1133 | In progress - needs audit |  |
| PR-1134 | Done |  |
| PR-1139 | Audit PASS - waiting merge |  |
| PR-1142 | Audit PASS - waiting merge |  |
| PR-1145 | In progress - needs audit |  |
| PR-1148 | Audit PASS - waiting merge |  |
| PR-1150 | Audit PASS - waiting merge |  |
| PR-1153 | Done |  |
| PR-1155 | Audit PASS - waiting merge |  |
| PR-1156 | Audit PASS - waiting merge |  |
| PR-1158 | Audit PASS - waiting merge |  |
| PR-1160 | Audit PASS - waiting merge |  |
| PR-1161 | Audit PASS - waiting merge |  |
| PR-1163 | Audit PASS - waiting merge |  |
| PR-1165 | Audit PASS - waiting merge |  |
| PR-1168 | Duplicate (see canonical row) |  |
| PR-1173 | Audit PASS - waiting merge |  |
| PR-1174 | In progress - needs audit | #1174 open |
| PR-1175 | Duplicate (see canonical row) |  |
| PR-1182 | Audit PASS - waiting merge |  |
| PR-1184 | Audit PASS - waiting merge |  |
| PR-1185 | Duplicate (see canonical row) |  |
| PR-1186 | Audit PASS - waiting merge |  |
| PR-1188 | Audit PASS - waiting merge |  |
| PR-1189 | Audit PASS - waiting merge |  |
| PR-1190 | Audit PASS - waiting merge |  |
| PR-1191 | Audit PASS - waiting merge |  |
| PR-1198 | Duplicate (see canonical row) |  |
| PR-1199 | Audit PASS - waiting merge |  |
| PR-1201 | Audit PASS - waiting merge |  |
| PR-1202 | Audit PASS - waiting merge |  |
| PR-1205 | Audit PASS - waiting merge |  |
| PR-1207 | Carried by open PR | #1645 open |
| PR-1209 | Audit PASS - waiting merge |  |
| PR-1213 | Audit PASS - waiting merge |  |
| PR-1214 | Audit PASS - waiting merge |  |
| PR-1217 | Done |  |
| PR-1219 | Audit PASS - waiting merge |  |
| PR-1221 | Audit PASS - waiting merge |  |
| PR-1222 | Audit PASS - waiting merge |  |
| PR-1223 | Audit PASS - waiting merge |  |
| PR-1225 | Done |  |
| PR-1227 | Audit PASS - waiting merge |  |
| PR-1228 | Audit PASS - waiting merge |  |
| PR-1229 | Audit PASS - waiting merge |  |
| PR-1230 | Done |  |
| PR-1231 | Carried by open PR | #1231 open |
| PR-1232 | Audit PASS - waiting merge |  |
| PR-1237 | Carried by open PR | #1237 open |
| PR-1238 | Audit PASS - waiting merge |  |
| PR-1239 | Done |  |
| PR-1241 | Done |  |
| PR-1242 | Audit PASS - waiting merge | #1242 open |
| PR-1246 | Audit PASS - waiting merge |  |
| PR-1248 | Done |  |
| PR-1249 | Audit PASS - waiting merge |  |
| PR-1250 | Carried by open PR | #1250 open |
| PR-1254 | Done |  |
| PR-1255 | Done |  |
| PR-1256 | Audit PASS - waiting merge |  |
| PR-1257 | Audit PASS - waiting merge |  |
| PR-1258 | Done |  |
| PR-1261 | Audit PASS - waiting merge |  |
| PR-1262 | Duplicate (see canonical row) |  |
| PR-1264 | Audit PASS - waiting merge |  |
| PR-1265 | Audit PASS - waiting merge |  |
| PR-1268 | Done |  |
| PR-1272 | Carried by open PR | #1272 open |
| PR-1306 | In progress |  |
| PR-1325 | Audit PASS - waiting merge |  |
| PR-1327 | Audit PASS - waiting merge |  |
| PR-1328 | Audit PASS - waiting merge |  |
| PR-1329 | Audit PASS - waiting merge |  |
| PR-1330 | Audit PASS - waiting merge |  |
| PR-1331 | Audit PASS - waiting merge |  |
| PR-1332 | Audit PASS - waiting merge |  |
| PR-1333 | Audit PASS - waiting merge |  |
| PR-1334 | Audit PASS - waiting merge |  |
| PR-1335 | Audit PASS - waiting merge |  |
| PR-1336 | Audit PASS - waiting merge |  |
| PR-1337 | Audit PASS - waiting merge |  |
| PR-1338 | Audit PASS - waiting merge |  |
| PR-1339 | Audit PASS - waiting merge |  |
| PR-1340 | Audit PASS - waiting merge |  |
| PR-1341 | Audit PASS - waiting merge |  |
| PR-1342 | Audit PASS - waiting merge |  |
| PR-1343 | Audit PASS - waiting merge |  |
| PR-1345 | Audit PASS - waiting merge |  |
| PR-1346 | Audit PASS - waiting merge |  |
| PR-1348 | Audit PASS - waiting merge |  |
| PR-1352 | Audit PASS - waiting merge |  |
| PR-1353 | Audit PASS - waiting merge |  |
| PR-1354 | Audit PASS - waiting merge |  |
| PR-1355 | Carried by open PR | #1355 open |
| PR-1356 | Audit PASS - waiting merge |  |
| PR-1357 | Duplicate (see canonical row) |  |
| PR-1358 | Done |  |
| PR-1359 | Audit PASS - waiting merge |  |
| PR-1360 | In progress |  |
| PR-1361 | In progress |  |
| PR-1365 | Audit PASS - waiting merge |  |
| PR-1369 | Audit PASS - waiting merge |  |
| PR-1371 | Duplicate (see canonical row) |  |
| PR-1375 | In progress |  |
| PR-1380 | Audit PASS - waiting merge |  |
| PR-1384 | Carried by open PR | #1384 open |
| PR-1385 | Duplicate (see canonical row) |  |
| PR-1386 | In progress |  |
| PR-1388 | Audit PASS - waiting merge |  |
| PR-1395 | Carried by open PR | #1395 open |
| PR-1396 | Done |  |
| PR-1399 | Audit PASS - waiting merge |  |
| PR-1400 | Done |  |
| PR-1401 | Duplicate (see canonical row) |  |
| PR-1405 | Audit PASS - waiting merge |  |
| PR-1406 | Audit PASS - waiting merge |  |
| PR-1408 | Audit PASS - waiting merge |  |
| PR-1409 | Duplicate (see canonical row) |  |
| PR-1412 | Done |  |
| PR-1415 | Duplicate (see canonical row) |  |
| PR-1418 | Audit PASS - waiting merge |  |
| PR-1419 | Audit PASS - waiting merge |  |
| PR-1421 | Audit PASS - waiting merge |  |
| PR-1422 | Done |  |
| PR-1423 | Audit PASS - waiting merge |  |
| PR-1424 | Audit PASS - waiting merge |  |
| PR-1425 | Done |  |
| PR-1427 | Audit PASS - waiting merge |  |
| PR-1429 | Done |  |
| PR-1431 | Audit PASS - waiting merge |  |
| PR-1434 | Done |  |
| PR-1435 | Done |  |
| PR-1437 | Duplicate (see canonical row) |  |
| PR-1440 | Audit PASS - waiting merge |  |
| PR-1441 | In progress |  |
| PR-1442 | In progress |  |
| PR-1443 | Audit PASS - waiting merge |  |
| PR-1447 | Audit PASS - waiting merge |  |
| PR-1450 | Done |  |
| PR-1451 | Done |  |
| PR-1452 | Audit PASS - waiting merge |  |
| PR-1455 | Carried by open PR | #1455 open |
| PR-1456 | Done |  |
| PR-1458 | Audit PASS - waiting merge |  |
| PR-1459 | Carried by open PR | #2819 open |
| PR-1460 | Done |  |
| PR-1461 | Audit PASS - waiting merge |  |
| PR-1465 | Duplicate (see canonical row) |  |
| PR-1468 | Audit PASS - waiting merge |  |
| PR-1469 | Carried by open PR | #1469 open |
| PR-1470 | Carried by open PR | #1470 open |
| PR-1475 | Carried by open PR | #1475 open |
| PR-1476 | Done |  |
| PR-1478 | Audit PASS - waiting merge |  |
| PR-1480 | Audit PASS - waiting merge |  |
| PR-1483 | Carried by open PR | #2819 open |
| PR-1484 | Audit PASS - waiting merge |  |
| PR-1485 | Carried by open PR | #1485 open |
| PR-1486 | Audit PASS - waiting merge |  |
| PR-1488 | Carried by open PR | #1488 open |
| PR-1490 | Carried by open PR | #1490 open |
| PR-1491 | Carried by open PR | #2819 open |
| PR-1492 | In progress |  |
| PR-1493 | Carried by open PR | #3508 open |
| PR-1494 | Carried by open PR | #1494 open |
| PR-1497 | Carried by open PR | #1497 #1490 #1485 open |
| PR-1498 | Carried by open PR | #3715 #1503 open |
| PR-1501 | Carried by open PR | #1501 open |
| PR-1503 | Carried by open PR | #1503 open |
| PR-1511 | Duplicate (see canonical row) |  |
| PR-1512 | In progress |  |
| PR-1516 | Audit PASS - waiting merge |  |
| PR-1521 | Audit PASS - waiting merge |  |
| PR-1522 | Carried by open PR | #1522 open |
| PR-1523 | Superseded |  |
| PR-1525 | Audit PASS - waiting merge |  |
| PR-1527 | Carried by open PR | #1527 open |
| PR-1529 | Carried by open PR | #1529 open |
| PR-1530 | Duplicate (see canonical row) |  |
| PR-1531 | Carried by open PR | #1531 open |
| PR-1532 | Carried by open PR | #1532 open |
| PR-1533 | Carried by open PR | #1533 open |
| PR-1534 | Audit PASS - waiting merge |  |
| PR-1536 | Audit PASS - waiting merge |  |
| PR-1538 | Audit PASS - waiting merge |  |
| PR-1539 | Audit PASS - waiting merge |  |
| PR-1540 | Carried by open PR | #1540 open |
| PR-1541 | In progress |  |
| PR-1542 | Duplicate (see canonical row) |  |
| PR-1543 | Audit PASS - waiting merge |  |
| PR-1545 | Carried by open PR | #1545 open |
| PR-1547 | Carried by open PR | #1547 open |
| PR-1549 | In progress |  |
| PR-1550 | In progress - audit fix | #1550 open |
| PR-1551 | Audit PASS - waiting merge |  |
| PR-1552 | Audit PASS - waiting merge |  |
| PR-1553 | Audit PASS - waiting merge |  |
| PR-1554 | Audit PASS - waiting merge |  |
| PR-1555 | Audit PASS - waiting merge |  |
| PR-1556 | Carried by open PR | #1556 open |
| PR-1557 | Audit PASS - waiting merge |  |
| PR-1558 | Audit PASS - waiting merge |  |
| PR-1560 | Carried by open PR | #1560 open |
| PR-1562 | Carried by open PR | #1562 open |
| PR-1563 | Audit PASS - waiting merge |  |
| PR-1565 | Audit PASS - waiting merge |  |
| PR-1568 | Carried by open PR | #1568 open |
| PR-1569 | Duplicate (see canonical row) |  |
| PR-1571 | In progress |  |
| PR-1573 | Carried by open PR | #1573 open |
| PR-1577 | Carried by open PR | #3777 #1577 open |
| PR-1578 | Carried by open PR | #1578 open |
| PR-1579 | Duplicate (see canonical row) |  |
| PR-1580 | Carried by open PR | #1580 open |
| PR-1581 | In progress - needs audit | #1581 open |
| PR-1582 | Carried by open PR | #1582 open |
| PR-1583 | In progress |  |
| PR-1587 | Carried by open PR | #1587 open |
| PR-1588 | Audit PASS - waiting merge |  |
| PR-1589 | Audit PASS - waiting merge |  |
| PR-1590 | Audit PASS - waiting merge |  |
| PR-1591 | In progress |  |
| PR-1592 | Carried by open PR | #1592 open |
| PR-1593 | Audit PASS - waiting merge |  |
| PR-1594 | Audit PASS - waiting merge |  |
| PR-1595 | Audit PASS - waiting merge |  |
| PR-1596 | In progress - needs audit | #1596 open |
| PR-1597 | Audit PASS - waiting merge |  |
| PR-1598 | Carried by open PR | #1598 open |
| PR-160 | Done |  |
| PR-1600 | Audit PASS - waiting merge |  |
| PR-1601 | Audit PASS - waiting merge |  |
| PR-1603 | Duplicate (see canonical row) |  |
| PR-1604 | Audit PASS - waiting merge |  |
| PR-1605 | In progress - needs audit | #1605 open |
| PR-1606 | Audit PASS - waiting merge |  |
| PR-1607 | In progress - needs audit | #1607 open |
| PR-1608 | Audit PASS - waiting merge |  |
| PR-1610 | In progress |  |
| PR-1612 | Duplicate (see canonical row) |  |
| PR-1613 | Audit PASS - waiting merge |  |
| PR-1614 | Audit PASS - waiting merge |  |
| PR-1615 | Audit PASS - waiting merge |  |
| PR-1617 | Carried by open PR | #1617 open |
| PR-1618 | In progress |  |
| PR-1619 | Carried by open PR | #1619 open |
| PR-1620 | In progress - needs audit | #1620 open |
| PR-1622 | Audit PASS - waiting merge |  |
| PR-1623 | Carried by open PR | #1623 open |
| PR-1624 | Audit PASS - waiting merge |  |
| PR-1627 | Audit PASS - waiting merge |  |
| PR-1628 | Carried by open PR | #1628 open |
| PR-1630 | Audit PASS - waiting merge |  |
| PR-1631 | In progress |  |
| PR-1636 | Audit PASS - waiting merge |  |
| PR-1637 | Audit PASS - waiting merge |  |
| PR-1638 | Audit PASS - waiting merge |  |
| PR-1641 | Carried by open PR | #1641 open |
| PR-1645 | Audit PASS - waiting merge |  |
| PR-1647 | Audit PASS - waiting merge |  |
| PR-1648 | Audit PASS - waiting merge |  |
| PR-1649 | In progress |  |
| PR-1656 | Audit PASS - waiting merge |  |
| PR-1657 | Audit PASS - waiting merge |  |
| PR-1660 | Audit PASS - waiting merge |  |
| PR-1664 | In progress - needs audit | #1664 open |
| PR-1666 | Duplicate (see canonical row) |  |
| PR-1667 | Duplicate (see canonical row) |  |
| PR-1674 | In progress |  |
| PR-1675 | Audit PASS - waiting merge |  |
| PR-1676 | Audit PASS - waiting merge |  |
| PR-1679 | Done |  |
| PR-1680 | Audit PASS - waiting merge |  |
| PR-1681 | Carried by open PR | #1681 open |
| PR-1683 | Audit PASS - waiting merge |  |
| PR-1684 | Carried by open PR | #3113 #3513 #1684 open |
| PR-1685 | Duplicate (see canonical row) |  |
| PR-1691 | Done |  |
| PR-1693 | Audit PASS - waiting merge |  |
| PR-1694 | Duplicate (see canonical row) |  |
| PR-1695 | In progress |  |
| PR-1696 | In progress |  |
| PR-1697 | In progress |  |
| PR-1698 | In progress |  |
| PR-1699 | In progress |  |
| PR-1701 | Audit PASS - waiting merge |  |
| PR-1703 | Audit PASS - waiting merge |  |
| PR-1704 | Audit PASS - waiting merge |  |
| PR-1705 | Audit PASS - waiting merge |  |
| PR-1711 | In progress |  |
| PR-1712 | In progress |  |
| PR-1717 | Audit PASS - waiting merge |  |
| PR-1719 | Audit PASS - waiting merge |  |
| PR-1722 | In progress |  |
| PR-1728 | Audit PASS - waiting merge |  |
| PR-1729 | Carried by open PR | #1729 open |
| PR-1731 | Audit PASS - waiting merge |  |
| PR-1733 | Duplicate (see canonical row) |  |
| PR-1735 | Audit PASS - waiting merge |  |
| PR-1736 | Audit PASS - waiting merge |  |
| PR-1739 | Audit PASS - waiting merge |  |
| PR-1745 | Audit PASS - waiting merge |  |
| PR-1752 | Audit PASS - waiting merge |  |
| PR-1753 | Audit PASS - waiting merge |  |
| PR-1755 | Carried by open PR | #1755 open |
| PR-1757 | Duplicate (see canonical row) |  |
| PR-1758 | Audit PASS - waiting merge |  |
| PR-1761 | Audit PASS - waiting merge |  |
| PR-1764 | Carried by open PR | #1764 open |
| PR-1766 | Audit PASS - waiting merge |  |
| PR-1767 | Duplicate (see canonical row) |  |
| PR-1768 | Audit PASS - waiting merge |  |
| PR-1770 | Audit PASS - waiting merge |  |
| PR-1772 | Audit PASS - waiting merge |  |
| PR-1773 | In progress - needs audit | #1773 open |
| PR-1774 | Audit PASS - waiting merge |  |
| PR-1776 | Carried by open PR | #1776 open |
| PR-1777 | Audit PASS - waiting merge |  |
| PR-1782 | In progress |  |
| PR-1783 | In progress |  |
| PR-1784 | Audit PASS - waiting merge |  |
| PR-1785 | Audit PASS - waiting merge |  |
| PR-1786 | Audit PASS - waiting merge |  |
| PR-1787 | Audit PASS - waiting merge |  |
| PR-1788 | Audit PASS - waiting merge |  |
| PR-1789 | Audit PASS - waiting merge |  |
| PR-1795 | Audit PASS - waiting merge |  |
| PR-1796 | Audit PASS - waiting merge |  |
| PR-1797 | Audit PASS - waiting merge |  |
| PR-1798 | Audit PASS - waiting merge |  |
| PR-1799 | Audit PASS - waiting merge |  |
| PR-1800 | In progress - needs audit |  |
| PR-1801 | In progress - needs audit |  |
| PR-1802 | In progress - needs audit |  |
| PR-1804 | Audit PASS - waiting merge |  |
| PR-1805 | Duplicate (see canonical row) |  |
| PR-1806 | Done |  |
| PR-1807 | In progress - audit fix |  |
| PR-1809 | Carried by open PR | #1809 open |
| PR-1811 | In progress - audit fix |  |
| PR-1812 | Carried by open PR | #1812 open |
| PR-1816 | In progress |  |
| PR-1817 | Audit PASS - waiting merge |  |
| PR-1818 | In progress - needs audit | #1818 open |
| PR-1821 | Audit PASS - waiting merge |  |
| PR-1822 | Audit PASS - waiting merge |  |
| PR-1830 | Audit PASS - waiting merge |  |
| PR-1831 | In progress - needs audit | #919 #2234 #1831 open |
| PR-1833 | Audit PASS - waiting merge |  |
| PR-1834 | Audit PASS - waiting merge |  |
| PR-1835 | Audit PASS - waiting merge |  |
| PR-1836 | Audit PASS - waiting merge |  |
| PR-1838 | Carried by open PR | #1838 open |
| PR-1840 | In progress - needs audit |  |
| PR-1841 | Audit PASS - waiting merge |  |
| PR-1844 | Audit PASS - waiting merge |  |
| PR-1845 | Audit PASS - waiting merge |  |
| PR-1846 | In progress |  |
| PR-1847 | Carried by open PR | #1847 open |
| PR-1851 | Audit PASS - waiting merge |  |
| PR-1852 | In progress - needs audit |  |
| PR-1856 | In progress |  |
| PR-1857 | Carried by open PR | #1857 open |
| PR-1858 | In progress |  |
| PR-1859 | In progress |  |
| PR-1860 | In progress |  |
| PR-1861 | Audit PASS - waiting merge |  |
| PR-1862 | Duplicate (see canonical row) |  |
| PR-1864 | Audit PASS - waiting merge |  |
| PR-1867 | Audit PASS - waiting merge |  |
| PR-1869 | In progress - needs audit |  |
| PR-1870 | Audit PASS - waiting merge |  |
| PR-1873 | Audit PASS - waiting merge |  |
| PR-1874 | Audit PASS - waiting merge |  |
| PR-1875 | Audit PASS - waiting merge |  |
| PR-1876 | Superseded |  |
| PR-1877 | Audit PASS - waiting merge | #1877 open |
| PR-1878 | Carried by open PR | #1878 open |
| PR-1879 | Carried by open PR | #1879 open |
| PR-1881 | Audit PASS - waiting merge |  |
| PR-1882 | Audit PASS - waiting merge |  |
| PR-1883 | Done |  |
| PR-1884 | Audit PASS - waiting merge |  |
| PR-1885 | Audit PASS - waiting merge |  |
| PR-1891 | Audit PASS - waiting merge |  |
| PR-1899 | Audit PASS - waiting merge |  |
| PR-1900 | Done |  |
| PR-1901 | Carried by open PR | #1901 open |
| PR-1902 | Audit PASS - waiting merge |  |
| PR-1903 | Done |  |
| PR-1904 | Audit PASS - waiting merge | #1904 open |
| PR-1905 | In progress |  |
| PR-1906 | Audit PASS - waiting merge |  |
| PR-1908 | Carried by open PR | #1908 open |
| PR-1909 | Audit PASS - waiting merge |  |
| PR-1910 | Audit PASS - waiting merge |  |
| PR-1911 | Carried by open PR | #1911 open |
| PR-1912 | Audit PASS - waiting merge |  |
| PR-1913 | Audit PASS - waiting merge |  |
| PR-1914 | Audit PASS - waiting merge |  |
| PR-1915 | Audit PASS - waiting merge |  |
| PR-1916 | Audit PASS - waiting merge |  |
| PR-1917 | Done |  |
| PR-1918 | Duplicate (see canonical row) |  |
| PR-1919 | Audit PASS - waiting merge | #1919 open |
| PR-1920 | Duplicate (see canonical row) |  |
| PR-1921 | Audit PASS - waiting merge |  |
| PR-1922 | Audit PASS - waiting merge |  |
| PR-1923 | Carried by open PR | #1923 open |
| PR-1924 | Audit PASS - waiting merge |  |
| PR-1925 | Audit PASS - waiting merge |  |
| PR-1926 | Audit PASS - waiting merge |  |
| PR-1928 | Carried by open PR | #1928 open |
| PR-1929 | In progress |  |
| PR-1930 | Audit PASS - waiting merge |  |
| PR-1931 | Audit PASS - waiting merge |  |
| PR-1932 | Audit PASS - waiting merge |  |
| PR-1933 | Audit PASS - waiting merge |  |
| PR-1937 | In progress - needs audit | #1937 open |
| PR-1938 | In progress |  |
| PR-1940 | Carried by open PR | #1940 open |
| PR-1941 | Audit PASS - waiting merge |  |
| PR-1942 | Audit PASS - waiting merge |  |
| PR-1943 | In progress |  |
| PR-1944 | Carried by open PR | #1944 open |
| PR-1945 | In progress - needs audit |  |
| PR-1946 | Audit PASS - waiting merge |  |
| PR-1947 | Audit PASS - waiting merge |  |
| PR-1948 | Audit PASS - waiting merge |  |
| PR-1949 | Audit PASS - waiting merge |  |
| PR-1950 | Audit PASS - waiting merge |  |
| PR-1951 | Carried by open PR | #1951 open |
| PR-1952 | Audit PASS - waiting merge |  |
| PR-1953 | Audit PASS - waiting merge |  |
| PR-1954 | Audit PASS - waiting merge |  |
| PR-1957 | Carried by open PR | #2541 #1957 open |
| PR-1961 | In progress |  |
| PR-1964 | In progress |  |
| PR-1965 | Carried by open PR | #1965 open |
| PR-1969 | Audit PASS - waiting merge |  |
| PR-1970 | Audit PASS - waiting merge |  |
| PR-1971 | Audit PASS - waiting merge |  |
| PR-1972 | Carried by open PR | #1972 open |
| PR-1973 | Audit PASS - waiting merge |  |
| PR-1974 | In progress |  |
| PR-1975 | Carried by open PR | #1975 open |
| PR-1976 | Audit PASS - waiting merge |  |
| PR-1977 | Carried by open PR | #1977 open |
| PR-1978 | Audit PASS - waiting merge |  |
| PR-1982 | Audit PASS - waiting merge |  |
| PR-1983 | Audit PASS - waiting merge |  |
| PR-1985 | In progress - needs audit | #1985 open |
| PR-1987 | Carried by open PR | #1987 open |
| PR-1988 | Duplicate (see canonical row) |  |
| PR-1989 | In progress |  |
| PR-1990 | In progress |  |
| PR-1991 | In progress |  |
| PR-1992 | Audit PASS - waiting merge |  |
| PR-1993 | In progress |  |
| PR-1994 | Carried by open PR | #1994 open |
| PR-1996 | Audit PASS - waiting merge |  |
| PR-1997 | Carried by open PR | #1997 open |
| PR-1998 | In progress |  |
| PR-1999 | Audit PASS - waiting merge |  |
| PR-2000 | In progress - audit fix |  |
| PR-2001 | In progress - audit fix |  |
| PR-2002 | Audit PASS - waiting merge |  |
| PR-2006 | Duplicate (see canonical row) |  |
| PR-2009 | Carried by open PR | #2009 open |
| PR-2010 | Duplicate (see canonical row) |  |
| PR-2011 | Duplicate (see canonical row) |  |
| PR-2014 | Duplicate (see canonical row) |  |
| PR-2015 | In progress |  |
| PR-2016 | Audit PASS - waiting merge |  |
| PR-2017 | Audit PASS - waiting merge |  |
| PR-2019 | Done |  |
| PR-2020 | Audit PASS - waiting merge |  |
| PR-2021 | Carried by open PR | #2021 open |
| PR-2022 | Carried by open PR | #2022 open |
| PR-2023 | Audit PASS - waiting merge |  |
| PR-2024 | Audit PASS - waiting merge |  |
| PR-2026 | Audit PASS - waiting merge |  |
| PR-2027 | Audit PASS - waiting merge |  |
| PR-2030 | Carried by open PR | #2030 open |
| PR-2031 | Audit PASS - waiting merge |  |
| PR-2032 | Audit PASS - waiting merge |  |
| PR-2033 | In progress |  |
| PR-2034 | Audit PASS - waiting merge |  |
| PR-2035 | Duplicate (see canonical row) |  |
| PR-2036 | Audit PASS - waiting merge |  |
| PR-2037 | Audit PASS - waiting merge |  |
| PR-2038 | Audit PASS - waiting merge |  |
| PR-2039 | Carried by open PR | #2039 open |
| PR-2040 | Audit PASS - waiting merge |  |
| PR-2041 | Superseded |  |
| PR-2042 | Audit PASS - waiting merge |  |
| PR-2043 | Carried by open PR | #2043 open |
| PR-2044 | Audit PASS - waiting merge |  |
| PR-2045 | Carried by open PR | #2045 open |
| PR-2046 | In progress |  |
| PR-2047 | Audit PASS - waiting merge |  |
| PR-2048 | Audit PASS - waiting merge |  |
| PR-2049 | Audit PASS - waiting merge |  |
| PR-2050 | Audit PASS - waiting merge |  |
| PR-2051 | Carried by open PR | #2051 open |
| PR-2053 | Superseded |  |
| PR-2054 | Audit PASS - waiting merge |  |
| PR-2055 | Duplicate (see canonical row) |  |
| PR-2056 | Audit PASS - waiting merge |  |
| PR-2057 | Audit PASS - waiting merge |  |
| PR-2058 | Audit PASS - waiting merge |  |
| PR-2059 | Audit PASS - waiting merge |  |
| PR-2060 | Audit PASS - waiting merge |  |
| PR-2062 | Audit PASS - waiting merge |  |
| PR-2063 | Audit PASS - waiting merge |  |
| PR-2064 | In progress |  |
| PR-2065 | In progress |  |
| PR-2066 | Audit PASS - waiting merge |  |
| PR-2067 | Audit PASS - waiting merge |  |
| PR-2068 | In progress |  |
| PR-2069 | Carried by open PR | #2069 open |
| PR-2071 | Audit PASS - waiting merge |  |
| PR-2072 | Audit PASS - waiting merge |  |
| PR-2073 | Carried by open PR | #2073 open |
| PR-2074 | Audit PASS - waiting merge |  |
| PR-2075 | Audit PASS - waiting merge |  |
| PR-2076 | Audit PASS - waiting merge |  |
| PR-2077 | Audit PASS - waiting merge |  |
| PR-2078 | Audit PASS - waiting merge |  |
| PR-2079 | Audit PASS - waiting merge |  |
| PR-2081 | Audit PASS - waiting merge |  |
| PR-2082 | Carried by open PR | #2082 open |
| PR-2083 | Audit PASS - waiting merge |  |
| PR-2084 | Audit PASS - waiting merge |  |
| PR-2085 | Audit PASS - waiting merge |  |
| PR-2086 | Audit PASS - waiting merge |  |
| PR-2088 | Carried by open PR | #2088 open |
| PR-2090 | Audit PASS - waiting merge |  |
| PR-2091 | Audit PASS - waiting merge |  |
| PR-2093 | Carried by open PR | #2093 open |
| PR-2094 | Carried by open PR | #2094 open |
| PR-2095 | Audit PASS - waiting merge |  |
| PR-2097 | In progress - needs audit | #2097 open |
| PR-2098 | Audit PASS - waiting merge |  |
| PR-2099 | Audit PASS - waiting merge |  |
| PR-2100 | Carried by open PR | #2100 open |
| PR-2101 | Carried by open PR | #2101 open |
| PR-2102 | Audit PASS - waiting merge |  |
| PR-2103 | Audit PASS - waiting merge |  |
| PR-2104 | Audit PASS - waiting merge |  |
| PR-2105 | Audit PASS - waiting merge |  |
| PR-2106 | Audit PASS - waiting merge |  |
| PR-2107 | Superseded |  |
| PR-2108 | Carried by open PR | #2108 open |
| PR-2109 | Audit PASS - waiting merge |  |
| PR-2110 | Audit PASS - waiting merge |  |
| PR-2111 | Audit PASS - waiting merge |  |
| PR-2112 | Carried by open PR | #2112 open |
| PR-2114 | Audit PASS - waiting merge |  |
| PR-2115 | Carried by open PR | #2115 open |
| PR-2116 | Audit PASS - waiting merge |  |
| PR-2117 | Audit PASS - waiting merge |  |
| PR-2119 | In progress |  |
| PR-2121 | Carried by open PR | #2121 open |
| PR-2122 | Audit PASS - waiting merge |  |
| PR-2123 | Audit PASS - waiting merge |  |
| PR-2124 | Audit PASS - waiting merge |  |
| PR-2125 | Audit PASS - waiting merge |  |
| PR-2127 | Duplicate (see canonical row) |  |
| PR-2128 | Done |  |
| PR-2129 | Duplicate (see canonical row) |  |
| PR-213 | Done |  |
| PR-2130 | Audit PASS - waiting merge |  |
| PR-2131 | Audit PASS - waiting merge |  |
| PR-2132 | Audit PASS - waiting merge |  |
| PR-2133 | Audit PASS - waiting merge |  |
| PR-2134 | Audit PASS - waiting merge |  |
| PR-2135 | Audit PASS - waiting merge |  |
| PR-2136 | Audit PASS - waiting merge |  |
| PR-2137 | Carried by open PR | #2137 open |
| PR-2138 | Duplicate (see canonical row) |  |
| PR-2139 | In progress |  |
| PR-2140 | Audit PASS - waiting merge |  |
| PR-2141 | Duplicate (see canonical row) |  |
| PR-2143 | Audit PASS - waiting merge |  |
| PR-2144 | Audit PASS - waiting merge |  |
| PR-2145 | Carried by open PR | #2145 open |
| PR-2146 | Audit PASS - waiting merge |  |
| PR-2147 | Audit PASS - waiting merge |  |
| PR-2148 | Audit PASS - waiting merge |  |
| PR-2149 | Audit PASS - waiting merge |  |
| PR-2150 | Audit PASS - waiting merge |  |
| PR-2151 | Carried by open PR | #2151 open |
| PR-2152 | Duplicate (see canonical row) |  |
| PR-2153 | Audit PASS - waiting merge |  |
| PR-2154 | Audit PASS - waiting merge |  |
| PR-2155 | Audit PASS - waiting merge |  |
| PR-2156 | Audit PASS - waiting merge |  |
| PR-2157 | Audit PASS - waiting merge |  |
| PR-2158 | Audit PASS - waiting merge |  |
| PR-2159 | Carried by open PR | #2159 open |
| PR-216 | Done |  |
| PR-2160 | Carried by open PR | #2160 #2303 #3523 open |
| PR-2161 | Duplicate (see canonical row) |  |
| PR-2162 | Audit PASS - waiting merge |  |
| PR-2163 | Duplicate (see canonical row) |  |
| PR-2164 | Audit PASS - waiting merge |  |
| PR-2165 | Audit PASS - waiting merge |  |
| PR-2166 | Audit PASS - waiting merge |  |
| PR-2167 | Audit PASS - waiting merge |  |
| PR-2168 | Duplicate (see canonical row) |  |
| PR-2169 | Duplicate (see canonical row) |  |
| PR-217 | Done |  |
| PR-2170 | Duplicate (see canonical row) |  |
| PR-2171 | Carried by open PR | #2171 open |
| PR-2172 | Audit PASS - waiting merge |  |
| PR-2173 | Audit PASS - waiting merge |  |
| PR-2174 | Audit PASS - waiting merge |  |
| PR-2175 | Audit PASS - waiting merge |  |
| PR-2176 | Audit PASS - waiting merge |  |
| PR-2178 | Closed - carried, awaiting merge |  |
| PR-2179 | Duplicate (see canonical row) |  |
| PR-218 | Done |  |
| PR-2180 | Audit PASS - waiting merge |  |
| PR-2181 | Audit PASS - waiting merge |  |
| PR-2182 | In progress |  |
| PR-2183 | In progress |  |
| PR-2184 | Audit PASS - waiting merge |  |
| PR-2185 | In progress |  |
| PR-2186 | In progress |  |
| PR-2187 | Audit PASS - waiting merge |  |
| PR-2188 | Audit PASS - waiting merge |  |
| PR-2189 | Audit PASS - waiting merge |  |
| PR-2190 | Audit PASS - waiting merge |  |
| PR-2191 | Audit PASS - waiting merge |  |
| PR-2192 | In progress |  |
| PR-2193 | Audit PASS - waiting merge |  |
| PR-2194 | In progress |  |
| PR-2195 | Carried by open PR | #2195 #3232 open |
| PR-2196 | In progress |  |
| PR-2197 | In progress |  |
| PR-2198 | In progress |  |
| PR-2199 | Carried by open PR | #2199 #1108 #1829 #2190 open |
| PR-220 | Done |  |
| PR-2200 | Audit PASS - waiting merge |  |
| PR-2201 | In progress |  |
| PR-2202 | Audit PASS - waiting merge |  |
| PR-2203 | Audit PASS - waiting merge |  |
| PR-2204 | Audit PASS - waiting merge |  |
| PR-2205 | In progress |  |
| PR-2206 | Carried by open PR | #2206 #2190 open |
| PR-2207 | In progress |  |
| PR-2208 | In progress |  |
| PR-2209 | In progress |  |
| PR-221 | Done |  |
| PR-2210 | In progress |  |
| PR-2211 | In progress |  |
| PR-2212 | In progress |  |
| PR-2213 | Audit PASS - waiting merge |  |
| PR-2214 | In progress |  |
| PR-2215 | In progress |  |
| PR-2216 | In progress |  |
| PR-2217 | Audit PASS - waiting merge |  |
| PR-2218 | In progress |  |
| PR-2219 | In progress |  |
| PR-222 | Done |  |
| PR-2220 | In progress |  |
| PR-2221 | In progress |  |
| PR-2222 | In progress |  |
| PR-2223 | In progress |  |
| PR-2224 | In progress |  |
| PR-2225 | Audit PASS - waiting merge |  |
| PR-2226 | Audit PASS - waiting merge |  |
| PR-2227 | In progress |  |
| PR-2228 | In progress |  |
| PR-2229 | Audit PASS - waiting merge |  |
| PR-223 | Done |  |
| PR-2230 | In progress |  |
| PR-2231 | Audit PASS - waiting merge |  |
| PR-2232 | Audit PASS - waiting merge |  |
| PR-2233 | Audit PASS - waiting merge |  |
| PR-2234 | Audit PASS - waiting merge |  |
| PR-2235 | Audit PASS - waiting merge |  |
| PR-2236 | Audit PASS - waiting merge |  |
| PR-2237 | In progress |  |
| PR-2238 | In progress |  |
| PR-2239 | In progress |  |
| PR-224 | Done |  |
| PR-2240 | Audit PASS - waiting merge |  |
| PR-2241 | Audit PASS - waiting merge |  |
| PR-2242 | Audit PASS - waiting merge |  |
| PR-2243 | Audit PASS - waiting merge |  |
| PR-2244 | In progress |  |
| PR-2245 | In progress |  |
| PR-2246 | In progress |  |
| PR-2247 | In progress |  |
| PR-2248 | Audit PASS - waiting merge |  |
| PR-2249 | In progress |  |
| PR-225 | Done |  |
| PR-2250 | In progress |  |
| PR-2251 | In progress |  |
| PR-2252 | In progress |  |
| PR-2253 | In progress |  |
| PR-2254 | In progress |  |
| PR-2255 | In progress |  |
| PR-2256 | In progress |  |
| PR-2257 | In progress |  |
| PR-2258 | In progress |  |
| PR-2259 | In progress |  |
| PR-2260 | In progress |  |
| PR-2261 | In progress |  |
| PR-2262 | In progress |  |
| PR-2263 | In progress |  |
| PR-2264 | In progress |  |
| PR-2265 | In progress |  |
| PR-2266 | In progress |  |
| PR-2267 | In progress |  |
| PR-2268 | In progress |  |
| PR-2269 | In progress |  |
| PR-227 | Done |  |
| PR-2270 | In progress |  |
| PR-2271 | In progress |  |
| PR-2272 | In progress |  |
| PR-2273 | In progress |  |
| PR-2274 | In progress |  |
| PR-2275 | In progress |  |
| PR-2276 | In progress |  |
| PR-2277 | Carried by open PR | #2277 open |
| PR-2278 | Audit PASS - waiting merge |  |
| PR-2279 | In progress |  |
| PR-228 | Done |  |
| PR-2280 | Audit PASS - waiting merge |  |
| PR-2281 | In progress |  |
| PR-2282 | In progress |  |
| PR-2283 | In progress |  |
| PR-2284 | In progress |  |
| PR-2285 | In progress |  |
| PR-2286 | In progress |  |
| PR-2287 | Done |  |
| PR-2288 | In progress |  |
| PR-2289 | Audit PASS - waiting merge |  |
| PR-2290 | Audit PASS - waiting merge |  |
| PR-2291 | In progress |  |
| PR-2292 | In progress |  |
| PR-2293 | Carried by open PR | #2293 #2290 open |
| PR-2294 | In progress |  |
| PR-2295 | In progress |  |
| PR-2296 | Audit PASS - waiting merge |  |
| PR-2297 | In progress |  |
| PR-2298 | Audit PASS - waiting merge |  |
| PR-2299 | Audit PASS - waiting merge |  |
| PR-2300 | Audit PASS - waiting merge |  |
| PR-2301 | Audit PASS - waiting merge |  |
| PR-2302 | Audit PASS - waiting merge |  |
| PR-2303 | Carried by open PR | #2303 #2160 #3523 open |
| PR-2304 | Closed - carried, awaiting merge |  |
| PR-2305 | In progress |  |
| PR-2306 | Audit PASS - waiting merge |  |
| PR-2307 | Closed - carried, awaiting merge |  |
| PR-2308 | Audit PASS - waiting merge |  |
| PR-2309 | Audit PASS - waiting merge |  |
| PR-231 | Done |  |
| PR-2310 | Closed - carried, awaiting merge |  |
| PR-2311 | In progress | #1684 open |
| PR-2312 | In progress |  |
| PR-2313 | In progress |  |
| PR-2314 | Audit PASS - waiting merge |  |
| PR-2315 | In progress |  |
| PR-2316 | Carried by open PR | #2316 #919 #2234 open |
| PR-2317 | In progress |  |
| PR-2318 | In progress |  |
| PR-2319 | In progress |  |
| PR-232 | Done |  |
| PR-2320 | In progress |  |
| PR-2321 | In progress |  |
| PR-2322 | In progress |  |
| PR-2323 | In progress |  |
| PR-2324 | In progress |  |
| PR-2325 | Audit PASS - waiting merge |  |
| PR-2326 | In progress |  |
| PR-2327 | In progress |  |
| PR-2328 | In progress |  |
| PR-2329 | In progress |  |
| PR-233 | Done |  |
| PR-2330 | Audit PASS - waiting merge |  |
| PR-2331 | In progress |  |
| PR-2332 | In progress |  |
| PR-2333 | In progress |  |
| PR-2334 | In progress |  |
| PR-2335 | In progress |  |
| PR-2336 | In progress |  |
| PR-2337 | In progress |  |
| PR-2338 | In progress |  |
| PR-2339 | In progress |  |
| PR-234 | Done |  |
| PR-2340 | Audit PASS - waiting merge |  |
| PR-2341 | In progress |  |
| PR-2342 | Audit PASS - waiting merge |  |
| PR-2343 | In progress |  |
| PR-2344 | In progress |  |
| PR-2345 | In progress - needs audit | #2345 #2342 open |
| PR-2346 | Closed - carried, awaiting merge |  |
| PR-2347 | Audit PASS - waiting merge |  |
| PR-2348 | In progress |  |
| PR-2349 | In progress |  |
| PR-235 | Done |  |
| PR-2350 | Audit PASS - waiting merge |  |
| PR-2351 | Audit PASS - waiting merge |  |
| PR-2352 | In progress |  |
| PR-2353 | In progress |  |
| PR-2354 | Audit PASS - waiting merge |  |
| PR-2355 | In progress |  |
| PR-2356 | Done |  |
| PR-2357 | In progress |  |
| PR-2358 | In progress |  |
| PR-2359 | In progress |  |
| PR-236 | Done |  |
| PR-2360 | Carried by open PR | #2370 #3265 #840 open |
| PR-2361 | In progress |  |
| PR-2362 | In progress |  |
| PR-2363 | Closed - carried, awaiting merge |  |
| PR-2364 | In progress |  |
| PR-2365 | Audit PASS - waiting merge |  |
| PR-2366 | In progress |  |
| PR-2367 | Audit PASS - waiting merge |  |
| PR-2368 | Audit PASS - waiting merge |  |
| PR-2369 | Audit PASS - waiting merge |  |
| PR-237 | Done |  |
| PR-2370 | Audit PASS - waiting merge | #2370 #840 #822 open |
| PR-2371 | Carried by open PR | #2371 #1127 #1808 #1855 #1858 #1868 #1895 open |
| PR-2372 | Audit PASS - waiting merge |  |
| PR-2373 | Carried by open PR | #2373 #2849 #2991 open |
| PR-2374 | In progress |  |
| PR-2375 | In progress |  |
| PR-2376 | In progress |  |
| PR-2377 | In progress |  |
| PR-2378 | In progress |  |
| PR-2379 | Audit PASS - waiting merge |  |
| PR-2380 | In progress |  |
| PR-2381 | In progress |  |
| PR-2382 | In progress - needs audit |  |
| PR-2383 | In progress |  |
| PR-2384 | Audit PASS - waiting merge |  |
| PR-2385 | Audit PASS - waiting merge |  |
| PR-2386 | In progress |  |
| PR-2387 | In progress |  |
| PR-2388 | Audit PASS - waiting merge |  |
| PR-2389 | In progress |  |
| PR-239 | Done |  |
| PR-2390 | Audit PASS - waiting merge |  |
| PR-2391 | In progress |  |
| PR-2392 | In progress |  |
| PR-2393 | In progress |  |
| PR-2394 | In progress |  |
| PR-2395 | In progress |  |
| PR-2396 | In progress |  |
| PR-2397 | In progress |  |
| PR-2398 | In progress |  |
| PR-2399 | In progress |  |
| PR-240 | Done |  |
| PR-2400 | In progress |  |
| PR-2401 | In progress |  |
| PR-2402 | In progress |  |
| PR-2403 | In progress |  |
| PR-2404 | In progress |  |
| PR-2405 | In progress |  |
| PR-2406 | In progress |  |
| PR-2407 | Done |  |
| PR-2408 | In progress |  |
| PR-2409 | In progress |  |
| PR-241 | Done |  |
| PR-2410 | In progress |  |
| PR-2411 | Audit PASS - waiting merge |  |
| PR-2412 | Carried by open PR | #2412 open |
| PR-2413 | In progress |  |
| PR-2414 | In progress |  |
| PR-2415 | In progress |  |
| PR-2416 | In progress |  |
| PR-2417 | In progress |  |
| PR-2418 | Audit PASS - waiting merge |  |
| PR-2419 | In progress |  |
| PR-2420 | In progress |  |
| PR-2421 | Duplicate (see canonical row) |  |
| PR-2422 | In progress |  |
| PR-2423 | Audit PASS - waiting merge |  |
| PR-2424 | In progress |  |
| PR-2425 | Carried by open PR | #2425 open |
| PR-2426 | In progress |  |
| PR-2427 | In progress |  |
| PR-2428 | In progress |  |
| PR-2429 | In progress |  |
| PR-243 | Done |  |
| PR-2430 | In progress |  |
| PR-2431 | In progress |  |
| PR-2432 | In progress |  |
| PR-2433 | In progress |  |
| PR-2434 | In progress |  |
| PR-2435 | In progress |  |
| PR-2436 | In progress |  |
| PR-2437 | Audit PASS - waiting merge |  |
| PR-2438 | In progress |  |
| PR-2439 | In progress |  |
| PR-244 | Done |  |
| PR-2440 | In progress |  |
| PR-2441 | In progress |  |
| PR-2442 | In progress |  |
| PR-2443 | In progress |  |
| PR-2444 | In progress |  |
| PR-2445 | In progress |  |
| PR-2446 | In progress |  |
| PR-2447 | In progress |  |
| PR-2448 | In progress |  |
| PR-2449 | Audit PASS - waiting merge |  |
| PR-245 | Done |  |
| PR-2450 | In progress |  |
| PR-2451 | Audit PASS - waiting merge |  |
| PR-2452 | In progress |  |
| PR-2453 | In progress |  |
| PR-2454 | In progress |  |
| PR-2455 | Audit PASS - waiting merge |  |
| PR-2456 | In progress |  |
| PR-2457 | Audit PASS - waiting merge |  |
| PR-2458 | In progress |  |
| PR-2459 | In progress |  |
| PR-246 | Done |  |
| PR-2460 | In progress |  |
| PR-2461 | In progress |  |
| PR-2462 | In progress |  |
| PR-2463 | Carried by open PR | #2463 #1641 open |
| PR-2464 | In progress |  |
| PR-2465 | In progress |  |
| PR-2466 | In progress |  |
| PR-2467 | In progress |  |
| PR-2468 | In progress |  |
| PR-2469 | In progress |  |
| PR-247 | Done |  |
| PR-2470 | Audit PASS - waiting merge |  |
| PR-2471 | In progress |  |
| PR-2472 | In progress |  |
| PR-2473 | In progress |  |
| PR-2474 | Done |  |
| PR-2475 | In progress |  |
| PR-2476 | In progress |  |
| PR-2477 | In progress |  |
| PR-2478 | Audit PASS - waiting merge |  |
| PR-2479 | In progress |  |
| PR-248 | Done |  |
| PR-2480 | In progress |  |
| PR-2481 | In progress |  |
| PR-2482 | In progress |  |
| PR-2483 | In progress |  |
| PR-2484 | In progress |  |
| PR-2485 | Audit PASS - waiting merge |  |
| PR-2486 | In progress |  |
| PR-2487 | Audit PASS - waiting merge |  |
| PR-2488 | In progress |  |
| PR-2489 | In progress |  |
| PR-249 | Done |  |
| PR-2490 | In progress |  |
| PR-2491 | In progress |  |
| PR-2492 | In progress |  |
| PR-2493 | In progress |  |
| PR-2494 | In progress |  |
| PR-2495 | In progress |  |
| PR-2496 | In progress |  |
| PR-2497 | In progress |  |
| PR-2498 | In progress |  |
| PR-2499 | In progress |  |
| PR-250 | Done |  |
| PR-2500 | In progress |  |
| PR-2501 | In progress |  |
| PR-2502 | In progress |  |
| PR-2503 | In progress |  |
| PR-2504 | In progress |  |
| PR-2505 | In progress |  |
| PR-2506 | Audit PASS - waiting merge |  |
| PR-2507 | Carried by open PR | #2507 open |
| PR-2508 | In progress |  |
| PR-2509 | Audit PASS - waiting merge |  |
| PR-2510 | In progress |  |
| PR-2511 | Audit PASS - waiting merge |  |
| PR-2512 | Audit PASS - waiting merge |  |
| PR-2513 | Audit PASS - waiting merge |  |
| PR-2514 | In progress |  |
| PR-2515 | In progress - needs audit | #2515 open |
| PR-2516 | Carried by open PR | #2516 open |
| PR-2517 | In progress |  |
| PR-2518 | Carried by open PR | #2518 #2149 open |
| PR-2519 | In progress |  |
| PR-252 | Done |  |
| PR-2520 | In progress - needs audit | #2520 #1911 open |
| PR-2521 | Done |  |
| PR-2522 | Audit PASS - waiting merge |  |
| PR-2523 | In progress |  |
| PR-2524 | Audit PASS - waiting merge |  |
| PR-2525 | Audit PASS - waiting merge |  |
| PR-2526 | Carried by open PR | #2526 #2155 open |
| PR-2527 | In progress |  |
| PR-2528 | Audit PASS - waiting merge |  |
| PR-2529 | Audit PASS - waiting merge |  |
| PR-253 | Done |  |
| PR-2530 | Carried by open PR | #2530 #3667 open |
| PR-2531 | In progress |  |
| PR-2532 | Audit PASS - waiting merge |  |
| PR-2533 | In progress - needs audit |  |
| PR-2534 | Audit PASS - waiting merge |  |
| PR-2535 | In progress - audit fix | #2535 #2115 open |
| PR-2536 | Audit PASS - waiting merge |  |
| PR-2537 | Done |  |
| PR-2538 | In progress |  |
| PR-2539 | In progress |  |
| PR-254 | Done |  |
| PR-2540 | Done |  |
| PR-2541 | Audit PASS - waiting merge |  |
| PR-2542 | In progress - needs audit | #2542 #1965 open |
| PR-2543 | Audit PASS - waiting merge |  |
| PR-2544 | In progress |  |
| PR-2545 | Audit PASS - waiting merge |  |
| PR-2546 | In progress |  |
| PR-2547 | Audit PASS - waiting merge |  |
| PR-2548 | Done |  |
| PR-2549 | Audit PASS - waiting merge |  |
| PR-255 | Done |  |
| PR-2550 | Audit PASS - waiting merge |  |
| PR-2551 | Audit PASS - waiting merge |  |
| PR-2552 | Audit PASS - waiting merge |  |
| PR-2553 | In progress - needs audit | #2553 open |
| PR-2554 | Audit PASS - waiting merge |  |
| PR-2555 | Done |  |
| PR-2556 | Audit PASS - waiting merge |  |
| PR-2557 | In progress |  |
| PR-2558 | Audit PASS - waiting merge |  |
| PR-2559 | In progress |  |
| PR-256 | Done |  |
| PR-2560 | In progress |  |
| PR-2561 | In progress |  |
| PR-2562 | In progress |  |
| PR-2563 | Carried by open PR | #2493 #1979 open |
| PR-2564 | Audit PASS - waiting merge |  |
| PR-2565 | Audit PASS - waiting merge |  |
| PR-2566 | Carried by open PR | #2566 #2157 open |
| PR-2567 | Carried by open PR | #2567 #2159 open |
| PR-2568 | In progress |  |
| PR-2569 | Audit PASS - waiting merge |  |
| PR-257 | Done |  |
| PR-2570 | Carried by open PR | #2570 #2165 open |
| PR-2571 | In progress - needs audit | #2571 #1675 open |
| PR-2572 | In progress |  |
| PR-2573 | In progress |  |
| PR-2574 | In progress |  |
| PR-2575 | In progress |  |
| PR-2576 | In progress |  |
| PR-2577 | Done |  |
| PR-2578 | In progress |  |
| PR-2579 | In progress |  |
| PR-258 | Done |  |
| PR-2580 | Audit PASS - waiting merge |  |
| PR-2581 | In progress |  |
| PR-2582 | In progress |  |
| PR-2583 | In progress - needs audit |  |
| PR-2584 | Audit PASS - waiting merge |  |
| PR-2585 | Audit PASS - waiting merge |  |
| PR-2586 | Closed - carried, awaiting merge |  |
| PR-2587 | Closed - carried, awaiting merge |  |
| PR-2588 | Audit PASS - waiting merge |  |
| PR-2589 | Audit PASS - waiting merge |  |
| PR-259 | Done |  |
| PR-2590 | In progress |  |
| PR-2591 | In progress |  |
| PR-2592 | Audit PASS - waiting merge |  |
| PR-2593 | In progress |  |
| PR-2594 | In progress |  |
| PR-2595 | Closed - carried, awaiting merge |  |
| PR-2596 | Audit PASS - waiting merge |  |
| PR-2597 | In progress |  |
| PR-2598 | Audit PASS - waiting merge |  |
| PR-2599 | Closed - carried, awaiting merge |  |
| PR-2600 | In progress |  |
| PR-2601 | Closed - carried, awaiting merge |  |
| PR-2602 | Audit PASS - waiting merge |  |
| PR-2603 | Audit PASS - waiting merge |  |
| PR-2604 | Audit PASS - waiting merge |  |
| PR-2605 | Audit PASS - waiting merge |  |
| PR-2606 | Audit PASS - waiting merge |  |
| PR-2607 | Carried by open PR | #2607 #1952 #1953 open |
| PR-2608 | Audit PASS - waiting merge |  |
| PR-2609 | In progress |  |
| PR-2610 | Carried by open PR | #2610 #1999 open |
| PR-2611 | Audit PASS - waiting merge |  |
| PR-2612 | In progress |  |
| PR-2613 | Carried by open PR | #3682 open |
| PR-2614 | In progress |  |
| PR-2615 | In progress |  |
| PR-2616 | Audit PASS - waiting merge |  |
| PR-2617 | In progress |  |
| PR-2618 | Audit PASS - waiting merge |  |
| PR-2619 | Audit PASS - waiting merge |  |
| PR-262 | Done |  |
| PR-2620 | In progress |  |
| PR-2621 | Audit PASS - waiting merge |  |
| PR-2622 | In progress |  |
| PR-2623 | In progress |  |
| PR-2624 | Audit PASS - waiting merge |  |
| PR-2625 | Audit PASS - waiting merge |  |
| PR-2626 | Carried by open PR | #2626 open |
| PR-2627 | Audit PASS - waiting merge |  |
| PR-2628 | In progress |  |
| PR-2629 | In progress |  |
| PR-2630 | Audit PASS - waiting merge |  |
| PR-2631 | In progress |  |
| PR-2632 | Audit PASS - waiting merge |  |
| PR-2633 | Audit PASS - waiting merge |  |
| PR-2634 | Carried by open PR | #2634 open |
| PR-2635 | Audit PASS - waiting merge |  |
| PR-2636 | Audit PASS - waiting merge |  |
| PR-2637 | In progress |  |
| PR-2638 | Audit PASS - waiting merge |  |
| PR-2639 | Audit PASS - waiting merge |  |
| PR-264 | Done |  |
| PR-2640 | Audit PASS - waiting merge |  |
| PR-2641 | In progress |  |
| PR-2642 | Audit PASS - waiting merge |  |
| PR-2643 | In progress |  |
| PR-2644 | Carried by open PR | #2644 open |
| PR-2645 | Audit PASS - waiting merge |  |
| PR-2647 | Audit PASS - waiting merge |  |
| PR-2648 | Audit PASS - waiting merge |  |
| PR-2649 | Audit PASS - waiting merge |  |
| PR-265 | Done |  |
| PR-2650 | In progress |  |
| PR-2651 | Audit PASS - waiting merge |  |
| PR-2652 | Audit PASS - waiting merge |  |
| PR-2653 | Carried by open PR | #2653 open |
| PR-2654 | Carried by open PR | #2654 open |
| PR-2655 | In progress |  |
| PR-2656 | Audit PASS - waiting merge |  |
| PR-2657 | Carried by open PR | #2657 open |
| PR-2658 | Carried by open PR | #2658 open |
| PR-2659 | Audit PASS - waiting merge |  |
| PR-266 | Done |  |
| PR-2660 | In progress - needs audit |  |
| PR-2661 | In progress |  |
| PR-2662 | Audit PASS - waiting merge |  |
| PR-2663 | Audit PASS - waiting merge |  |
| PR-2664 | In progress |  |
| PR-2665 | Audit PASS - waiting merge |  |
| PR-2666 | In progress - needs audit | #2666 #3207 open |
| PR-2667 | In progress |  |
| PR-2668 | Carried by open PR | #2772 #3275 #2876 open |
| PR-2669 | In progress - needs audit |  |
| PR-2670 | Audit PASS - waiting merge |  |
| PR-2671 | Audit PASS - waiting merge |  |
| PR-2672 | In progress |  |
| PR-2673 | Audit PASS - waiting merge |  |
| PR-2674 | In progress |  |
| PR-2675 | Audit PASS - waiting merge |  |
| PR-2676 | Done |  |
| PR-2677 | In progress |  |
| PR-2678 | In progress |  |
| PR-2679 | Audit PASS - waiting merge |  |
| PR-2680 | Carried by open PR | #2680 #2634 open |
| PR-2681 | Audit PASS - waiting merge |  |
| PR-2682 | Carried by open PR | #2682 open |
| PR-2683 | In progress |  |
| PR-2684 | In progress |  |
| PR-2685 | Carried by open PR | #2685 #2634 #2680 open |
| PR-2686 | In progress |  |
| PR-2687 | Audit PASS - waiting merge |  |
| PR-2688 | Carried by open PR | #2688 open |
| PR-2689 | In progress |  |
| PR-2690 | Audit PASS - waiting merge |  |
| PR-2691 | Audit PASS - waiting merge |  |
| PR-2692 | In progress |  |
| PR-2693 | Done |  |
| PR-2694 | Carried by open PR | #2694 open |
| PR-2695 | Audit PASS - waiting merge |  |
| PR-2696 | Audit PASS - waiting merge |  |
| PR-2697 | In progress |  |
| PR-2698 | Audit PASS - waiting merge |  |
| PR-2699 | Audit PASS - waiting merge |  |
| PR-270 | Done |  |
| PR-2700 | In progress |  |
| PR-2701 | Audit PASS - waiting merge |  |
| PR-2702 | In progress |  |
| PR-2703 | In progress |  |
| PR-2704 | Audit PASS - waiting merge |  |
| PR-2705 | In progress |  |
| PR-2706 | In progress |  |
| PR-2707 | Audit PASS - waiting merge |  |
| PR-2708 | Audit PASS - waiting merge |  |
| PR-2709 | Audit PASS - waiting merge |  |
| PR-271 | Done |  |
| PR-2710 | In progress |  |
| PR-2711 | Audit PASS - waiting merge |  |
| PR-2712 | Audit PASS - waiting merge |  |
| PR-2713 | In progress |  |
| PR-2714 | Audit PASS - waiting merge |  |
| PR-2715 | In progress |  |
| PR-2716 | Audit PASS - waiting merge |  |
| PR-2717 | Audit PASS - waiting merge |  |
| PR-2718 | In progress |  |
| PR-2719 | In progress |  |
| PR-272 | Done |  |
| PR-2720 | Audit PASS - waiting merge |  |
| PR-2721 | In progress |  |
| PR-2722 | In progress |  |
| PR-2723 | Done |  |
| PR-2724 | Audit PASS - waiting merge |  |
| PR-2725 | In progress |  |
| PR-2726 | Audit PASS - waiting merge |  |
| PR-2727 | In progress |  |
| PR-2728 | Audit PASS - waiting merge |  |
| PR-2729 | Audit PASS - waiting merge |  |
| PR-273 | Done |  |
| PR-2730 | Audit PASS - waiting merge |  |
| PR-2731 | Audit PASS - waiting merge |  |
| PR-2732 | Carried by open PR | #2732 open |
| PR-2733 | In progress |  |
| PR-2734 | In progress |  |
| PR-2735 | Done |  |
| PR-2736 | Audit PASS - waiting merge |  |
| PR-2737 | Audit PASS - waiting merge |  |
| PR-2738 | Audit PASS - waiting merge |  |
| PR-2739 | Done |  |
| PR-274 | Done |  |
| PR-2740 | Audit PASS - waiting merge |  |
| PR-2741 | Audit PASS - waiting merge |  |
| PR-2742 | In progress |  |
| PR-2743 | Audit PASS - waiting merge |  |
| PR-2744 | Audit PASS - waiting merge |  |
| PR-2745 | In progress |  |
| PR-2746 | Audit PASS - waiting merge |  |
| PR-2747 | Audit PASS - waiting merge |  |
| PR-2748 | Audit PASS - waiting merge |  |
| PR-2749 | Audit PASS - waiting merge |  |
| PR-275 | Done |  |
| PR-2750 | Audit PASS - waiting merge |  |
| PR-2751 | Audit PASS - waiting merge |  |
| PR-2752 | In progress |  |
| PR-2753 | Audit PASS - waiting merge |  |
| PR-2754 | Audit PASS - waiting merge |  |
| PR-2755 | Carried by open PR | #2755 #2714 #2690 #2574 open |
| PR-2756 | Carried by open PR | #2756 #2714 #2690 #2574 open |
| PR-2757 | Carried by open PR | #2757 #2751 open |
| PR-2758 | Carried by open PR | #2758 #2576 #2754 open |
| PR-2759 | Carried by open PR | #2759 #2714 #2690 #2574 open |
| PR-276 | Done |  |
| PR-2760 | Done |  |
| PR-2761 | Carried by open PR | #2761 #2714 #2690 #2574 open |
| PR-2762 | Audit PASS - waiting merge |  |
| PR-2763 | Audit PASS - waiting merge |  |
| PR-2764 | Audit PASS - waiting merge |  |
| PR-2765 | Closed - carried, awaiting merge |  |
| PR-2766 | Carried by open PR | #2766 #3239 open |
| PR-2767 | Audit PASS - waiting merge |  |
| PR-2768 | Audit PASS - waiting merge |  |
| PR-2769 | In progress |  |
| PR-277 | Done |  |
| PR-2770 | Audit PASS - waiting merge |  |
| PR-2771 | Audit PASS - waiting merge |  |
| PR-2772 | In progress |  |
| PR-2773 | Audit PASS - waiting merge |  |
| PR-2774 | Audit PASS - waiting merge |  |
| PR-2775 | Audit PASS - waiting merge |  |
| PR-2776 | In progress |  |
| PR-2777 | In progress |  |
| PR-2778 | In progress |  |
| PR-2779 | In progress |  |
| PR-278 | Done |  |
| PR-2780 | Audit PASS - waiting merge |  |
| PR-2781 | Audit PASS - waiting merge |  |
| PR-2782 | In progress |  |
| PR-2783 | In progress |  |
| PR-2784 | In progress - needs audit |  |
| PR-2785 | Audit PASS - waiting merge |  |
| PR-2786 | In progress - needs audit |  |
| PR-2787 | In progress |  |
| PR-2788 | In progress |  |
| PR-2789 | In progress |  |
| PR-279 | Done |  |
| PR-2790 | In progress |  |
| PR-2791 | In progress |  |
| PR-2792 | In progress |  |
| PR-2793 | In progress |  |
| PR-2794 | Audit PASS - waiting merge |  |
| PR-2795 | In progress |  |
| PR-2796 | In progress |  |
| PR-2797 | Audit PASS - waiting merge |  |
| PR-2798 | In progress |  |
| PR-2799 | In progress |  |
| PR-280 | Done |  |
| PR-2800 | Audit PASS - waiting merge |  |
| PR-2801 | Carried by open PR | #2801 open |
| PR-2802 | Done |  |
| PR-2803 | Carried by open PR | #2803 #1461 open |
| PR-2804 | Audit PASS - waiting merge |  |
| PR-2805 | Audit PASS - waiting merge |  |
| PR-2806 | Audit PASS - waiting merge |  |
| PR-2807 | Carried by open PR | #2807 open |
| PR-2808 | Done |  |
| PR-2809 | Audit PASS - waiting merge |  |
| PR-2810 | Done |  |
| PR-2811 | Carried by open PR | #2811 open |
| PR-2812 | Carried by open PR | #2812 open |
| PR-2813 | Audit PASS - waiting merge |  |
| PR-2814 | In progress |  |
| PR-2815 | Audit PASS - waiting merge |  |
| PR-2816 | Audit PASS - waiting merge |  |
| PR-2817 | In progress |  |
| PR-2818 | Done |  |
| PR-2819 | Carried by open PR | #2819 #2939 open |
| PR-2820 | Audit PASS - waiting merge |  |
| PR-2821 | Audit PASS - waiting merge |  |
| PR-2822 | Audit PASS - waiting merge |  |
| PR-2823 | In progress |  |
| PR-2824 | Audit PASS - waiting merge |  |
| PR-2825 | Done |  |
| PR-2826 | Carried by open PR | #2826 #3295 #1118 #1222 open |
| PR-2827 | Audit PASS - waiting merge |  |
| PR-2828 | Audit PASS - waiting merge |  |
| PR-2829 | Carried by open PR | #2829 open |
| PR-283 | Done |  |
| PR-2830 | Carried by open PR | #2830 open |
| PR-2831 | Audit PASS - waiting merge |  |
| PR-2832 | Audit PASS - waiting merge |  |
| PR-2833 | Audit PASS - waiting merge |  |
| PR-2834 | Carried by open PR | #2834 open |
| PR-2835 | Audit PASS - waiting merge |  |
| PR-2836 | Carried by open PR | #2836 open |
| PR-2837 | In progress |  |
| PR-2838 | Done |  |
| PR-2839 | Done |  |
| PR-284 | Done |  |
| PR-2840 | Done |  |
| PR-2841 | Done |  |
| PR-2842 | Done |  |
| PR-2843 | Done |  |
| PR-2844 | Done |  |
| PR-2845 | Done |  |
| PR-2846 | In progress |  |
| PR-2847 | Done |  |
| PR-2848 | Audit PASS - waiting merge |  |
| PR-2849 | In progress |  |
| PR-285 | Done |  |
| PR-2850 | Carried by open PR | #2850 #3241 open |
| PR-2851 | Carried by open PR | #2851 #3242 open |
| PR-2852 | Audit PASS - waiting merge |  |
| PR-2853 | Carried by open PR | #2853 open |
| PR-2854 | Carried by open PR | #2854 #3254 open |
| PR-2855 | Carried by open PR | #2855 open |
| PR-2856 | Carried by open PR | #2856 #3256 open |
| PR-2857 | Carried by open PR | #2857 open |
| PR-2858 | Carried by open PR | #2858 #3259 open |
| PR-2859 | Carried by open PR | #2859 #1684 open |
| PR-286 | Done |  |
| PR-2860 | Audit PASS - waiting merge |  |
| PR-2861 | In progress - audit fix | #2861 #3260 open |
| PR-2862 | Carried by open PR | #2862 #3261 open |
| PR-2863 | Carried by open PR | #2863 #3262 #2850 #2862 open |
| PR-2864 | Carried by open PR | #2864 #3263 #2850 #2862 open |
| PR-2865 | Carried by open PR | #2865 #3264 #2850 #2862 open |
| PR-2866 | Carried by open PR | #2866 #2850 #2862 open |
| PR-2867 | Audit PASS - waiting merge |  |
| PR-2868 | Carried by open PR | #2868 #3266 #2850 #2862 open |
| PR-2869 | Carried by open PR | #2869 #3267 #2850 #2862 open |
| PR-287 | Done |  |
| PR-2870 | Carried by open PR | #2870 #3270 #2850 #2862 open |
| PR-2871 | Carried by open PR | #2871 #3271 #2850 #2862 open |
| PR-2872 | Carried by open PR | #2872 #3272 #2850 #2862 open |
| PR-2873 | Carried by open PR | #2873 #3273 #2850 #2862 open |
| PR-2874 | Carried by open PR | #2874 #3274 #2850 #2862 open |
| PR-2875 | Carried by open PR | #2875 #2850 #2862 open |
| PR-2876 | Carried by open PR | #2876 #3275 #2850 #2862 open |
| PR-2877 | Carried by open PR | #2877 #2850 #2862 open |
| PR-2878 | In progress |  |
| PR-2879 | Done |  |
| PR-288 | Done |  |
| PR-2880 | In progress |  |
| PR-2881 | In progress |  |
| PR-2882 | In progress |  |
| PR-2883 | In progress |  |
| PR-2884 | In progress |  |
| PR-2885 | In progress |  |
| PR-2886 | Audit PASS - waiting merge |  |
| PR-2887 | Audit PASS - waiting merge |  |
| PR-2888 | Carried by open PR | #2888 open |
| PR-2889 | Duplicate (see canonical row) |  |
| PR-289 | Done |  |
| PR-2890 | Carried by open PR | #2890 #2893 open |
| PR-2891 | Audit PASS - waiting merge |  |
| PR-2892 | In progress |  |
| PR-2893 | Audit PASS - waiting merge |  |
| PR-2894 | In progress |  |
| PR-2895 | In progress |  |
| PR-2896 | Duplicate (see canonical row) |  |
| PR-2897 | Done |  |
| PR-2898 | Done |  |
| PR-2899 | Audit PASS - waiting merge |  |
| PR-2900 | Done |  |
| PR-2901 | Done |  |
| PR-2902 | Done |  |
| PR-2903 | In progress |  |
| PR-2904 | Audit PASS - waiting merge |  |
| PR-2905 | Audit PASS - waiting merge |  |
| PR-2906 | Done |  |
| PR-2907 | Audit PASS - waiting merge |  |
| PR-2908 | Audit PASS - waiting merge |  |
| PR-2909 | Audit PASS - waiting merge |  |
| PR-291 | Done |  |
| PR-2910 | Done |  |
| PR-2911 | Audit PASS - waiting merge |  |
| PR-2912 | Done |  |
| PR-2913 | Audit PASS - waiting merge |  |
| PR-2914 | In progress |  |
| PR-2915 | In progress - needs audit |  |
| PR-2916 | Carried by open PR | #2916 #3284 open |
| PR-2917 | Done |  |
| PR-2918 | Done |  |
| PR-2919 | Done |  |
| PR-292 | Done |  |
| PR-2920 | Done |  |
| PR-2921 | Done |  |
| PR-2922 | Audit PASS - waiting merge |  |
| PR-2923 | Audit PASS - waiting merge |  |
| PR-2924 | Audit PASS - waiting merge |  |
| PR-2925 | Done |  |
| PR-2926 | Carried by open PR | #2926 #2754 open |
| PR-2927 | In progress |  |
| PR-2928 | Audit PASS - waiting merge |  |
| PR-2929 | Carried by open PR | #2929 open |
| PR-293 | Done |  |
| PR-2930 | Audit PASS - waiting merge |  |
| PR-2931 | Carried by open PR | #2931 #2892 open |
| PR-2932 | Audit PASS - waiting merge |  |
| PR-2933 | Done |  |
| PR-2934 | Duplicate (see canonical row) |  |
| PR-2935 | Done |  |
| PR-2936 | Done |  |
| PR-2937 | Audit PASS - waiting merge |  |
| PR-2938 | Audit PASS - waiting merge |  |
| PR-2939 | Audit PASS - waiting merge |  |
| PR-294 | Done |  |
| PR-2940 | Audit PASS - waiting merge |  |
| PR-2941 | Duplicate (see canonical row) |  |
| PR-2942 | Duplicate (see canonical row) |  |
| PR-2943 | Duplicate (see canonical row) |  |
| PR-2944 | Closed - carried, awaiting merge |  |
| PR-2945 | Closed - carried, awaiting merge |  |
| PR-2946 | Done |  |
| PR-2947 | In progress |  |
| PR-2948 | Audit PASS - waiting merge |  |
| PR-2949 | Audit PASS - waiting merge |  |
| PR-295 | Done |  |
| PR-2950 | Carried by open PR | #2950 open |
| PR-2951 | Done |  |
| PR-2952 | In progress |  |
| PR-2953 | Audit PASS - waiting merge |  |
| PR-2954 | Audit PASS - waiting merge |  |
| PR-2955 | Carried by open PR | #2955 open |
| PR-2956 | Done |  |
| PR-2957 | Done |  |
| PR-2958 | Audit PASS - waiting merge |  |
| PR-2959 | In progress |  |
| PR-2960 | Done |  |
| PR-2961 | In progress |  |
| PR-2962 | Audit PASS - waiting merge |  |
| PR-2963 | Done |  |
| PR-2964 | Audit PASS - waiting merge |  |
| PR-2965 | Done |  |
| PR-2966 | Audit PASS - waiting merge |  |
| PR-2967 | In progress |  |
| PR-2968 | Audit PASS - waiting merge |  |
| PR-2969 | In progress |  |
| PR-297 | Done |  |
| PR-2970 | Audit PASS - waiting merge |  |
| PR-2971 | Audit PASS - waiting merge |  |
| PR-2972 | In progress |  |
| PR-2973 | In progress |  |
| PR-2974 | Done |  |
| PR-2975 | Audit PASS - waiting merge |  |
| PR-2976 | Audit PASS - waiting merge |  |
| PR-2977 | Audit PASS - waiting merge |  |
| PR-2978 | Audit PASS - waiting merge |  |
| PR-2979 | In progress |  |
| PR-2980 | Done |  |
| PR-2981 | In progress |  |
| PR-2982 | Audit PASS - waiting merge |  |
| PR-2983 | Audit PASS - waiting merge |  |
| PR-2984 | Carried by open PR | #2984 open |
| PR-2985 | Carried by open PR | #2985 open |
| PR-2986 | Carried by open PR | #2986 open |
| PR-2987 | Audit PASS - waiting merge |  |
| PR-2988 | Audit PASS - waiting merge |  |
| PR-2989 | In progress |  |
| PR-299 | Done |  |
| PR-2990 | Done |  |
| PR-2991 | In progress |  |
| PR-2992 | Audit PASS - waiting merge |  |
| PR-2993 | Audit PASS - waiting merge |  |
| PR-2994 | Audit PASS - waiting merge |  |
| PR-2995 | Carried by open PR | #2995 open |
| PR-2996 | Carried by open PR | #2996 open |
| PR-2997 | Audit PASS - waiting merge |  |
| PR-2998 | Done |  |
| PR-2999 | Carried by open PR | #2999 open |
| PR-300 | Done |  |
| PR-3000 | In progress |  |
| PR-3001 | Carried by open PR | #3001 open |
| PR-3002 | Audit PASS - waiting merge |  |
| PR-3003 | Carried by open PR | #3003 open |
| PR-3004 | Audit PASS - waiting merge |  |
| PR-3005 | Carried by open PR | #3005 #3002 open |
| PR-3006 | In progress |  |
| PR-3007 | Carried by open PR | #3007 open |
| PR-3008 | Carried by open PR | #3008 open |
| PR-3009 | Audit PASS - waiting merge |  |
| PR-301 | Done |  |
| PR-3010 | Audit PASS - waiting merge |  |
| PR-3011 | Done |  |
| PR-3012 | Carried by open PR | #3012 open |
| PR-3013 | Audit PASS - waiting merge |  |
| PR-3014 | Audit PASS - waiting merge |  |
| PR-3015 | In progress |  |
| PR-3016 | In progress - needs audit | #3016 open |
| PR-3017 | Audit PASS - waiting merge |  |
| PR-3018 | Carried by open PR | #3018 open |
| PR-3019 | Carried by open PR | #3019 #3181 open |
| PR-302 | Done |  |
| PR-3020 | Done |  |
| PR-3021 | Carried by open PR | #3021 open |
| PR-3022 | In progress - needs audit |  |
| PR-3023 | Carried by open PR | #3023 open |
| PR-3024 | In progress - needs audit |  |
| PR-3025 | In progress |  |
| PR-3026 | Audit PASS - waiting merge |  |
| PR-3027 | Audit PASS - waiting merge |  |
| PR-3028 | Audit PASS - waiting merge |  |
| PR-3029 | Audit PASS - waiting merge |  |
| PR-303 | Done |  |
| PR-3030 | Audit PASS - waiting merge |  |
| PR-3031 | Audit PASS - waiting merge |  |
| PR-3032 | Audit PASS - waiting merge |  |
| PR-3033 | Audit PASS - waiting merge |  |
| PR-3034 | Audit PASS - waiting merge |  |
| PR-3035 | Audit PASS - waiting merge |  |
| PR-3036 | Audit PASS - waiting merge |  |
| PR-3037 | Audit PASS - waiting merge |  |
| PR-3038 | Audit PASS - waiting merge |  |
| PR-3039 | Audit PASS - waiting merge |  |
| PR-304 | Done |  |
| PR-3040 | Done |  |
| PR-3041 | Audit PASS - waiting merge |  |
| PR-3042 | Audit PASS - waiting merge |  |
| PR-3043 | Audit PASS - waiting merge |  |
| PR-3044 | Audit PASS - waiting merge |  |
| PR-3045 | In progress |  |
| PR-3046 | Audit PASS - waiting merge |  |
| PR-3047 | Audit PASS - waiting merge |  |
| PR-3048 | In progress |  |
| PR-3049 | Audit PASS - waiting merge |  |
| PR-305 | Done |  |
| PR-3050 | Audit PASS - waiting merge |  |
| PR-3051 | In progress |  |
| PR-3052 | Audit PASS - waiting merge |  |
| PR-3053 | Audit PASS - waiting merge |  |
| PR-3054 | Audit PASS - waiting merge |  |
| PR-3055 | Audit PASS - waiting merge |  |
| PR-3056 | In progress - needs audit | #3056 #3053 #3057 open |
| PR-3057 | Audit PASS - waiting merge | #3057 #3053 open |
| PR-3058 | Carried by open PR | #3058 open |
| PR-3059 | Audit PASS - waiting merge |  |
| PR-306 | Done |  |
| PR-3060 | In progress |  |
| PR-3061 | In progress - audit fix |  |
| PR-3062 | Audit PASS - waiting merge |  |
| PR-3063 | Audit PASS - waiting merge |  |
| PR-3064 | Audit PASS - waiting merge |  |
| PR-3065 | Carried by open PR | #3065 open |
| PR-3066 | In progress |  |
| PR-3067 | In progress - needs audit |  |
| PR-3068 | Audit PASS - waiting merge |  |
| PR-3069 | Audit PASS - waiting merge |  |
| PR-307 | Done |  |
| PR-3070 | Audit PASS - waiting merge |  |
| PR-3071 | Audit PASS - waiting merge |  |
| PR-3072 | Audit PASS - waiting merge |  |
| PR-3073 | Audit PASS - waiting merge |  |
| PR-3074 | In progress |  |
| PR-3075 | Superseded |  |
| PR-3076 | Carried by open PR | #3076 open |
| PR-3077 | Audit PASS - waiting merge |  |
| PR-3078 | In progress |  |
| PR-3079 | Audit PASS - waiting merge |  |
| PR-308 | Done |  |
| PR-3080 | In progress |  |
| PR-3081 | Audit PASS - waiting merge |  |
| PR-3082 | Audit PASS - waiting merge |  |
| PR-3083 | In progress |  |
| PR-3084 | Carried by open PR | #3611 #3430 #3413 open |
| PR-3085 | In progress |  |
| PR-3086 | Audit PASS - waiting merge |  |
| PR-3087 | Audit PASS - waiting merge |  |
| PR-3088 | In progress |  |
| PR-3089 | Audit PASS - waiting merge |  |
| PR-309 | Done |  |
| PR-3090 | Audit PASS - waiting merge |  |
| PR-3091 | Audit PASS - waiting merge |  |
| PR-3092 | Carried by open PR | #3092 open |
| PR-3093 | Audit PASS - waiting merge |  |
| PR-3094 | Audit PASS - waiting merge |  |
| PR-3095 | Audit PASS - waiting merge |  |
| PR-3096 | Audit PASS - waiting merge |  |
| PR-3097 | Audit PASS - waiting merge |  |
| PR-3098 | Audit PASS - waiting merge |  |
| PR-3099 | In progress |  |
| PR-3100 | Audit PASS - waiting merge |  |
| PR-3101 | Audit PASS - waiting merge |  |
| PR-3102 | Audit PASS - waiting merge |  |
| PR-3103 | Audit PASS - waiting merge |  |
| PR-3104 | Audit PASS - waiting merge |  |
| PR-3105 | Carried by open PR | #3105 #2140 open |
| PR-3106 | Audit PASS - waiting merge |  |
| PR-3107 | Audit PASS - waiting merge |  |
| PR-3108 | In progress |  |
| PR-3109 | Audit PASS - waiting merge |  |
| PR-311 | Done |  |
| PR-3110 | Audit PASS - waiting merge |  |
| PR-3111 | Audit PASS - waiting merge |  |
| PR-3112 | Audit PASS - waiting merge |  |
| PR-3113 | Audit PASS - waiting merge |  |
| PR-3114 | In progress |  |
| PR-3115 | Audit PASS - waiting merge |  |
| PR-3116 | Audit PASS - waiting merge |  |
| PR-3117 | Audit PASS - waiting merge |  |
| PR-3118 | Audit PASS - waiting merge |  |
| PR-3119 | In progress - audit fix |  |
| PR-3120 | Audit PASS - waiting merge |  |
| PR-3121 | Audit PASS - waiting merge |  |
| PR-3122 | Audit PASS - waiting merge |  |
| PR-3123 | In progress |  |
| PR-3124 | Audit PASS - waiting merge |  |
| PR-3125 | Audit PASS - waiting merge |  |
| PR-3126 | In progress - audit fix | #3126 open |
| PR-3127 | Audit PASS - waiting merge |  |
| PR-3128 | Audit PASS - waiting merge |  |
| PR-3129 | Audit PASS - waiting merge |  |
| PR-313 | Done |  |
| PR-3130 | Closed - carried, awaiting merge |  |
| PR-3131 | Carried by open PR | #3131 open |
| PR-3132 | Audit PASS - waiting merge |  |
| PR-3133 | Audit PASS - waiting merge |  |
| PR-3134 | Done |  |
| PR-3135 | Audit PASS - waiting merge |  |
| PR-3136 | Closed - carried, awaiting merge |  |
| PR-3137 | Audit PASS - waiting merge |  |
| PR-3138 | Carried by open PR | #3138 #3112 #3146 open |
| PR-3139 | In progress |  |
| PR-314 | Done |  |
| PR-3140 | Audit PASS - waiting merge |  |
| PR-3141 | In progress |  |
| PR-3142 | Audit PASS - waiting merge |  |
| PR-3143 | Audit PASS - waiting merge |  |
| PR-3144 | Audit PASS - waiting merge |  |
| PR-3145 | Done |  |
| PR-3146 | Audit PASS - waiting merge |  |
| PR-3147 | Audit PASS - waiting merge |  |
| PR-3148 | In progress - needs audit |  |
| PR-3149 | Audit PASS - waiting merge |  |
| PR-315 | Done |  |
| PR-3150 | Audit PASS - waiting merge |  |
| PR-3151 | Audit PASS - waiting merge |  |
| PR-3152 | Carried by open PR | #3152 open |
| PR-3153 | In progress |  |
| PR-3154 | Audit PASS - waiting merge |  |
| PR-3155 | Audit PASS - waiting merge |  |
| PR-3156 | In progress |  |
| PR-3157 | Audit PASS - waiting merge |  |
| PR-3158 | Audit PASS - waiting merge |  |
| PR-3159 | Audit PASS - waiting merge |  |
| PR-316 | Done |  |
| PR-3160 | Audit PASS - waiting merge |  |
| PR-3161 | Audit PASS - waiting merge |  |
| PR-3162 | Audit PASS - waiting merge |  |
| PR-3163 | Audit PASS - waiting merge |  |
| PR-3164 | Audit PASS - waiting merge |  |
| PR-3165 | Audit PASS - waiting merge |  |
| PR-3166 | In progress - needs audit |  |
| PR-3167 | Audit PASS - waiting merge |  |
| PR-3168 | Audit PASS - waiting merge |  |
| PR-3169 | In progress - needs audit |  |
| PR-317 | Done |  |
| PR-3170 | Carried by open PR | #3170 open |
| PR-3171 | Audit PASS - waiting merge |  |
| PR-3172 | Audit PASS - waiting merge |  |
| PR-3173 | Audit PASS - waiting merge |  |
| PR-3174 | In progress |  |
| PR-3175 | Carried by open PR | #3175 open |
| PR-3176 | Audit PASS - waiting merge |  |
| PR-3177 | In progress |  |
| PR-3178 | Audit PASS - waiting merge |  |
| PR-3179 | Audit PASS - waiting merge |  |
| PR-318 | Done |  |
| PR-3180 | Audit PASS - waiting merge |  |
| PR-3181 | Audit PASS - waiting merge |  |
| PR-3182 | Audit PASS - waiting merge |  |
| PR-3183 | Audit PASS - waiting merge |  |
| PR-3184 | In progress |  |
| PR-3185 | Done |  |
| PR-3186 | Audit PASS - waiting merge |  |
| PR-3187 | Audit PASS - waiting merge |  |
| PR-3188 | In progress |  |
| PR-3189 | In progress |  |
| PR-319 | Done |  |
| PR-3190 | Audit PASS - waiting merge |  |
| PR-3191 | Audit PASS - waiting merge |  |
| PR-3192 | Audit PASS - waiting merge |  |
| PR-3193 | Superseded |  |
| PR-3194 | Carried by open PR | #3194 open |
| PR-3195 | In progress |  |
| PR-3196 | Audit PASS - waiting merge |  |
| PR-3197 | Audit PASS - waiting merge |  |
| PR-3198 | Duplicate (see canonical row) |  |
| PR-3199 | Audit PASS - waiting merge |  |
| PR-320 | Done |  |
| PR-3200 | In progress - audit fix |  |
| PR-3201 | Duplicate (see canonical row) |  |
| PR-3202 | Done |  |
| PR-3203 | Audit PASS - waiting merge |  |
| PR-3204 | Audit PASS - waiting merge |  |
| PR-3205 | Carried by open PR | #3205 #723 open |
| PR-3206 | Done |  |
| PR-3207 | Audit PASS - waiting merge |  |
| PR-3208 | Audit PASS - waiting merge |  |
| PR-321 | Done |  |
| PR-3210 | Audit PASS - waiting merge |  |
| PR-3212 | Carried by open PR | #3212 open |
| PR-3213 | In progress |  |
| PR-3214 | Audit PASS - waiting merge |  |
| PR-3215 | Audit PASS - waiting merge |  |
| PR-3216 | Audit PASS - waiting merge |  |
| PR-3217 | Audit PASS - waiting merge |  |
| PR-3218 | Done |  |
| PR-3219 | Audit PASS - waiting merge |  |
| PR-3220 | Audit PASS - waiting merge |  |
| PR-3221 | Audit PASS - waiting merge |  |
| PR-3222 | In progress |  |
| PR-3223 | Done |  |
| PR-3224 | Audit PASS - waiting merge |  |
| PR-3225 | Done |  |
| PR-3226 | Audit PASS - waiting merge |  |
| PR-3227 | Audit PASS - waiting merge |  |
| PR-3228 | Audit PASS - waiting merge |  |
| PR-3229 | Audit PASS - waiting merge |  |
| PR-323 | Done |  |
| PR-3230 | Audit PASS - waiting merge |  |
| PR-3231 | Audit PASS - waiting merge |  |
| PR-3232 | Audit PASS - waiting merge |  |
| PR-3233 | Audit PASS - waiting merge |  |
| PR-3234 | Audit PASS - waiting merge |  |
| PR-3235 | Audit PASS - waiting merge |  |
| PR-3236 | Audit PASS - waiting merge |  |
| PR-3237 | In progress |  |
| PR-3238 | In progress |  |
| PR-3239 | Audit PASS - waiting merge |  |
| PR-324 | Done |  |
| PR-3240 | Audit PASS - waiting merge |  |
| PR-3241 | Audit PASS - waiting merge |  |
| PR-3242 | Audit PASS - waiting merge |  |
| PR-3243 | In progress |  |
| PR-3244 | Audit PASS - waiting merge |  |
| PR-3245 | Audit PASS - waiting merge |  |
| PR-3246 | Audit PASS - waiting merge |  |
| PR-3247 | In progress - audit fix | #3247 #827 open |
| PR-3248 | In progress |  |
| PR-3249 | In progress |  |
| PR-325 | Done |  |
| PR-3250 | Audit PASS - waiting merge |  |
| PR-3251 | In progress |  |
| PR-3252 | Audit PASS - waiting merge |  |
| PR-3253 | Audit PASS - waiting merge |  |
| PR-3254 | Audit PASS - waiting merge |  |
| PR-3255 | Cancelled |  |
| PR-3256 | Audit PASS - waiting merge |  |
| PR-3257 | Cancelled |  |
| PR-3258 | Carried by open PR | #2616 open |
| PR-3259 | Audit PASS - waiting merge |  |
| PR-326 | Done |  |
| PR-3260 | In progress |  |
| PR-3261 | Audit PASS - waiting merge |  |
| PR-3262 | Carried by open PR | #3262 #2863 open |
| PR-3263 | Audit PASS - waiting merge |  |
| PR-3264 | Superseded |  |
| PR-3265 | Audit PASS - waiting merge |  |
| PR-3266 | Audit PASS - waiting merge |  |
| PR-3267 | Carried by open PR | #3267 #2869 open |
| PR-3268 | Audit PASS - waiting merge |  |
| PR-3269 | In progress |  |
| PR-327 | Done |  |
| PR-3270 | Superseded |  |
| PR-3271 | In progress |  |
| PR-3272 | In progress |  |
| PR-3273 | Audit PASS - waiting merge |  |
| PR-3274 | Audit PASS - waiting merge |  |
| PR-3275 | In progress |  |
| PR-3276 | Audit PASS - waiting merge |  |
| PR-3277 | Audit PASS - waiting merge |  |
| PR-3278 | Audit PASS - waiting merge |  |
| PR-3279 | Audit PASS - waiting merge |  |
| PR-328 | Done |  |
| PR-3280 | Audit PASS - waiting merge |  |
| PR-3281 | Carried by open PR | #3281 open |
| PR-3282 | In progress |  |
| PR-3283 | Audit PASS - waiting merge |  |
| PR-3284 | Audit PASS - waiting merge |  |
| PR-3285 | Audit PASS - waiting merge |  |
| PR-3286 | Audit PASS - waiting merge |  |
| PR-3287 | Audit PASS - waiting merge |  |
| PR-3288 | Audit PASS - waiting merge |  |
| PR-3289 | Audit PASS - waiting merge |  |
| PR-329 | Done |  |
| PR-3290 | Audit PASS - waiting merge |  |
| PR-3291 | In progress |  |
| PR-3292 | Audit PASS - waiting merge |  |
| PR-3293 | Audit PASS - waiting merge |  |
| PR-3294 | Audit PASS - waiting merge |  |
| PR-3295 | Audit PASS - waiting merge |  |
| PR-3296 | In progress - audit fix |  |
| PR-3297 | Done |  |
| PR-3298 | Audit PASS - waiting merge |  |
| PR-3299 | In progress - audit fix | #3299 open |
| PR-330 | Done |  |
| PR-3300 | Audit PASS - waiting merge |  |
| PR-3301 | Audit PASS - waiting merge |  |
| PR-3302 | Audit PASS - waiting merge |  |
| PR-3303 | Audit PASS - waiting merge |  |
| PR-3304 | Audit PASS - waiting merge |  |
| PR-3305 | Audit PASS - waiting merge |  |
| PR-3306 | Done |  |
| PR-3307 | Audit PASS - waiting merge |  |
| PR-3308 | Audit PASS - waiting merge |  |
| PR-3309 | Audit PASS - waiting merge |  |
| PR-331 | Done |  |
| PR-3310 | Audit PASS - waiting merge |  |
| PR-3311 | Done |  |
| PR-3312 | Audit PASS - waiting merge |  |
| PR-3313 | Audit PASS - waiting merge |  |
| PR-3314 | Audit PASS - waiting merge |  |
| PR-3315 | Audit PASS - waiting merge |  |
| PR-3316 | Carried by open PR | #3316 open |
| PR-3317 | Done |  |
| PR-3318 | In progress |  |
| PR-3319 | Audit PASS - waiting merge |  |
| PR-3320 | Audit PASS - waiting merge |  |
| PR-3321 | Carried by open PR | #3321 open |
| PR-3322 | Audit PASS - waiting merge |  |
| PR-3323 | Audit PASS - waiting merge |  |
| PR-3324 | Audit PASS - waiting merge |  |
| PR-3325 | In progress |  |
| PR-3326 | Audit PASS - waiting merge |  |
| PR-3327 | Audit PASS - waiting merge |  |
| PR-3328 | In progress - audit fix | #3328 open |
| PR-3329 | Audit PASS - waiting merge |  |
| PR-333 | Done |  |
| PR-3330 | Done |  |
| PR-3331 | In progress |  |
| PR-3332 | In progress |  |
| PR-3333 | Done |  |
| PR-3334 | Carried by open PR | #3334 open |
| PR-3335 | Audit PASS - waiting merge |  |
| PR-3336 | In progress |  |
| PR-3337 | Done |  |
| PR-3338 | Audit PASS - waiting merge |  |
| PR-3339 | Audit PASS - waiting merge |  |
| PR-3340 | Carried by open PR | #3340 open |
| PR-3341 | Closed - carried, awaiting merge |  |
| PR-3342 | In progress |  |
| PR-3343 | Audit PASS - waiting merge |  |
| PR-3344 | Audit PASS - waiting merge |  |
| PR-3345 | Audit PASS - waiting merge |  |
| PR-3346 | In progress - needs audit |  |
| PR-3347 | In progress - needs audit | #3347 #3114 #2483 open |
| PR-3348 | Audit PASS - waiting merge |  |
| PR-3349 | Done |  |
| PR-335 | Done |  |
| PR-3350 | Audit PASS - waiting merge |  |
| PR-3351 | Done |  |
| PR-3352 | Audit PASS - waiting merge |  |
| PR-3353 | Audit PASS - waiting merge |  |
| PR-3354 | Done |  |
| PR-3355 | Audit PASS - waiting merge |  |
| PR-3356 | Audit PASS - waiting merge |  |
| PR-3357 | Done |  |
| PR-3358 | Audit PASS - waiting merge |  |
| PR-3359 | Done |  |
| PR-3360 | Carried by open PR | #3360 open |
| PR-3361 | Carried by open PR |  |
| PR-3362 | Carried by open PR | #3562 open |
| PR-3363 | Done |  |
| PR-3364 | Audit PASS - waiting merge |  |
| PR-3365 | Audit PASS - waiting merge |  |
| PR-3366 | Carried by open PR | #3366 open |
| PR-3367 | Audit PASS - waiting merge |  |
| PR-3368 | Audit PASS - waiting merge |  |
| PR-3369 | Audit PASS - waiting merge |  |
| PR-337 | Done |  |
| PR-3370 | Superseded |  |
| PR-3371 | Audit PASS - waiting merge |  |
| PR-3372 | Audit PASS - waiting merge |  |
| PR-3373 | Audit PASS - waiting merge |  |
| PR-3374 | Closed - carried, awaiting merge |  |
| PR-3375 | Done |  |
| PR-3376 | Audit PASS - waiting merge |  |
| PR-3377 | In progress - audit fix |  |
| PR-3378 | Audit PASS - waiting merge |  |
| PR-3379 | Done |  |
| PR-3380 | In progress | #3380 #3376 open |
| PR-3381 | Done |  |
| PR-3382 | Audit PASS - waiting merge |  |
| PR-3383 | Done |  |
| PR-3384 | Audit PASS - waiting merge |  |
| PR-3385 | Carried by open PR | #3385 open |
| PR-3386 | Audit PASS - waiting merge |  |
| PR-3387 | Audit PASS - waiting merge |  |
| PR-3388 | Audit PASS - waiting merge |  |
| PR-3389 | In progress - audit fix |  |
| PR-339 | Done |  |
| PR-3390 | Audit PASS - waiting merge |  |
| PR-3391 | Carried by open PR | #3391 open |
| PR-3392 | In progress |  |
| PR-3393 | Audit PASS - waiting merge |  |
| PR-3394 | In progress |  |
| PR-3395 | Done |  |
| PR-3396 | Audit PASS - waiting merge |  |
| PR-3397 | Audit PASS - waiting merge |  |
| PR-3398 | Audit PASS - waiting merge |  |
| PR-3399 | In progress |  |
| PR-340 | Done |  |
| PR-3400 | Audit PASS - waiting merge |  |
| PR-3401 | Audit PASS - waiting merge |  |
| PR-3402 | Carried by open PR | #3402 open |
| PR-3403 | In progress |  |
| PR-3404 | Audit PASS - waiting merge |  |
| PR-3405 | In progress - needs audit |  |
| PR-3406 | Audit PASS - waiting merge |  |
| PR-3407 | Audit PASS - waiting merge |  |
| PR-3408 | Audit PASS - waiting merge |  |
| PR-3409 | Audit PASS - waiting merge |  |
| PR-341 | Done |  |
| PR-3410 | Audit PASS - waiting merge |  |
| PR-3411 | Audit PASS - waiting merge |  |
| PR-3412 | Carried by open PR | #3412 open |
| PR-3413 | Audit PASS - waiting merge |  |
| PR-3414 | Audit PASS - waiting merge |  |
| PR-3415 | Carried by open PR | #3415 open |
| PR-3416 | Carried by open PR | #3416 #3695 open |
| PR-3417 | Carried by open PR | #3417 open |
| PR-3418 | Audit PASS - waiting merge |  |
| PR-3419 | Audit PASS - waiting merge |  |
| PR-342 | Done |  |
| PR-3420 | Carried by open PR | #3420 open |
| PR-3421 | Closed - carried, awaiting merge |  |
| PR-3422 | In progress - audit fix |  |
| PR-3423 | Audit PASS - waiting merge |  |
| PR-3424 | Audit PASS - waiting merge |  |
| PR-3425 | In progress |  |
| PR-3426 | In progress |  |
| PR-3427 | Carried by open PR | #3427 #3310 open |
| PR-3428 | Audit PASS - waiting merge |  |
| PR-3429 | In progress |  |
| PR-343 | Done |  |
| PR-3430 | Audit PASS - waiting merge |  |
| PR-3431 | Superseded (superseded by #3445), closed ... |  |
| PR-3432 | Done |  |
| PR-3433 | In progress |  |
| PR-3434 | Done |  |
| PR-3435 | In progress |  |
| PR-3436 | In progress |  |
| PR-3437 | In progress |  |
| PR-3438 | Audit PASS - waiting merge |  |
| PR-3439 | In progress |  |
| PR-3440 | In progress |  |
| PR-3441 | In progress |  |
| PR-3442 | In progress |  |
| PR-3443 | In progress |  |
| PR-3444 | In progress |  |
| PR-3445 | Done |  |
| PR-3446 | Audit PASS - waiting merge |  |
| PR-3447 | In progress |  |
| PR-3448 | In progress |  |
| PR-3449 | Audit PASS - waiting merge |  |
| PR-3450 | Done |  |
| PR-3451 | Carried by open PR | #3451 #3447 open |
| PR-3452 | Done |  |
| PR-3453 | In progress |  |
| PR-3454 | Cancelled, Ahmed 11:47, PR closed unmerged |  |
| PR-3455 | Audit PASS - waiting merge |  |
| PR-3456 | In progress |  |
| PR-3457 | In progress - needs audit | #3457 open |
| PR-3458 | Done |  |
| PR-3459 | In progress - needs audit | #3459 open |
| PR-346 | Done |  |
| PR-3460 | Carried by open PR | #3460 open |
| PR-3461 | In progress - needs audit | #3461 #3673 #3677 open |
| PR-3462 | Audit PASS - waiting merge |  |
| PR-3463 | In progress |  |
| PR-3464 | Done |  |
| PR-3465 | Audit PASS - waiting merge |  |
| PR-3466 | Done |  |
| PR-3467 | Audit PASS - waiting merge |  |
| PR-3468 | In progress |  |
| PR-3469 | Audit PASS - waiting merge |  |
| PR-3470 | Done |  |
| PR-3471 | Audit PASS - waiting merge |  |
| PR-3472 | Audit PASS - waiting merge |  |
| PR-3473 | In progress |  |
| PR-3474 | In progress - needs audit |  |
| PR-3475 | Done |  |
| PR-3476 | Done |  |
| PR-3477 | Done |  |
| PR-3478 | In progress |  |
| PR-3479 | Done |  |
| PR-348 | Done |  |
| PR-3480 | Audit PASS - waiting merge |  |
| PR-3481 | Done |  |
| PR-3482 | Audit PASS - waiting merge |  |
| PR-3483 | Audit PASS - waiting merge |  |
| PR-3484 | Audit PASS - waiting merge |  |
| PR-3485 | Done |  |
| PR-3486 | In progress |  |
| PR-3487 | Audit PASS - waiting merge |  |
| PR-3488 | In progress |  |
| PR-3489 | Done |  |
| PR-3490 | Done |  |
| PR-3491 | In progress | #3491 #3370 open |
| PR-3492 | In progress |  |
| PR-3493 | Done |  |
| PR-3494 | Audit PASS - waiting merge |  |
| PR-3495 | Audit PASS - waiting merge |  |
| PR-3496 | Done |  |
| PR-3497 | In progress | #3497 open |
| PR-3498 | Done |  |
| PR-3499 | Done |  |
| PR-350 | Done |  |
| PR-3500 | In progress - needs audit | #3500 open |
| PR-3501 | In progress |  |
| PR-3502 | Audit PASS - waiting merge |  |
| PR-3503 | In progress |  |
| PR-3504 | Audit PASS - waiting merge |  |
| PR-3505 | In progress |  |
| PR-3506 | Audit PASS - waiting merge |  |
| PR-3507 | Carried by open PR | #3507 open |
| PR-3508 | Audit PASS - waiting merge |  |
| PR-3509 | Audit PASS - waiting merge |  |
| PR-351 | Done |  |
| PR-3510 | Audit PASS - waiting merge |  |
| PR-3511 | Audit PASS - waiting merge |  |
| PR-3512 | Audit PASS - waiting merge |  |
| PR-3513 | Audit PASS - waiting merge |  |
| PR-3514 | Audit PASS - waiting merge |  |
| PR-3515 | Audit PASS - waiting merge |  |
| PR-3516 | Audit PASS - waiting merge |  |
| PR-3517 | In progress |  |
| PR-3518 | Done |  |
| PR-3519 | In progress |  |
| PR-3520 | In progress - audit fix |  |
| PR-3521 | In progress - audit fix | #3533 open |
| PR-3522 | In progress |  |
| PR-3523 | Audit PASS - waiting merge |  |
| PR-3524 | Carried by open PR | #3715 open |
| PR-3525 | Audit PASS - waiting merge |  |
| PR-3526 | Audit PASS - waiting merge |  |
| PR-3527 | Done |  |
| PR-3528 | Audit PASS - waiting merge |  |
| PR-3529 | Audit PASS - waiting merge |  |
| PR-353 | Carried by open PR | #3371 #3512 open |
| PR-3530 | Audit PASS - waiting merge |  |
| PR-3531 | In progress |  |
| PR-3532 | Audit PASS - waiting merge |  |
| PR-3533 | Audit PASS - waiting merge |  |
| PR-3534 | Audit PASS - waiting merge |  |
| PR-3535 | Audit PASS - waiting merge |  |
| PR-3536 | In progress |  |
| PR-3537 | In progress |  |
| PR-3538 | Audit PASS - waiting merge |  |
| PR-3539 | In progress |  |
| PR-354 | Done |  |
| PR-3540 | Carried by open PR | #3540 #3447 open |
| PR-3541 | Carried by open PR | #3541 #847 open |
| PR-3542 | In progress | #3542 #848 open |
| PR-3543 | Audit PASS - waiting merge |  |
| PR-3544 | Carried by open PR | #3544 #872 open |
| PR-3545 | In progress |  |
| PR-3546 | Done |  |
| PR-3547 | Done |  |
| PR-3549 | Done |  |
| PR-3550 | In progress |  |
| PR-3551 | Audit PASS - waiting merge |  |
| PR-3552 | Done |  |
| PR-3553 | Done |  |
| PR-3554 | Done |  |
| PR-3555 | Done |  |
| PR-3557 | In progress |  |
| PR-3558 | Audit PASS - waiting merge |  |
| PR-3559 | Carried by open PR | #3559 open |
| PR-356 | Done |  |
| PR-3560 | Audit PASS - waiting merge |  |
| PR-3561 | Audit PASS - waiting merge |  |
| PR-3562 | Audit PASS - waiting merge |  |
| PR-3563 | Audit PASS - waiting merge |  |
| PR-3564 | Audit PASS - waiting merge |  |
| PR-3565 | Audit PASS - waiting merge |  |
| PR-3566 | Audit PASS - waiting merge |  |
| PR-3567 | Audit PASS - waiting merge |  |
| PR-3568 | Audit PASS - waiting merge |  |
| PR-3569 | Audit PASS - waiting merge |  |
| PR-357 | Done |  |
| PR-3570 | Audit PASS - waiting merge |  |
| PR-3571 | Audit PASS - waiting merge |  |
| PR-3572 | In progress |  |
| PR-3573 | Carried by open PR | #3573 open |
| PR-3574 | Audit PASS - waiting merge |  |
| PR-3575 | Audit PASS - waiting merge |  |
| PR-3576 | Audit PASS - waiting merge |  |
| PR-3577 | Audit PASS - waiting merge |  |
| PR-3578 | In progress |  |
| PR-3579 | Carried by open PR | #3579 open |
| PR-358 | Done |  |
| PR-3580 | Audit PASS - waiting merge |  |
| PR-3581 | In progress |  |
| PR-3582 | In progress |  |
| PR-3583 | In progress - audit fix |  |
| PR-3584 | Audit PASS - waiting merge |  |
| PR-3585 | Audit PASS - waiting merge |  |
| PR-3586 | Carried by open PR | #3586 open |
| PR-3587 | Audit PASS - waiting merge |  |
| PR-3588 | Audit PASS - waiting merge |  |
| PR-3589 | In progress |  |
| PR-359 | Done |  |
| PR-3590 | In progress |  |
| PR-3591 | Audit PASS - waiting merge |  |
| PR-3592 | Audit PASS - waiting merge |  |
| PR-3593 | In progress |  |
| PR-3594 | Audit PASS - waiting merge |  |
| PR-3595 | Audit PASS - waiting merge |  |
| PR-3596 | Done |  |
| PR-3597 | Carried by open PR | #3597 open |
| PR-3598 | Audit PASS - waiting merge |  |
| PR-3599 | Audit PASS - waiting merge | #3616 #3599 open |
| PR-3600 | Carried by open PR | #3600 #853 #3539 open |
| PR-3601 | In progress |  |
| PR-3602 | Audit PASS - waiting merge |  |
| PR-3603 | In progress |  |
| PR-3604 | In progress |  |
| PR-3605 | Done |  |
| PR-3606 | In progress |  |
| PR-3607 | In progress |  |
| PR-3608 | Audit PASS - waiting merge | #3608 open |
| PR-3609 | In progress |  |
| PR-361 | Done |  |
| PR-3610 | Audit PASS - waiting merge |  |
| PR-3611 | Audit PASS - waiting merge |  |
| PR-3612 | Done |  |
| PR-3613 | Audit PASS - waiting merge |  |
| PR-3614 | Audit PASS - waiting merge |  |
| PR-3615 | Audit PASS - waiting merge |  |
| PR-3616 | Audit PASS - waiting merge |  |
| PR-3617 | Audit PASS - waiting merge |  |
| PR-3618 | In progress |  |
| PR-3619 | Audit PASS - waiting merge |  |
| PR-362 | Done |  |
| PR-3620 | In progress |  |
| PR-3621 | Audit PASS - waiting merge |  |
| PR-3622 | Audit PASS - waiting merge |  |
| PR-3623 | In progress |  |
| PR-3624 | Audit PASS - waiting merge |  |
| PR-3625 | Done |  |
| PR-3626 | Audit PASS - waiting merge |  |
| PR-3627 | Audit PASS - waiting merge |  |
| PR-3628 | Carried by open PR | #3628 open |
| PR-3629 | In progress | #3629 open |
| PR-363 | Done |  |
| PR-3630 | Done |  |
| PR-3632 | In progress - audit fix | #3632 #3067 open |
| PR-3634 | In progress |  |
| PR-3635 | Audit PASS - waiting merge |  |
| PR-3636 | Audit PASS - waiting merge |  |
| PR-3637 | In progress |  |
| PR-3638 | Audit PASS - waiting merge |  |
| PR-3639 | Carried by open PR | #3639 open |
| PR-364 | Done |  |
| PR-3640 | Carried by open PR | #3640 #2314 open |
| PR-3641 | In progress |  |
| PR-3642 | In progress |  |
| PR-3643 | Done |  |
| PR-3644 | Audit PASS - waiting merge |  |
| PR-3645 | In progress |  |
| PR-3646 | Audit PASS - waiting merge |  |
| PR-3647 | Done |  |
| PR-3648 | In progress |  |
| PR-3649 | Carried by open PR | #3649 #3646 open |
| PR-3650 | Done |  |
| PR-3651 | In progress |  |
| PR-3652 | Audit PASS - waiting merge |  |
| PR-3653 | Audit PASS - waiting merge |  |
| PR-3654 | Audit PASS - waiting merge |  |
| PR-3655 | Audit PASS - waiting merge |  |
| PR-3656 | Done |  |
| PR-3657 | In progress |  |
| PR-3658 | Audit PASS - waiting merge |  |
| PR-3659 | Audit PASS - waiting merge |  |
| PR-366 | Done |  |
| PR-3660 | Audit PASS - waiting merge |  |
| PR-3661 | Audit PASS - waiting merge |  |
| PR-3662 | Done |  |
| PR-3663 | Audit PASS - waiting merge |  |
| PR-3664 | Audit PASS - waiting merge |  |
| PR-3665 | Audit PASS - waiting merge |  |
| PR-3666 | Carried by open PR | #3666 open |
| PR-3667 | Audit PASS - waiting merge |  |
| PR-3668 | Audit PASS - waiting merge |  |
| PR-3669 | Audit PASS - waiting merge |  |
| PR-367 | Done |  |
| PR-3670 | Audit PASS - waiting merge |  |
| PR-3671 | Audit PASS - waiting merge |  |
| PR-3672 | In progress |  |
| PR-3673 | Audit PASS - waiting merge |  |
| PR-3674 | Audit PASS - waiting merge |  |
| PR-3675 | Audit PASS - waiting merge |  |
| PR-3676 | Carried by open PR | #3715 #3508 #1503 open |
| PR-3677 | Audit PASS - waiting merge |  |
| PR-3678 | In progress | #3491 open |
| PR-3679 | In progress |  |
| PR-368 | Done |  |
| PR-3680 | In progress - audit fix | #3370 #3680 open |
| PR-3681 | In progress |  |
| PR-3682 | Audit PASS - waiting merge |  |
| PR-3683 | In progress |  |
| PR-3684 | In progress |  |
| PR-3685 | Audit PASS - waiting merge |  |
| PR-3686 | Audit PASS - waiting merge |  |
| PR-3687 | In progress |  |
| PR-3688 | Audit PASS - waiting merge |  |
| PR-3689 | Audit PASS - waiting merge |  |
| PR-3690 | Carried by open PR | #3690 #3687 open |
| PR-3691 | Audit PASS - waiting merge |  |
| PR-3692 | Audit PASS - waiting merge |  |
| PR-3693 | In progress |  |
| PR-3694 | In progress - audit fix |  |
| PR-3695 | Audit PASS - waiting merge |  |
| PR-3696 | In progress |  |
| PR-3697 | Carried by open PR | #3697 open |
| PR-3698 | Audit PASS - waiting merge | #3698 open |
| PR-3699 | Carried by open PR | #3700 open |
| PR-370 | Done |  |
| PR-3700 | Audit PASS - waiting merge |  |
| PR-3701 | Audit PASS - waiting merge |  |
| PR-3702 | In progress |  |
| PR-3703 | In progress |  |
| PR-3704 | In progress |  |
| PR-3705 | Audit PASS - waiting merge |  |
| PR-3706 | In progress - audit fix |  |
| PR-3707 | In progress |  |
| PR-3708 | In progress |  |
| PR-3709 | Audit PASS - waiting merge |  |
| PR-371 | Done |  |
| PR-3710 | In progress |  |
| PR-3711 | Audit PASS - waiting merge |  |
| PR-3712 | Audit PASS - waiting merge |  |
| PR-3713 | In progress |  |
| PR-3714 | In progress |  |
| PR-3715 | Audit PASS - waiting merge |  |
| PR-3716 | Audit PASS - waiting merge |  |
| PR-3717 | In progress |  |
| PR-3718 | Audit PASS - waiting merge |  |
| PR-3719 | Audit PASS - waiting merge |  |
| PR-3720 | Audit PASS - waiting merge |  |
| PR-3721 | Audit PASS - waiting merge |  |
| PR-3722 | Audit PASS - waiting merge |  |
| PR-3723 | Audit PASS - waiting merge |  |
| PR-3724 | Audit PASS - waiting merge |  |
| PR-3725 | Audit PASS - waiting merge |  |
| PR-3726 | Audit PASS - waiting merge |  |
| PR-3727 | In progress |  |
| PR-3728 | Audit PASS - waiting merge |  |
| PR-3729 | Carried by open PR | #3729 open |
| PR-373 | Done |  |
| PR-3730 | Audit PASS - waiting merge |  |
| PR-3731 | In progress |  |
| PR-3732 | In progress |  |
| PR-3733 | Audit PASS - waiting merge |  |
| PR-3734 | Audit PASS - waiting merge |  |
| PR-3735 | In progress |  |
| PR-3736 | Audit PASS - waiting merge |  |
| PR-3737 | Audit PASS - waiting merge |  |
| PR-3738 | Audit PASS - waiting merge |  |
| PR-3739 | In progress |  |
| PR-3740 | In progress |  |
| PR-3741 | Audit PASS - waiting merge |  |
| PR-3742 | Audit PASS - waiting merge |  |
| PR-3743 | In progress |  |
| PR-3744 | Audit PASS - waiting merge |  |
| PR-3745 | In progress |  |
| PR-3746 | In progress - needs audit |  |
| PR-3747 | Audit PASS - waiting merge |  |
| PR-3748 | Audit PASS - waiting merge |  |
| PR-3749 | Audit PASS - waiting merge |  |
| PR-375 | Done |  |
| PR-3750 | Audit PASS - waiting merge |  |
| PR-3751 | In progress |  |
| PR-3752 | In progress |  |
| PR-3753 | Audit PASS - waiting merge |  |
| PR-3754 | In progress |  |
| PR-3755 | In progress |  |
| PR-3756 | Audit PASS - waiting merge |  |
| PR-3757 | Audit PASS - waiting merge |  |
| PR-3758 | Audit PASS - waiting merge |  |
| PR-3759 | Audit PASS - waiting merge |  |
| PR-376 | Done |  |
| PR-3760 | Audit PASS - waiting merge |  |
| PR-3761 | In progress |  |
| PR-3762 | Audit PASS - waiting merge |  |
| PR-3763 | Audit PASS - waiting merge |  |
| PR-3764 | In progress |  |
| PR-3765 | Audit PASS - waiting merge |  |
| PR-3766 | In progress |  |
| PR-3767 | In progress |  |
| PR-3768 | In progress - needs audit |  |
| PR-3769 | Audit PASS - waiting merge |  |
| PR-377 | Done |  |
| PR-3770 | Audit PASS - waiting merge |  |
| PR-3771 | In progress - needs audit |  |
| PR-3772 | In progress - needs audit |  |
| PR-3773 | In progress |  |
| PR-3774 | In progress |  |
| PR-3775 | Audit PASS - waiting merge |  |
| PR-3776 | Audit PASS - waiting merge |  |
| PR-3777 | Audit PASS - waiting merge |  |
| PR-3778 | In progress - needs audit |  |
| PR-3779 | In progress - audit fix |  |
| PR-378 | Done |  |
| PR-3780 | In progress - needs audit |  |
| PR-3781 | In progress - needs audit |  |
| PR-3782 | Audit PASS - waiting merge |  |
| PR-3783 | Audit PASS - waiting merge |  |
| PR-3784 | In progress - needs audit |  |
| PR-3785 | In progress - needs audit |  |
| PR-3786 | In progress - needs audit |  |
| PR-3787 | Superseded (pending port + close) |  |
| PR-3788 | Audit PASS - waiting merge |  |
| PR-3789 | In progress - needs audit |  |
| PR-379 | Done |  |
| PR-3792 | In progress - needs audit |  |
| PR-3793 | In progress - needs audit |  |
| PR-3794 | In progress - needs audit |  |
| PR-3795 | Audit PASS - waiting merge |  |
| PR-3796 | In progress - audit fix |  |
| PR-380 | Done |  |
| PR-383 | Duplicate (see canonical row) |  |
| PR-384 | Duplicate (see canonical row) |  |
| PR-385 | Duplicate (see canonical row) |  |
| PR-386 | Duplicate (see canonical row) |  |
| PR-388 | Carried by open PR | #388 open |
| PR-389 | Duplicate (see canonical row) |  |
| PR-391 | Duplicate (see canonical row) |  |
| PR-392 | Done |  |
| PR-395 | Done |  |
| PR-396 | Done |  |
| PR-397 | Done |  |
| PR-399 | Done |  |
| PR-400 | Done |  |
| PR-401 | Done |  |
| PR-402 | Done |  |
| PR-404 | Done |  |
| PR-405 | Done |  |
| PR-406 | Done |  |
| PR-407 | Done |  |
| PR-408 | Done |  |
| PR-410 | Done |  |
| PR-411 | Done |  |
| PR-412 | Done |  |
| PR-413 | Done |  |
| PR-415 | Done |  |
| PR-416 | Done |  |
| PR-417 | Done |  |
| PR-418 | Done |  |
| PR-419 | Done |  |
| PR-420 | Done |  |
| PR-421 | Done |  |
| PR-422 | Done |  |
| PR-423 | Done |  |
| PR-425 | Done |  |
| PR-426 | Done |  |
| PR-428 | Done |  |
| PR-430 | Audit PASS - waiting merge |  |
| PR-432 | Done |  |
| PR-433 | Done |  |
| PR-435 | Done |  |
| PR-437 | Done |  |
| PR-438 | Done |  |
| PR-439 | Done |  |
| PR-441 | Done |  |
| PR-442 | Done |  |
| PR-443 | Done |  |
| PR-444 | Done |  |
| PR-445 | Done |  |
| PR-446 | Duplicate (see canonical row) |  |
| PR-447 | Done |  |
| PR-448 | Done |  |
| PR-450 | Done |  |
| PR-451 | Done |  |
| PR-452 | Audit PASS - waiting merge |  |
| PR-453 | Done |  |
| PR-455 | Done |  |
| PR-456 | Done |  |
| PR-461 | Done |  |
| PR-462 | Done |  |
| PR-463 | Done |  |
| PR-465 | Done |  |
| PR-466 | Audit PASS - waiting merge |  |
| PR-467 | Done |  |
| PR-468 | Done |  |
| PR-469 | Done |  |
| PR-471 | Done |  |
| PR-472 | Done |  |
| PR-475 | Done |  |
| PR-476 | Done |  |
| PR-477 | Done |  |
| PR-478 | Done |  |
| PR-479 | Done |  |
| PR-481 | Done |  |
| PR-482 | Done |  |
| PR-483 | Done |  |
| PR-485 | Done |  |
| PR-486 | Done |  |
| PR-487 | Done |  |
| PR-488 | Done |  |
| PR-491 | Done |  |
| PR-492 | Done |  |
| PR-494 | Done |  |
| PR-495 | Done |  |
| PR-496 | Done |  |
| PR-498 | Audit PASS - waiting merge |  |
| PR-499 | Done |  |
| PR-500 | Done |  |
| PR-501 | Done |  |
| PR-502 | Done |  |
| PR-504 | Audit PASS - waiting merge |  |
| PR-507 | Done |  |
| PR-508 | Done |  |
| PR-511 | Done |  |
| PR-512 | Audit PASS - waiting merge |  |
| PR-513 | Done |  |
| PR-514 | Done |  |
| PR-516 | Done |  |
| PR-523 | Carried by open PR | #523 open |
| PR-524 | Done |  |
| PR-525 | Done |  |
| PR-526 | Done |  |
| PR-527 | Done |  |
| PR-528 | Done |  |
| PR-529 | Done |  |
| PR-530 | Done |  |
| PR-531 | Carried by open PR | #531 open |
| PR-532 | Done |  |
| PR-533 | Done |  |
| PR-535 | Done |  |
| PR-536 | In progress - needs audit | #536 open |
| PR-537 | Done |  |
| PR-538 | Done |  |
| PR-540 | Done |  |
| PR-542 | Done |  |
| PR-544 | Done |  |
| PR-545 | Carried by open PR | #545 open |
| PR-546 | Done |  |
| PR-547 | Done |  |
| PR-548 | Audit PASS - waiting merge |  |
| PR-550 | Done |  |
| PR-551 | Audit PASS - waiting merge |  |
| PR-552 | Done |  |
| PR-554 | Done |  |
| PR-555 | Carried by open PR | #555 open |
| PR-557 | Done |  |
| PR-559 | Audit PASS - waiting merge |  |
| PR-560 | Done |  |
| PR-562 | Done |  |
| PR-563 | Done |  |
| PR-564 | Done |  |
| PR-571 | Done |  |
| PR-578 | Carried by open PR | #578 open |
| PR-579 | Done |  |
| PR-580 | Done |  |
| PR-581 | Carried by open PR | #581 open |
| PR-584 | Done |  |
| PR-585 | Carried by open PR | #585 open |
| PR-586 | In progress - needs audit | #586 #1549 open |
| PR-591 | Carried by open PR |  |
| PR-592 | Done |  |
| PR-593 | Audit PASS - waiting merge |  |
| PR-594 | Done |  |
| PR-595 | Done |  |
| PR-596 | Done | #1603 open |
| PR-6 | Cancelled (dev tooling, backup branch kept) |  |
| PR-600 | Done |  |
| PR-601 | Done |  |
| PR-602 | Carried by open PR | #602 open |
| PR-603 | Done |  |
| PR-605 | Done |  |
| PR-606 | Done |  |
| PR-607 | Done |  |
| PR-609 | Done |  |
| PR-610 | Done |  |
| PR-611 | Duplicate (see canonical row) |  |
| PR-612 | Done |  |
| PR-614 | Done |  |
| PR-616 | Audit PASS - waiting merge |  |
| PR-624 | Done |  |
| PR-625 | Superseded |  |
| PR-627 | Audit PASS - waiting merge |  |
| PR-632 | Audit PASS - waiting merge |  |
| PR-633 | Audit PASS - waiting merge |  |
| PR-638 | Done |  |
| PR-639 | Done |  |
| PR-645 | In progress - needs audit |  |
| PR-646 | Audit PASS - waiting merge |  |
| PR-648 | Duplicate (see canonical row) |  |
| PR-649 | Done |  |
| PR-650 | Carried by open PR | #3346 #3474 #3609 open |
| PR-652 | Done |  |
| PR-653 | Audit PASS - waiting merge |  |
| PR-655 | Carried by open PR | #3346 #3474 #3609 open |
| PR-659 | Carried by open PR | #3346 #3474 #3609 open |
| PR-660 | Done |  |
| PR-664 | Done |  |
| PR-669 | Done |  |
| PR-670 | Done |  |
| PR-671 | Duplicate (see canonical row) |  |
| PR-673 | Done |  |
| PR-676 | Done |  |
| PR-678 | Done |  |
| PR-684 | Done |  |
| PR-686 | Done |  |
| PR-687 | Done |  |
| PR-690 | Audit PASS - waiting merge |  |
| PR-691 | Duplicate (see canonical row) |  |
| PR-692 | Done |  |
| PR-693 | Carried by open PR | #3371 open |
| PR-701 | Audit PASS - waiting merge |  |
| PR-704 | Done |  |
| PR-705 | Done |  |
| PR-707 | Audit PASS - waiting merge |  |
| PR-713 | Done |  |
| PR-714 | Audit PASS - waiting merge |  |
| PR-717 | Done |  |
| PR-723 | Audit PASS - waiting merge |  |
| PR-725 | Audit PASS - waiting merge |  |
| PR-729 | Done |  |
| PR-732 | Done |  |
| PR-743 | Done |  |
| PR-744 | Done |  |
| PR-745 | Carried by open PR | #2797 #3461 #3677 open |
| PR-747 | Done |  |
| PR-749 | In progress - needs audit | #749 open |
| PR-751 | Audit PASS - waiting merge |  |
| PR-755 | Done |  |
| PR-759 | Audit PASS - waiting merge |  |
| PR-762 | Done |  |
| PR-763 | Done |  |
| PR-764 | Done |  |
| PR-766 | Audit PASS - waiting merge |  |
| PR-767 | Done |  |
| PR-768 | Done |  |
| PR-770 | Audit PASS - waiting merge |  |
| PR-771 | Carried by open PR | #771 open |
| PR-775 | Done |  |
| PR-776 | Done |  |
| PR-778 | Carried by open PR |  |
| PR-779 | Audit PASS - waiting merge |  |
| PR-781 | In progress | #1998 open |
| PR-782 | Done |  |
| PR-783 | Carried by open PR | #783 open |
| PR-784 | Duplicate (see canonical row) |  |
| PR-785 | Done |  |
| PR-787 | Audit PASS - waiting merge |  |
| PR-788 | Carried by open PR | #788 open |
| PR-791 | Duplicate (see canonical row) |  |
| PR-793 | Done |  |
| PR-794 | Carried by open PR | #794 open |
| PR-795 | Carried by open PR | #795 open |
| PR-796 | Audit PASS - waiting merge |  |
| PR-797 | Audit PASS - waiting merge |  |
| PR-801 | Audit PASS - waiting merge |  |
| PR-802 | Audit PASS - waiting merge |  |
| PR-804 | Carried by open PR | #804 open |
| PR-805 | Audit PASS - waiting merge |  |
| PR-806 | Audit PASS - waiting merge |  |
| PR-807 | Audit PASS - waiting merge |  |
| PR-808 | Carried by open PR | #808 open |
| PR-809 | Done |  |
| PR-810 | Audit PASS - waiting merge |  |
| PR-812 | Done |  |
| PR-813 | Audit PASS - waiting merge |  |
| PR-815 | Done |  |
| PR-817 | Audit PASS - waiting merge |  |
| PR-819 | Duplicate (see canonical row) |  |
| PR-821 | Carried by open PR | #821 open |
| PR-822 | Audit PASS - waiting merge |  |
| PR-823 | Duplicate (see canonical row) |  |
| PR-825 | Audit PASS - waiting merge |  |
| PR-826 | Audit PASS - waiting merge |  |
| PR-827 | Carried by open PR | #827 open |
| PR-830 | Carried by open PR | #830 open |
| PR-831 | Done |  |
| PR-832 | Carried by open PR | #3513 open |
| PR-833 | Audit PASS - waiting merge |  |
| PR-835 | Carried by open PR | #3346 open |
| PR-836 | Carried by open PR | #3609 open |
| PR-839 | Carried by open PR | #3609 open |
| PR-840 | Audit PASS - waiting merge |  |
| PR-841 | Audit PASS - waiting merge |  |
| PR-843 | In progress - needs audit | #843 open |
| PR-845 | Audit PASS - waiting merge |  |
| PR-847 | Audit PASS - waiting merge |  |
| PR-848 | In progress |  |
| PR-849 | Audit PASS - waiting merge |  |
| PR-850 | Audit PASS - waiting merge |  |
| PR-853 | Carried by open PR | #853 open |
| PR-855 | Carried by open PR | #855 open |
| PR-857 | Audit PASS - waiting merge |  |
| PR-858 | Audit PASS - waiting merge |  |
| PR-861 | Done |  |
| PR-866 | Done |  |
| PR-868 | Done |  |
| PR-869 | In progress - needs audit | #869 open |
| PR-870 | Done |  |
| PR-871 | Audit PASS - waiting merge |  |
| PR-872 | Carried by open PR | #872 open |
| PR-873 | Audit PASS - waiting merge |  |
| PR-874 | In progress - needs audit |  |
| PR-876 | Audit PASS - waiting merge |  |
| PR-877 | Audit PASS - waiting merge |  |
| PR-880 | Done |  |
| PR-882 | Done |  |
| PR-883 | Audit PASS - waiting merge |  |
| PR-886 | Audit PASS - waiting merge |  |
| PR-887 | Audit PASS - waiting merge |  |
| PR-889 | Audit PASS - waiting merge |  |
| PR-891 | In progress - needs audit | #891 open |
| PR-892 | Duplicate (see canonical row) |  |
| PR-893 | Audit PASS - waiting merge |  |
| PR-894 | Audit PASS - waiting merge |  |
| PR-895 | Audit PASS - waiting merge |  |
| PR-896 | Carried by open PR | #896 open |
| PR-897 | Audit PASS - waiting merge |  |
| PR-898 | Superseded |  |
| PR-900 | Audit PASS - waiting merge |  |
| PR-901 | Audit PASS - waiting merge |  |
| PR-903 | Audit PASS - waiting merge |  |
| PR-904 | Done |  |
| PR-905 | Carried by open PR | #905 open |
| PR-906 | Carried by open PR | #906 open |
| PR-907 | Audit PASS - waiting merge |  |
| PR-908 | Audit PASS - waiting merge |  |
| PR-911 | Audit PASS - waiting merge |  |
| PR-912 | Audit PASS - waiting merge |  |
| PR-913 | In progress |  |
| PR-917 | Carried by open PR |  |
| PR-919 | Audit PASS - waiting merge |  |
| PR-920 | In progress - needs audit |  |
| PR-921 | Audit PASS - waiting merge |  |
| PR-922 | Audit PASS - waiting merge |  |
| PR-924 | In progress |  |
| PR-925 | Audit PASS - waiting merge |  |
| PR-927 | Carried by open PR | #3348 open |
| PR-929 | Duplicate (see canonical row) |  |
| PR-931 | Audit PASS - waiting merge |  |
| PR-937 | Carried by open PR |  |
| PR-938 | Audit PASS - waiting merge |  |
| PR-939 | In progress |  |
| PR-941 | Duplicate (see canonical row) |  |
| PR-942 | Audit PASS - waiting merge |  |
| PR-943 | In progress - needs audit |  |
| PR-945 | Carried by open PR | #945 open |
| PR-946 | Duplicate (see canonical row) |  |
| PR-947 | Done |  |
| PR-948 | Done | #2303 open |
| PR-950 | Duplicate (see canonical row) |  |
| PR-951 | Audit PASS - waiting merge |  |
| PR-953 | In progress |  |
| PR-954 | Carried by open PR | #3274 #2874 open |
| PR-959 | Audit PASS - waiting merge |  |
| PR-960 | Carried by open PR | #3240 #2775 open |
| PR-961 | Carried by open PR | #961 #985 open |
| PR-962 | Audit PASS - waiting merge |  |
| PR-964 | Audit PASS - waiting merge |  |
| PR-965 | Audit PASS - waiting merge |  |
| PR-966 | Audit PASS - waiting merge |  |
| PR-967 | Duplicate (see canonical row) |  |
| PR-968 | In progress - needs audit | #968 open |
| PR-969 | Carried by open PR | #969 open |
| PR-970 | Audit PASS - waiting merge |  |
| PR-971 | Carried by open PR | #971 open |
| PR-972 | Carried by open PR | #972 open |
| PR-973 | Done |  |
| PR-974 | Audit PASS - waiting merge |  |
| PR-975 | Carried by open PR | #975 open |
| PR-976 | Audit PASS - waiting merge |  |
| PR-977 | In progress - needs audit | #977 open |
| PR-978 | Audit PASS - waiting merge |  |
| PR-979 | Audit PASS - waiting merge |  |
| PR-980 | In progress - needs audit | #980 open |
| PR-981 | Audit PASS - waiting merge |  |
| PR-982 | Duplicate (see canonical row) |  |
| PR-983 | Audit PASS - waiting merge |  |
| PR-984 | Audit PASS - waiting merge |  |
| PR-985 | In progress |  |
| PR-986 | Carried by open PR | #1737 #876 #1767 #881 #995 open |
| PR-987 | Audit PASS - waiting merge |  |
| PR-988 | Duplicate (see canonical row) |  |
| PR-989 | Audit PASS - waiting merge |  |
| PR-992 | Carried by open PR | #992 open |
| PR-993 | Audit PASS - waiting merge |  |
| PR-994 | In progress |  |
| PR-995 | Audit PASS - waiting merge |  |
| PR-997 | Audit PASS - waiting merge |  |
| PR-AI-2 | In progress | #1788 #1795 #1799 #1811 open |
| PR-AI-INT-E | In progress |  |
| PR-AI-INT-F | In progress |  |
| PR-AI-INT-G | In progress |  |
| PR-AI-INT-H | In progress |  |
| PR-AUTO-ACT-SMTP-VAPID-JOBS | In progress | #3675 open |
| PR-BRN-06 | In progress |  |
| PR-BRN-19 | Carried by open PR |  |
| PR-BUILD-B3 | In progress |  |
| PR-BUILD-B6 | In progress |  |
| PR-BUILD-B7 | In progress |  |
| PR-CC-07 | In progress | #1994 #3346 #1840 #1871 #1821 #1707 open |
| PR-CLAUDE-B2-2860-1 | Carried by open PR |  |
| PR-CLAUDE-B3-3488 | In progress |  |
| PR-CLAUDE-B3-3592 | In progress |  |
| PR-CLAUDE-B3-3593 | Carried by open PR |  |
| PR-CLAUDE-B3-3596 | In progress |  |
| PR-CLAUDE-B4-2488 | In progress |  |
| PR-CLAUDE-B4-3102 | In progress |  |
| PR-CLAUDE-B4-3539-853 | In progress |  |
| PR-CLOSURE-G1-IDEM-DOORS-4 | Carried by open PR |  |
| PR-CLOSURE-G2-LOW-14-DECISION | In progress | #3701 open |
| PR-CLOSURE-G3-MED-FUNCTION-RECONCILE | In progress |  |
| PR-CLOSURE-G4-CALLS-GATED-88-ORDER | In progress |  |
| PR-CLOSURE-G5-CLASS-C-CARRIER-HEADS | In progress |  |
| PR-CLOSURE-G6-MIGRATIONS-FROM-SCRATCH | In progress |  |
| PR-DATA-RESET-DELETE-UNKEPT-TBL-VALIDATE | In progress | #3697 open |
| PR-DAY1-11 | In progress | #2174 open |
| PR-DAY1-31 | In progress |  |
| PR-DAY1-STATUS | In progress |  |
| PR-DEFECT-3253-INBOX-COMPILE | In progress |  |
| PR-DEFECT-U02-BASE-MARKERS | In progress |  |
| PR-DONE-LOSS-1164 | In progress |  |
| PR-DONE-LOSS-1407 | In progress |  |
| PR-DONE-LOSS-1473 | In progress |  |
| PR-DONE-LOSS-1935 | In progress |  |
| PR-DONE-LOSS-2092 | In progress |  |
| PR-DONE-LOSS-2366 | In progress |  |
| PR-DONE-LOSS-2573 | In progress |  |
| PR-DONE-LOSS-2591 | In progress |  |
| PR-DONE-LOSS-2838 | In progress |  |
| PR-DONE-LOSS-2839 | In progress |  |
| PR-DONE-LOSS-2840 | In progress |  |
| PR-DONE-LOSS-2843 | In progress |  |
| PR-DONE-LOSS-2990 | In progress |  |
| PR-DONE-LOSS-484 | In progress |  |
| PR-DONE-LOSS-860 | In progress |  |
| PR-DONE-PR-2760 | In progress |  |
| PR-DONE-PR-2918 | In progress |  |
| PR-DONE-PR-2920 | In progress |  |
| PR-DONE-PR-2972 | In progress |  |
| PR-DONE-PR-529 | In progress |  |
| PR-DONE-PR-584 | In progress |  |
| PR-DONE-PRROW-2760 | In progress |  |
| PR-DONE-SUP-65 | In progress |  |
| PR-DUP-Grid Power-PRNO | In progress |  |
| PR-ENG-17 | In progress | #1538 open |
| PR-ENG-4 | In progress | #1553 open |
| PR-FINAL-C5 | In progress | #876 #1108 #1598 #1701 #1767 open |
| PR-FINAL-T3 | In progress | #766 #1057 #1272 #2156 #1739 #1789 open |
| PR-FR-6 | In progress | #876 #919 #1141 #1481 #1504 #1767 #1831 #185 open |
| PR-FT-33 | In progress |  |
| PR-FU-DATA-RESET-COVERAGE | In progress |  |
| PR-HELD-F16-GRID-TOGGLE | In progress |  |
| PR-HELD-STANDARDTABLE-UNIF | In progress |  |
| PR-HOLD-1036-VIEWSUBS | In progress | #1036 open |
| PR-HOLD-1214 | In progress | #1214 open |
| PR-HOLD-1357 | In progress | #886 open |
| PR-HOLD-1371 | In progress | #1300 open |
| PR-HOLD-1543 | In progress | #1543 open |
| PR-HOLD-1597 | In progress | #1597 open |
| PR-HOLD-850-VIEWAS | In progress | #850 open |
| PR-HOLD-EMAIL-RESET-TEST | In progress |  |
| PR-HOLD-END-OF-WORK-ITEMS | In progress |  |
| PR-HOLD-FA-NEW-DRAFT-NON-L1-APPROVER | In progress | #2024 open |
| PR-HOLD-FINAL-TESTS | In progress |  |
| PR-HOLD-VISUAL-L3 | In progress |  |
| PR-HOLD-WIKI-TABLES-AHMED | In progress |  |
| PR-LNK-20 | In progress | #2103 open |
| PR-LOSS-1112 | In progress | #1840 open |
| PR-LOSS-1120 | In progress |  |
| PR-LOSS-1164 | In progress |  |
| PR-LOSS-1407 | In progress | #3372 open |
| PR-LOSS-1467 | In progress | #3367 open |
| PR-LOSS-1473 | In progress | #3070 open |
| PR-LOSS-1487 | In progress | #3265 open |
| PR-LOSS-1825 | In progress | #3355 open |
| PR-LOSS-1935 | In progress | #2299 open |
| PR-LOSS-2092 | In progress |  |
| PR-LOSS-2305 | In progress | #2369 open |
| PR-LOSS-2310 | In progress | #2819 open |
| PR-LOSS-2366 | In progress | #2371 open |
| PR-LOSS-2568 | In progress |  |
| PR-LOSS-2573 | In progress | #3232 #2195 open |
| PR-LOSS-2591 | In progress | #1983 open |
| PR-LOSS-2595 | In progress | #2031 open |
| PR-LOSS-2765 | In progress | #2100 open |
| PR-LOSS-2838 | In progress | #2953 open |
| PR-LOSS-2839 | In progress | #3767 open |
| PR-LOSS-2840 | In progress | #3767 open |
| PR-LOSS-2843 | In progress |  |
| PR-LOSS-2944 | In progress |  |
| PR-LOSS-2973 | In progress | #3004 open |
| PR-LOSS-2990 | In progress |  |
| PR-LOSS-3198 | In progress |  |
| PR-LOSS-3258 | In progress | #2616 open |
| PR-LOSS-484 | In progress | #2389 open |
| PR-LOSS-834 | In progress | #1689 open |
| PR-LOSS-860 | In progress |  |
| PR-LOSS-923 | In progress | #1692 open |
| PR-LOSS-944 | In progress | #1822 open |
| PR-LOSS-958 | In progress | #3523 open |
| PR-ML-01 | In progress | #2997 open |
| PR-N-100 | In progress |  |
| PR-N-151 | In progress | #3390 #3386 #3388 open |
| PR-NAMES-ADDS-107 | In progress |  |
| PR-NC-3114-LOTS | In progress |  |
| PR-P-1030 | In progress | #1030 open |
| PR-P-1042 | In progress | #1042 open |
| PR-P-1050 | In progress | #1050 open |
| PR-P-1102 | In progress | #1102 open |
| PR-P-1168 | In progress | #1100 open |
| PR-P-1272 | In progress |  |
| PR-P-1409 | In progress | #1188 open |
| PR-P-1437 | In progress | #1437 open |
| PR-P-1511 | In progress | #2316 open |
| PR-P-1512 | In progress |  |
| PR-P-1529 | In progress | #1529 open |
| PR-P-1543 | In progress | #1543 open |
| PR-P-1545 | In progress | #1545 open |
| PR-P-1551 | In progress |  |
| PR-P-1597 | In progress | #1597 open |
| PR-P-1809 | In progress | #1809 open |
| PR-P-1831 | In progress | #1800 #1831 open |
| PR-P-25 | In progress |  |
| PR-PB-596 | In progress | #1603 open |
| PR-PR-1123 | In progress |  |
| PR-PR-1207 | In progress | #1645 open |
| PR-PR-1459 | In progress | #2819 open |
| PR-PR-1493 | In progress | #3508 open |
| PR-PR-1498 | In progress | #3715 #1503 open |
| PR-PR-1541 | In progress |  |
| PR-PR-1571 | In progress |  |
| PR-PR-1583 | In progress |  |
| PR-PR-1649 | In progress |  |
| PR-PR-2563 | In progress |  |
| PR-PR-2568 | In progress |  |
| PR-PR-2577 | In progress |  |
| PR-PR-2760 | In progress |  |
| PR-PR-2918 | In progress |  |
| PR-PR-2920 | In progress |  |
| PR-PR-2921 | In progress |  |
| PR-PR-2951 | In progress |  |
| PR-PR-2972 | In progress |  |
| PR-PR-3084 | In progress | #3611 #3430 #3413 open |
| PR-PR-353 | In progress | #3371 #3512 open |
| PR-PR-3606 | In progress |  |
| PR-PR-3691 | In progress |  |
| PR-PR-3705 | In progress |  |
| PR-PR-3717 | Carried by open PR |  |
| PR-PR-3727 | Carried by open PR |  |
| PR-PR-3732 | Carried by open PR |  |
| PR-PR-3735 | Carried by open PR |  |
| PR-PR-3740 | In progress |  |
| PR-PR-3743 | Carried by open PR |  |
| PR-PR-3773 | Carried by open PR |  |
| PR-PR-3774 | Carried by open PR |  |
| PR-PR-421 | In progress |  |
| PR-PR-529 | In progress |  |
| PR-PR-532 | In progress |  |
| PR-PR-584 | In progress |  |
| PR-PR-596 | In progress |  |
| PR-PR-693 | In progress | #3371 open |
| PR-PR-745 | In progress | #2797 #3461 #3677 open |
| PR-PR-781 | Carried by open PR |  |
| PR-PR-832 | In progress | #3513 open |
| PR-PR-835 | In progress | #3346 open |
| PR-PR-836 | In progress | #3609 open |
| PR-PR-839 | In progress | #3609 open |
| PR-PR-927 | In progress | #3348 open |
| PR-PR-986 | In progress |  |
| PR-PRROW-2760 | In progress |  |
| PR-REVIEW-LEFT-23 | In progress |  |
| PR-SEC-3453-CAP-IMPROVEMENT | Carried by open PR |  |
| PR-SEC-9507-DYNAMIC-EXECUTE-9 | In progress |  |
| PR-SEC-9507-VIEWS-21-INVOKER | In progress |  |
| PR-SEC-AUDIT-LOG-INSERT-CHECK | In progress |  |
| PR-SEC-DO-BLOCK-LEGACY-11-BASELINE | In progress | #3695 open |
| PR-SEC-EMAIL-IN-RECEIVE-NO-CALLER-CHECK | In progress | #3698 open |
| PR-SEC-G4-REG-DATA-FOR-DOOR | In progress |  |
| PR-SEC-G4-THREE-TICKS-DOORS | In progress |  |
| PR-SEC-IDM-AUDIT-ADMIN-OVERRIDE-FIX | In progress |  |
| PR-SEC-SHARE-DOOR-REFUSAL-AUDIT-ROLLBACK | In progress | #3696 open |
| PR-SEC-SHARE-RESOLVE-RATE-LIMIT | In progress |  |
| PR-SUP-65 | In progress |  |
| PR-TRIAGE-DROPPED-NOTES-1458 | In progress |  |
| PR-WH-10 | In progress | #1552 #1565 #1579 #1591 #1594 #1600 #1601 #1 open |
| PRES-1 | In progress |  |
| PRES-2 | In progress |  |
| PRESCREEN-NOTES-2004 | Duplicate (see canonical row) |  |
| PRESCREEN-NOTES-2005 | Duplicate (see canonical row) |  |
| PRESCREEN-NOTES-2007 | Duplicate (see canonical row) |  |
| PRESCREEN-NOTES-2009 | Duplicate (see canonical row) |  |
| PRESCREEN-NOTES-2010 | Duplicate (see canonical row) |  |
| PRESCREEN-NOTES-2011 | Duplicate (see canonical row) |  |
| PRESCREEN-NOTES-2012 | Duplicate (see canonical row) |  |
| PRESCREEN-NOTES-2013 | Duplicate (see canonical row) |  |
| PRESCREEN-NOTES-2014 | Duplicate (see canonical row) |  |
| PRESCREEN-NOTES-2036 | Duplicate (see canonical row) |  |
| PRESERVATION-BRANCHES | In progress |  |
| PRINT-LAYOUTS | In progress |  |
| PRLIVE-2164 | In progress |  |
| PRLIVE-2182 | In progress |  |
| PRLIVE-2188 | In progress |  |
| PRLIVE-2358 | In progress |  |
| PROCUREMENT-INVOICE-NO-LINKFILL | In progress |  |
| PROP-CHECKOUT-REPIN-S5 | In progress |  |
| PROP-GITHUB-REGION-SETTINGS | In progress |  |
| PRROW-2642 | In progress |  |
| PRROW-2651 | In progress |  |
| PRROW-2652 | In progress |  |
| PRROW-2653 | In progress |  |
| PRROW-2654 | In progress |  |
| PRROW-2655 | In progress |  |
| PRROW-2656 | In progress |  |
| PRROW-2657 | In progress |  |
| PRROW-2658 | In progress |  |
| PRROW-2659 | In progress |  |
| PRROW-2660 | In progress |  |
| PRROW-2661 | In progress |  |
| PRROW-2662 | In progress |  |
| PRROW-2663 | In progress |  |
| PRROW-2664 | In progress |  |
| PRROW-2665 | In progress |  |
| PRROW-2666 | In progress |  |
| PRROW-2667 | In progress |  |
| PRROW-2668 | Carried by open PR | #2772 #3275 #2876 open |
| PRROW-2669 | In progress |  |
| PRROW-2670 | In progress |  |
| PRROW-2671 | In progress |  |
| PRROW-2672 | In progress |  |
| PRROW-2673 | In progress |  |
| PRROW-2674 | In progress |  |
| PRROW-2675 | In progress |  |
| PRROW-2676 | Done |  |
| PRROW-2677 | In progress |  |
| PRROW-2678 | In progress |  |
| PRROW-2679 | In progress |  |
| PRROW-2680 | In progress |  |
| PRROW-2681 | In progress |  |
| PRROW-2682 | In progress |  |
| PRROW-2683 | In progress |  |
| PRROW-2684 | In progress |  |
| PRROW-2685 | In progress |  |
| PRROW-2686 | In progress |  |
| PRROW-2687 | In progress |  |
| PRROW-2688 | In progress |  |
| PRROW-2689 | Duplicate (see canonical row) |  |
| PRROW-2690 | In progress |  |
| PRROW-2691 | In progress |  |
| PRROW-2692 | In progress |  |
| PRROW-2693 | Done |  |
| PRROW-2694 | In progress |  |
| PRROW-2695 | In progress |  |
| PRROW-2696 | In progress |  |
| PRROW-2697 | In progress |  |
| PRROW-2698 | In progress |  |
| PRROW-2699 | In progress |  |
| PRROW-2700 | In progress |  |
| PRROW-2701 | In progress |  |
| PRROW-2702 | In progress |  |
| PRROW-2703 | In progress |  |
| PRROW-2704 | In progress |  |
| PRROW-2705 | Carried by open PR | #3608 open |
| PRROW-2706 | In progress |  |
| PRROW-2707 | In progress |  |
| PRROW-2708 | In progress |  |
| PRROW-2709 | In progress |  |
| PRROW-2710 | In progress |  |
| PRROW-2711 | In progress |  |
| PRROW-2712 | In progress |  |
| PRROW-2713 | In progress |  |
| PRROW-2714 | In progress |  |
| PRROW-2715 | In progress |  |
| PRROW-2716 | In progress |  |
| PRROW-2717 | In progress |  |
| PRROW-2718 | In progress |  |
| PRROW-2719 | In progress |  |
| PRROW-2720 | In progress |  |
| PRROW-2721 | In progress |  |
| PRROW-2722 | In progress |  |
| PRROW-2723 | Done |  |
| PRROW-2724 | In progress |  |
| PRROW-2726 | In progress |  |
| PRROW-2728 | In progress |  |
| PRROW-2729 | In progress |  |
| PRROW-2730 | In progress |  |
| PRROW-2731 | In progress |  |
| PRROW-2732 | In progress |  |
| PRROW-2733 | In progress |  |
| PRROW-2734 | In progress |  |
| PRROW-2735 | Done |  |
| PRROW-2736 | In progress |  |
| PRROW-2737 | In progress |  |
| PRROW-2739 | Done |  |
| PRROW-2740 | In progress |  |
| PRROW-2741 | In progress |  |
| PRROW-2743 | In progress |  |
| PRROW-2744 | In progress |  |
| PRROW-2745 | In progress |  |
| PRROW-2746 | In progress |  |
| PRROW-2747 | In progress |  |
| PRROW-2748 | In progress |  |
| PRROW-2749 | In progress |  |
| PRROW-2750 | In progress |  |
| PRROW-2754 | In progress |  |
| PRROW-2755 | In progress |  |
| PRROW-2756 | In progress |  |
| PRROW-2757 | In progress |  |
| PRROW-2758 | In progress |  |
| PRROW-2759 | In progress |  |
| PRROW-2760 | Done |  |
| PRROW-2761 | In progress |  |
| PRROW-2762 | In progress |  |
| PRROW-2763 | In progress |  |
| PRROW-2764 | In progress |  |
| PRROW-2765 | In progress |  |
| PRROW-2766 | In progress |  |
| PRROW-2767 | In progress |  |
| PRROW-2768 | In progress |  |
| PRROW-2769 | In progress |  |
| PRROW-2770 | In progress |  |
| PRROW-2771 | In progress |  |
| PRROW-2772 | In progress |  |
| PRROW-2773 | In progress |  |
| PRROW-2774 | In progress |  |
| PRROW-2775 | In progress |  |
| PRROW-2776 | In progress |  |
| PRROW-2777 | In progress |  |
| PRROW-2778 | In progress |  |
| PRROW-2779 | In progress |  |
| PRROW-2780 | In progress |  |
| PRROW-2781 | In progress |  |
| PRROW-2782 | In progress |  |
| PRROW-2783 | In progress |  |
| PRROW-2784 | In progress |  |
| PRROW-2785 | In progress |  |
| PRROW-2786 | In progress |  |
| PRROW-2787 | In progress |  |
| PRROW-2788 | In progress |  |
| PRROW-2789 | In progress |  |
| PRROW-2790 | In progress |  |
| PRROW-2791 | In progress |  |
| PRROW-2792 | In progress |  |
| PRROW-2793 | In progress |  |
| PRROW-2794 | In progress |  |
| PRROW-2795 | In progress |  |
| PRROW-2796 | In progress |  |
| PRROW-2797 | In progress |  |
| PRROW-2798 | In progress |  |
| PRROW-2799 | In progress |  |
| PRROW-2800 | In progress |  |
| PRROW-2801 | In progress |  |
| PRROW-2802 | Done |  |
| PRROW-2803 | In progress |  |
| PRROW-2804 | In progress |  |
| PRROW-2805 | In progress |  |
| PRROW-2806 | In progress |  |
| PRROW-2807 | In progress |  |
| PRROW-2808 | Done |  |
| PW-1 | In progress |  |
| PX-07 | In progress |  |
| Q-01 | In progress |  |
| Q-02 | In progress |  |
| Q-03 | Duplicate (see canonical row) |  |
| Q-04 | In progress |  |
| Q-2847-CPE | Cancelled |  |
| R-02 | In progress |  |
| R-03 | In progress |  |
| R-04 | In progress |  |
| R-05 | In progress |  |
| R-07 | In progress |  |
| R-09 | In progress |  |
| R-1 | In progress |  |
| R-10 | In progress |  |
| R-11 | In progress |  |
| R-12 | In progress |  |
| R-2 | In progress |  |
| R-3 | In progress |  |
| R-32 | In progress |  |
| R-4 | Carried by open PR | #2384 open |
| R-5 | In progress |  |
| R-6 | In progress |  |
| R-7 | In progress |  |
| R-8 | In progress |  |
| R-9 | In progress |  |
| R11-1 | In progress |  |
| R11-2 | In progress |  |
| R11-3 | In progress |  |
| R11-4 | In progress |  |
| R11-5 | In progress |  |
| R11-6 | In progress |  |
| R2-1 | In progress |  |
| R2-10 | In progress |  |
| R2-11 | In progress |  |
| R2-12 | In progress |  |
| R2-13 | In progress |  |
| R2-14 | In progress |  |
| R2-15 | In progress |  |
| R2-2 | In progress |  |
| R2-3 | In progress |  |
| R2-4 | In progress |  |
| R2-5 | In progress |  |
| R2-6 | In progress |  |
| R2-7 | In progress |  |
| R2-8 | In progress |  |
| R2-9 | In progress |  |
| R3-1 | In progress |  |
| R3-10 | In progress |  |
| R3-11 | In progress |  |
| R3-12 | In progress |  |
| R3-13 | In progress |  |
| R3-13A | In progress |  |
| R3-14 | In progress |  |
| R3-14A | In progress |  |
| R3-14B | In progress |  |
| R3-15 | In progress |  |
| R3-16 | In progress |  |
| R3-17 | Done |  |
| R3-18 | In progress |  |
| R3-18-MERGE-HELD | Carried by open PR | #2353 open |
| R3-19 | In progress |  |
| R3-1A | In progress |  |
| R3-2 | In progress |  |
| R3-20 | In progress |  |
| R3-21 | Done |  |
| R3-21A | In progress |  |
| R3-22 | In progress |  |
| R3-23 | Done |  |
| R3-24 | In progress |  |
| R3-25 | In progress |  |
| R3-26 | In progress |  |
| R3-27 | In progress |  |
| R3-27A | In progress |  |
| R3-28 | In progress |  |
| R3-29 | In progress |  |
| R3-2A | In progress |  |
| R3-3 | In progress |  |
| R3-30 | In progress |  |
| R3-31 | In progress |  |
| R3-32 | In progress |  |
| R3-33 | In progress |  |
| R3-34 | In progress |  |
| R3-35 | In progress |  |
| R3-36 | In progress |  |
| R3-37 | In progress |  |
| R3-38 | In progress |  |
| R3-39 | In progress |  |
| R3-3A | In progress |  |
| R3-3B | In progress |  |
| R3-4 | In progress |  |
| R3-40 | In progress |  |
| R3-40-FR12 | Carried by open PR | #2357 #2049 #2073 open |
| R3-5 | In progress |  |
| R3-5A | In progress |  |
| R3-6 | Done |  |
| R3-7 | In progress |  |
| R3-8 | In progress |  |
| R3-8A | In progress |  |
| R3-9 | In progress |  |
| R3-9F | In progress |  |
| R3-9R | In progress |  |
| R3-A | In progress |  |
| R3-B | In progress |  |
| R3-C | In progress |  |
| R3-X2-23A | Duplicate (see canonical row) |  |
| R9-BUILD-1423 | Carried by open PR | #1423 open |
| R9-BUILD-1838 | In progress |  |
| RC-UNCARRIED-alerts | In progress |  |
| RC-UNCARRIED-canvas | In progress |  |
| RC-UNCARRIED-designs | In progress |  |
| RC-UNCARRIED-join | In progress |  |
| RC-UNCARRIED-layout | In progress |  |
| RC-UNCARRIED-pdf-arabic | In progress |  |
| RC-UNCARRIED-public-share | In progress |  |
| RC-UNCARRIED-xlsx | In progress |  |
| REBUILD-778 | Carried by open PR | #1577 #1681 #1703 #1772 open |
| REBUILD-803 | Carried by open PR | #1577 #1703 #1732 #1772 #2772 open |
| REBUILD-BRN-15B-PR-WEB | In progress |  |
| REBUILD-FR2-AR-GUIDE | Carried by open PR | #1720 #1723 #1767 #1771 #1814 #1816 open |
| REBUILD-P-1514-1517-AGG-FACETS-MENUS | Carried by open PR | #3367 open |
| REBUILD-P-1863-1865-1866-SERVER | Carried by open PR | #3368 #3369 #3370 open |
| REBUILD-PR-2310-SAVED-VIEWS | Superseded |  |
| REC-4-8-PR-L1 | In progress |  |
| REC-4-8-PR-L2 | In progress |  |
| REC-4-8-PR-L3 | In progress |  |
| REC-FIBER-CABLE-TYPE | In progress |  |
| REC-FIBER-FIBER-COUNT | In progress |  |
| REC-FIBER-FIBER-MODE | In progress |  |
| REC-FIBER-FIBER-STATUS-CATALOGUE | In progress |  |
| REC-FIBER-OLT-PORT | In progress |  |
| REC-FIBER-OTDR-LOSS-DB | In progress |  |
| REC-FIBER-P0 | In progress |  |
| REC-FIBER-ROUTE-LENGTH-KM | In progress |  |
| REC-FIBER-SERVICE-COST | In progress |  |
| REC-FIBER-SERVICE-ORDER-REF | In progress |  |
| REC-FIBER-SPLITTER-REF | In progress |  |
| REC-FIBER-TEST-EVIDENCE-FILE | In progress |  |
| REC-FIBER-TEST-REPORT-REF | In progress |  |
| REC-GRID-APPLICATION-NO | In progress |  |
| REC-GRID-CAPACITY-KVA | In progress |  |
| REC-GRID-CAPACITY-KW | In progress |  |
| REC-GRID-CONNECTION-FEE | In progress |  |
| REC-GRID-CONTRACTOR-LINK | In progress |  |
| REC-GRID-DEPOSIT | In progress |  |
| REC-GRID-EVIDENCE-FILE | In progress |  |
| REC-GRID-Grid Power-STATUS | In progress |  |
| REC-GRID-METER-READING-START | In progress |  |
| REC-GRID-METER-TARIFF | In progress |  |
| REC-GRID-METER-TYPE | In progress |  |
| REC-GRID-P0 | In progress |  |
| REC-GRID-PAYMENT-REF | In progress |  |
| REC-GRID-PHASE-TYPE | In progress |  |
| REC-GRID-QUOTE-REF | In progress |  |
| REC-GRID-UTILITY-ACCOUNT-NO | In progress |  |
| REC-GRID-VOLTAGE-LEVEL | In progress |  |
| REC-P1-3028-CURRENCY | In progress |  |
| REC-P1-3028-EXPECTED-DELIVERY-DATE | In progress |  |
| REC-P1-3028-PAYMENT-TERMS | In progress |  |
| REC-P1-3028-PO-FILE | In progress |  |
| REC-P1-3028-PR-VALUE | In progress |  |
| REC-P1-3028-SUPPLIER-PARTY | In progress |  |
| REC-P1-3028-VAT-AMOUNT | In progress |  |
| REC-P1-3029-ADDRESS | In progress |  |
| REC-P1-3029-BANK-ACCOUNT-NO | In progress |  |
| REC-P1-3029-BANK-NAME | In progress |  |
| REC-P1-3029-CONTACT-EMAIL | In progress |  |
| REC-P1-3029-CONTACT-PHONE | In progress |  |
| REC-P1-3029-CONTRACT-CURRENCY | In progress |  |
| REC-P1-3029-CONTRACT-VALUE | In progress |  |
| REC-P1-3030-FEE-RECEIPT-REF | In progress |  |
| REC-P1-3030-ISSUING-AUTHORITY | In progress |  |
| REC-P1-3030-NA-APPROVED-BY-USER | In progress |  |
| REC-P1-3030-PERMIT-FEE | In progress |  |
| REC-P1-3030-PERMIT-FILE | In progress |  |
| REC-P1-3030-RENEWAL-OF | In progress |  |
| REC-P1-3030-RENEWAL-REMINDER-DATE | In progress |  |
| REC-P1-3031-ISSUES-ESCALATED-TO | In progress |  |
| REC-P1-3031-ISSUES-ESCALATION-DATE | In progress |  |
| REC-P1-3031-ISSUES-EVIDENCE-FILE | In progress |  |
| REC-P1-3031-ISSUES-IMPACT | In progress |  |
| REC-P1-3031-ISSUES-PRIORITY | In progress |  |
| REC-P1-3031-QUALITY-EVIDENCE-FILE | In progress |  |
| REC-P1-3031-QUALITY-INSPECTOR | In progress |  |
| REC-P1-3031-QUALITY-REINSPECTION-DATE | In progress |  |
| REC-P1-3031-QUALITY-REWORK-COST | In progress |  |
| REC-P1-3032-CHANGE-CHANGE-FILE | In progress |  |
| REC-P1-3032-CHANGE-CLOSURE-DATE | In progress |  |
| REC-P1-3032-CHANGE-COST-IMPACT | In progress |  |
| REC-P1-3032-CHANGE-IMPLEMENTATION-DATE | In progress |  |
| REC-P1-3032-CHANGE-IMPLEMENTER | In progress |  |
| REC-P1-3032-CHANGE-REQUESTER | In progress |  |
| REC-P1-3032-CHANGE-RISK-IMPACT | In progress |  |
| REC-P1-3032-CHANGE-ROLLBACK-PLAN | In progress |  |
| REC-P1-3032-CHANGE-SCHEDULE-IMPACT-DAYS | In progress |  |
| REC-P1-3032-CHANGE-SCOPE-IMPACT | In progress |  |
| REC-P1-3032-CHANGE-VERIFICATION-DATE | In progress |  |
| REC-P1-3032-RISKS-CONTINGENCY-COST | In progress |  |
| REC-P1-3032-RISKS-CONTINGENCY-TIME-DAYS | In progress |  |
| REC-P1-3032-RISKS-MATERIALIZED-RECORD | In progress |  |
| REC-P1-3032-RISKS-RESIDUAL-IMPACT | In progress |  |
| REC-P1-3032-RISKS-RESIDUAL-PROBABILITY | In progress |  |
| REC-P1-3032-RISKS-RESIDUAL-SCORE | In progress |  |
| REC-P1-3033-CURRENCY | In progress |  |
| REC-P1-3033-DELIVERY-NOTE-FILE | In progress |  |
| REC-P1-3033-RECEIVER | In progress |  |
| REC-P1-3033-STORE-LOCATION | In progress |  |
| REC-P1-3033-STOREKEEPER | In progress |  |
| REC-P1-3033-SUPPLIER-PARTY | In progress |  |
| REC-P1-3033-TOTAL-VALUE | In progress |  |
| REC-P1-3034-DELIVERABLES-ACCEPTOR | In progress |  |
| REC-P1-3034-DELIVERABLES-REVIEWER | In progress |  |
| REC-P1-3034-DELIVERABLES-REVISION-NO | In progress |  |
| REC-P1-3034-DELIVERABLES-SUBMITTER | In progress |  |
| REC-P1-3034-HANDOVER-ACCEPTANCE-CONDITIONS | In progress |  |
| REC-P1-3034-HANDOVER-ACCEPTANCE-EXCEPTIONS | In progress |  |
| REC-P1-3034-HANDOVER-HOTO-PACKAGE-FILE | In progress |  |
| REC-P1-3034-HANDOVER-OM-ACCEPTED-BY-USER | In progress |  |
| REC-P1-3034-HANDOVER-OPEN-SNAGS-COUNT | In progress |  |
| REC-P1-3034-HANDOVER-RECEIVING-PARTY | In progress |  |
| REC-P1-3035-AS-BUILT-CHECKER | In progress |  |
| REC-P1-3035-AS-BUILT-DRAWINGS-FILE | In progress |  |
| REC-P1-3035-AS-BUILT-INSTALLER | In progress |  |
| REC-P1-3035-AS-BUILT-PIM | In progress |  |
| REC-P1-3035-AS-BUILT-REVISION-DATE | In progress |  |
| REC-P1-3035-AS-BUILT-REVISION-NO | In progress |  |
| REC-P1-3035-AS-BUILT-TESTER | In progress |  |
| REC-P1-3035-AS-BUILT-THROUGHPUT-MBPS | In progress |  |
| REC-P1-3035-AS-BUILT-VSWR | In progress |  |
| REC-P1-3035-MEETINGS-CHAIR | In progress |  |
| REC-P1-3035-MEETINGS-DISTRIBUTION-LIST | In progress |  |
| REC-P1-3035-MEETINGS-DURATION-MINUTES | In progress |  |
| REC-P1-3035-MEETINGS-END-TIME | In progress |  |
| REC-P1-3035-MEETINGS-START-TIME | In progress |  |
| REC-P1-3035-MEETINGS-VENUE | In progress |  |
| REC-P1-3036-ACQUISITION-ACCESS-ROAD | In progress |  |
| REC-P1-3036-ACQUISITION-CONTRACT-FILE | In progress |  |
| REC-P1-3036-ACQUISITION-DEPOSIT | In progress |  |
| REC-P1-3036-ACQUISITION-LEASE-TERM-MONTHS | In progress |  |
| REC-P1-3036-ACQUISITION-PAYMENT-FREQUENCY | In progress |  |
| REC-P1-3036-ACQUISITION-PLOT-AREA-SQM | In progress |  |
| REC-P1-3036-ACQUISITION-POWER-AVAILABLE | In progress |  |
| REC-P1-3036-ACQUISITION-RENT-AMOUNT | In progress |  |
| REC-P1-3036-ACQUISITION-RENT-CURRENCY | In progress |  |
| REC-P1-3036-RF-DESIGN-ANTENNA-GAIN | In progress |  |
| REC-P1-3036-RF-DESIGN-ANTENNA-MODEL | In progress |  |
| REC-P1-3036-RF-DESIGN-ANTENNA-VENDOR | In progress |  |
| REC-P1-3036-RF-DESIGN-CHANNEL | In progress |  |
| REC-P1-3036-RF-DESIGN-EIRP-DBM | In progress |  |
| REC-P1-3036-RF-DESIGN-FREQUENCY-BAND | In progress |  |
| REC-P1-3036-RF-DESIGN-LINK-BUDGET-FILE | In progress |  |
| REC-P1-3036-RF-DESIGN-TSSR-FILE | In progress |  |
| REC-P1-3037-DISMANTLE-DISMANTLE-COST | In progress |  |
| REC-P1-3037-DISMANTLE-DISPOSAL-METHOD | In progress |  |
| REC-P1-3037-DISMANTLE-RECOVERED-MATERIALS | In progress |  |
| REC-P1-3037-DISMANTLE-RESTORATION-VERIFIED | In progress |  |
| REC-P1-3037-DISMANTLE-RFD-FILE | In progress |  |
| REC-P1-3037-INCIDENTS-ACTION-DUE-DATE | In progress |  |
| REC-P1-3037-INCIDENTS-ACTION-OWNER | In progress |  |
| REC-P1-3037-INCIDENTS-AUTHORITY-REF | In progress |  |
| REC-P1-3037-INCIDENTS-EVIDENCE-FILE | In progress |  |
| REC-P1-3037-INCIDENTS-INJURED-NAMES | In progress |  |
| REC-P1-3037-INCIDENTS-LOCATION-DETAIL | In progress |  |
| REC-P1-3037-INCIDENTS-REPORTER | In progress |  |
| REC-P1-3037-INCIDENTS-WITNESS | In progress |  |
| REC-P1-3037-LESSONS-LEARNED-ACTION-DUE-DATE | In progress |  |
| REC-P1-3037-LESSONS-LEARNED-APPLIED-TO-SITES | In progress |  |
| REC-P1-3037-LESSONS-LEARNED-EFFECTIVENESS-CHECKED | In progress |  |
| REC-P1-3037-LESSONS-LEARNED-EVIDENCE-FILE | In progress |  |
| REC-P1-3037-LESSONS-LEARNED-LESSON-OWNER | In progress |  |
| REC-P1-3038-CONTRACT-BOQ-CURRENCY | In progress |  |
| REC-P1-3038-CONTRACT-BOQ-EFFECTIVE-DATE | In progress |  |
| REC-P1-3038-CONTRACT-BOQ-LINE-STATUS | In progress |  |
| REC-P1-3038-CONTRACT-BOQ-LINE-TOTAL | In progress |  |
| REC-P1-3038-CONTRACT-BOQ-MEASURED-QTY | In progress |  |
| REC-P1-3038-CONTRACT-BOQ-REVISION-NO | In progress |  |
| REC-P1-3038-INVOICES-APPROVAL-DATE | In progress |  |
| REC-P1-3038-INVOICES-APPROVER | In progress |  |
| REC-P1-3038-INVOICES-CURRENCY | In progress |  |
| REC-P1-3038-INVOICES-PAID-AMOUNT | In progress |  |
| REC-P1-3038-INVOICES-PAYMENT-METHOD | In progress |  |
| REC-P1-3038-INVOICES-VAT-AMOUNT | In progress |  |
| REC-P1-3038-INVOICES-VAT-RATE | In progress |  |
| REC-P1-3038-TOOLS-EQUIPMENT-CERTIFICATE-FILE | In progress |  |
| REC-P1-3038-TOOLS-EQUIPMENT-LOCATION | In progress |  |
| REC-P1-3038-TOOLS-EQUIPMENT-MAINTENANCE-HISTORY | In progress |  |
| REC-P1-3038-TOOLS-EQUIPMENT-PURCHASE-DATE | In progress |  |
| REC-P1-3038-TOOLS-EQUIPMENT-PURCHASE-PRICE | In progress |  |
| REC-P1-3038-TOOLS-EQUIPMENT-SUPPLIER | In progress |  |
| REC-P1-3038-TOOLS-EQUIPMENT-WARRANTY-EXPIRY | In progress |  |
| REC-P1-3038-WARRANTY-DLP-CLAIM-AMOUNT | In progress |  |
| REC-P1-3038-WARRANTY-DLP-CLAIM-CURRENCY | In progress |  |
| REC-P1-3038-WARRANTY-DLP-DLP-END-DATE | In progress |  |
| REC-P1-3038-WARRANTY-DLP-DLP-START-DATE | In progress |  |
| REC-P1-3038-WARRANTY-DLP-REMINDER-DATE | In progress |  |
| REC-P1-3038-WARRANTY-DLP-RETENTION-AMOUNT | In progress |  |
| REC-P1-3038-WARRANTY-DLP-RETENTION-RELEASE-DATE | In progress |  |
| REC-P1-3039-CAR-DISPATCHER-BOOKING-APPROVER | In progress |  |
| REC-P1-3039-CAR-DISPATCHER-CANCELLATION-DATE | In progress |  |
| REC-P1-3039-CAR-DISPATCHER-CANCELLATION-REASON | In progress |  |
| REC-P1-3039-CAR-DISPATCHER-DRIVER-LICENCE-EXPIRY | In progress |  |
| REC-P1-3039-CAR-DISPATCHER-DRIVER-LICENCE-NO | In progress |  |
| REC-P1-3039-CAR-DISPATCHER-FUEL-LITERS | In progress |  |
| REC-P1-3039-CAR-DISPATCHER-ODOMETER-END | In progress |  |
| REC-P1-3039-CAR-DISPATCHER-ODOMETER-START | In progress |  |
| REC-P1-3039-CAR-DISPATCHER-SEATS | In progress |  |
| REC-P1-3039-CAR-DISPATCHER-TRIP-COST | In progress |  |
| REC-P1-3039-FINANCIAL-ADVANCES-APPROVAL-DATE | In progress |  |
| REC-P1-3039-FINANCIAL-ADVANCES-APPROVER | In progress |  |
| REC-P1-3039-FINANCIAL-ADVANCES-BUDGET-REF | In progress |  |
| REC-P1-3039-FINANCIAL-ADVANCES-RECEIPT-VERIFIED | In progress |  |
| REC-P1-3039-FINANCIAL-ADVANCES-SETTLEMENT-DATE | In progress |  |
| REC-P1-3039-FINANCIAL-ADVANCES-WRITE-OFF | In progress |  |
| REC-REGISTERS-4-8-FIELDS | In progress |  |
| REC-RELATIONS-DATARESET | In progress |  |
| REG-BAR | Carried by open PR | #1760 #1762 #2390 open |
| REG-CARD | Carried by open PR | #2390 #2395 open |
| REG-COLUMNS-EDITORS | In progress |  |
| REG-EDITORS-5 | In progress |  |
| REG-LINK-CATALOGUE-FIELDS | In progress |  |
| REG-LOOKUP-SEARCH | In progress |  |
| REG-NEW-IMPACT | In progress |  |
| REG-NEW-TRIG-CHAIM | Duplicate (see canonical row) |  |
| REG-NEW-TRIG-CHAIN | In progress |  |
| REG-NEW-TRIG-CHAIN-REQUIRE-UPLOAD | Carried by open PR | #2025 #2375 open |
| REG-NEW-TRIG-Q7 | In progress |  |
| REG-NEW-TRIG-STATE | In progress |  |
| REG-PROP-1 | Dropped (recorded) |  |
| REG-PROP-10 | In progress |  |
| REG-PROP-2 | In progress |  |
| REG-PROP-3 | In progress |  |
| REG-PROP-4 | In progress |  |
| REG-PROP-5 | In progress |  |
| REG-PROP-6 | In progress |  |
| REG-PROP-7 | In progress |  |
| REG-PROP-8 | In progress |  |
| REG-PROP-9 | Carried by open PR | #2016 open |
| REL-1120-REGISTER-ENTRY | In progress |  |
| REN-1 | In progress |  |
| REN-1a | In progress |  |
| REN-1b | In progress |  |
| REN-1c | In progress |  |
| REN-1d | In progress |  |
| REN-1e | In progress |  |
| REN-1g | In progress |  |
| REN-1i | In progress |  |
| REN-R1 | In progress |  |
| REN-R13 | In progress |  |
| REN-R14 | In progress |  |
| REN-R2 | In progress |  |
| REN-R3 | In progress |  |
| REN-R4 | In progress |  |
| REN-R5 | In progress |  |
| REN-S1 | In progress |  |
| REN-S2 | In progress |  |
| REN-S3 | In progress |  |
| RENDER-TS-CLOSE-SCAN | In progress |  |
| REP1-L1-L3-L13-I6 | Done |  |
| REP1-L11 | In progress |  |
| REP1-L12 | In progress |  |
| REP1-L14 | In progress |  |
| REP1-L4 | In progress |  |
| REP1-L5-L7-I1-I3-I7 | In progress |  |
| REP1-L9-L10-I8 | Done |  |
| REP1-M1 | Done |  |
| REP1-M2 | Done |  |
| REP1-M3 | In progress |  |
| REP1-M4 | Done |  |
| REP1-M5 | In progress |  |
| REP1-P-H1 | Done |  |
| REP1-P-H2 | In progress |  |
| REP1-P-H3 | In progress |  |
| REP1-P-H4 | In progress |  |
| REP1-P-L1 | In progress |  |
| REP1-P-L10 | Closed - carried, awaiting merge |  |
| REP1-P-L11 | Done |  |
| REP1-P-L12 | In progress |  |
| REP1-P-L2 | Done |  |
| REP1-P-L3 | In progress |  |
| REP1-P-L4 | In progress |  |
| REP1-P-L5 | In progress |  |
| REP1-P-L7 | In progress |  |
| REP1-P-L8 | In progress |  |
| REP1-P-L9 | In progress |  |
| REP1-P-M1 | In progress |  |
| REP1-P-M2 | In progress |  |
| REP1-P-M3 | In progress |  |
| REP1-P-M3-P-M5 | In progress |  |
| REP1-P-M4 | Carried by open PR |  |
| REP1-P-M5 | In progress |  |
| REP1-P-M6-P-L6 | In progress |  |
| REP1-P-M7 | In progress |  |
| REP1-V1 | In progress |  |
| REP1-V10 | Done |  |
| REP1-V11 | In progress |  |
| REP1-V2 | In progress |  |
| REP1-V2-V11 | In progress |  |
| REP1-V3 | In progress |  |
| REP1-V4 | In progress |  |
| REP1-V5 | In progress |  |
| REP1-V6 | In progress |  |
| REP1-V7 | In progress |  |
| REP1-V8 | In progress |  |
| REP1-V9 | In progress |  |
| REP2-A1 | In progress |  |
| REP2-A10 | In progress |  |
| REP2-A2 | In progress |  |
| REP2-A3 | In progress |  |
| REP2-A4 | In progress |  |
| REP2-A5 | In progress |  |
| REP2-A6 | In progress |  |
| REP2-A7 | In progress |  |
| REP2-A8 | In progress |  |
| REP2-A9 | In progress |  |
| REP2-F1 | In progress |  |
| REP2-F2 | In progress |  |
| REP2-F4 | In progress |  |
| REP2-F5 | In progress |  |
| REP2-F6 | In progress |  |
| REP2-F7 | In progress |  |
| REP2-F8 | Done |  |
| REP2-R1 | In progress |  |
| REP2-R10 | In progress |  |
| REP2-R11 | In progress |  |
| REP2-R2 | In progress |  |
| REP2-R3 | In progress |  |
| REP2-R4 | In progress |  |
| REP2-R5 | In progress |  |
| REP2-R6 | In progress |  |
| REP2-R7 | In progress |  |
| REP2-R8 | In progress |  |
| REP2-R9 | In progress |  |
| REPAIR-2376 | In progress |  |
| REPAIR-MIRROR-1 | In progress |  |
| REPORTS-STATES-TOKENS | In progress |  |
| RESTACK-1751-ON-3474 | In progress |  |
| RESTACK-44 | Done |  |
| RESTACK-MAIN-63 | In progress |  |
| RESTORE-1821 | In progress |  |
| RET-TEST-FIX-1811 | In progress |  |
| REV-L3-RESET-TIMING | Closed - carried, awaiting merge |  |
| REV-L5-CI-ENV | Closed - carried, awaiting merge |  |
| REV-PL3-OIDC | Closed - carried, awaiting merge |  |
| REVIEW-Grid Power | Done |  |
| REVIEW-JSON-DUP | In progress |  |
| REVIEW-LEFT-1 | In progress |  |
| REVIEW-LEFT-10 | Duplicate (see canonical row) |  |
| REVIEW-LEFT-11 | Duplicate (see canonical row) |  |
| REVIEW-LEFT-12 | In progress |  |
| REVIEW-LEFT-13 | In progress |  |
| REVIEW-LEFT-14 | Done |  |
| REVIEW-LEFT-15 | Done |  |
| REVIEW-LEFT-16 | In progress |  |
| REVIEW-LEFT-17 | In progress |  |
| REVIEW-LEFT-18 | Done |  |
| REVIEW-LEFT-19 | In progress |  |
| REVIEW-LEFT-2 | In progress |  |
| REVIEW-LEFT-20 | Done |  |
| REVIEW-LEFT-21 | Done |  |
| REVIEW-LEFT-22 | Duplicate (see canonical row) |  |
| REVIEW-LEFT-23 | Done |  |
| REVIEW-LEFT-23D | In progress |  |
| REVIEW-LEFT-3 | In progress |  |
| REVIEW-LEFT-4 | In progress |  |
| REVIEW-LEFT-5 | In progress |  |
| REVIEW-LEFT-6 | In progress |  |
| REVIEW-LEFT-7 | In progress |  |
| REVIEW-LEFT-8 | In progress |  |
| REVIEW-LEFT-9 | Duplicate (see canonical row) |  |
| REVIEW-ZERO-MISSING-170 | Closed - carried, awaiting merge |  |
| RN-1 | In progress |  |
| RPT-1 | In progress |  |
| RPT-10 | In progress |  |
| RPT-11 | Done |  |
| RPT-12 | In progress |  |
| RPT-13 | In progress |  |
| RPT-14 | In progress |  |
| RPT-15 | In progress |  |
| RPT-16 | In progress |  |
| RPT-2 | In progress |  |
| RPT-3 | Duplicate (see canonical row) |  |
| RPT-4 | In progress |  |
| RPT-5 | In progress |  |
| RPT-6 | Duplicate (see canonical row) |  |
| RPT-7 | In progress |  |
| RPT-8 | In progress |  |
| RPT-9 | In progress |  |
| RTL-MIRROR | In progress |  |
| RULE-1 | In progress |  |
| RULE-1-NO-IDLE | In progress |  |
| RULE-2 | In progress |  |
| RULE-2-NO-PARTIAL-PR | In progress |  |
| RULE-COVERAGE-READINESS-20261206 | In progress |  |
| RULE-PR-TITLES-ENGLISH | In progress |  |
| RV-1 | In progress |  |
| S-1 | In progress |  |
| S-10 | In progress |  |
| S-11 | In progress |  |
| S-12 | In progress |  |
| S-13 | Done |  |
| S-13b | Dropped (recorded) |  |
| S-13c | In progress |  |
| S-2 | In progress |  |
| S-3 | Done |  |
| S-4 | In progress |  |
| S-5 | In progress |  |
| S-6 | Done |  |
| S-7 | Done |  |
| S-8 | In progress |  |
| S-9 | In progress |  |
| SC-09 | In progress |  |
| SC-1 | In progress |  |
| SC-13 | Done |  |
| SC-2 | In progress |  |
| SC-21 | In progress |  |
| SC-26 | In progress |  |
| SC-27 | In progress |  |
| SEC-1 | Closed - carried, awaiting merge |  |
| SEC-2 | In progress |  |
| SEC-2369-INSTALLER-MFA | In progress |  |
| SEC-3 | Done |  |
| SEC-3453-CAP-IMPROVEMENT | In progress |  |
| SEC-3597-ACTION-SHA-PIN | In progress |  |
| SEC-4 | In progress |  |
| SEC-9507-CI-OWNER-GRANT-CHECK | In progress |  |
| SEC-9507-DOOR-PRS-OWNER-CHAIN | In progress |  |
| SEC-9507-DYNAMIC-EXECUTE-9 | In progress |  |
| SEC-9507-IDENTITY-TABLE-RULE | In progress |  |
| SEC-9507-IDM-AUDIT-GRANT | In progress |  |
| SEC-9507-MIGRATOR-DO-BLOCK-RULE | In progress |  |
| SEC-9507-VIEWS-21-INVOKER | In progress |  |
| SEC-ASVS | In progress |  |
| SEC-AUDIT-LOG-INSERT-CHECK | In progress |  |
| SEC-CALENDAR-LOG | Done |  |
| SEC-CODEQL | Carried by open PR | #3597 open |
| SEC-CODEQL-EXTENDED | In progress |  |
| SEC-DEFINER-GATE-FIXED-AUDIT-NAMES-RULE | In progress |  |
| SEC-DO-BLOCK-LEGACY-11-BASELINE | Carried by open PR | #3695 open |
| SEC-EMAIL-IN-RECEIVE-NO-CALLER-CHECK | Carried by open PR | #3698 open |
| SEC-FIELD-AT-REST | Done |  |
| SEC-FIX-2508 | Duplicate (see canonical row) |  |
| SEC-FIX-2689 | Duplicate (see canonical row) |  |
| SEC-FIX-2836-BASELINE | Duplicate (see canonical row) |  |
| SEC-FIX-3320 | Duplicate (see canonical row) |  |
| SEC-FIX-3405 | Duplicate (see canonical row) |  |
| SEC-FIX-886 | Duplicate (see canonical row) |  |
| SEC-FIX-INBOUND | Duplicate (see canonical row) |  |
| SEC-G4-REG-DATA-FOR-DOOR | In progress |  |
| SEC-G4-THREE-TICKS-DOORS | In progress |  |
| SEC-GATE-2508 | In progress |  |
| SEC-GATE-2689 | Carried by open PR | #2689 open |
| SEC-GATE-2836 | In progress |  |
| SEC-GATE-853 | In progress |  |
| SEC-IDM-AUDIT-ADMIN-OVERRIDE-FIX | In progress |  |
| SEC-L1 | In progress |  |
| SEC-L10 | Carried by open PR | #3382 open |
| SEC-L11 | Done |  |
| SEC-L2 | Done |  |
| SEC-L3 | Done |  |
| SEC-L4 | Carried by open PR | #3588 open |
| SEC-L5 | Carried by open PR | #3577 #3579 open |
| SEC-L6 | In progress |  |
| SEC-L7 | In progress |  |
| SEC-L8 | Carried by open PR | #3587 open |
| SEC-LOCKOUT-LIMITS-SETTINGS | In progress |  |
| SEC-M1 | In progress |  |
| SEC-M2-GRANTS-ATOMIC | In progress |  |
| SEC-M3 | Carried by open PR | #3594 open |
| SEC-M4 | Done |  |
| SEC-OWASP | In progress |  |
| SEC-OWASP-CLAUDE-20261206 | In progress |  |
| SEC-PL-1280 | In progress |  |
| SEC-PL-1751 | In progress |  |
| SEC-PL-1789 | In progress |  |
| SEC-PL-1916 | In progress |  |
| SEC-PL-1917 | In progress |  |
| SEC-PL-1927 | In progress |  |
| SEC-PL-2799 | In progress |  |
| SEC-PL-3102 | In progress |  |
| SEC-PL-3109 | In progress |  |
| SEC-PL-3148 | In progress |  |
| SEC-PL-3149 | In progress |  |
| SEC-PL-3331 | In progress |  |
| SEC-PL-3393 | In progress |  |
| SEC-PL-3404 | In progress |  |
| SEC-PL-3410 | In progress |  |
| SEC-PL-3417 | In progress |  |
| SEC-PL-3418 | In progress |  |
| SEC-PL-3422 | In progress |  |
| SEC-PL-3425 | Duplicate (see canonical row) |  |
| SEC-PL-3426 | In progress |  |
| SEC-PL-3427 | In progress |  |
| SEC-PL-3433 | In progress |  |
| SEC-PL-3437 | In progress |  |
| SEC-PL-3443 | In progress |  |
| SEC-PL-3453 | In progress |  |
| SEC-PL-3455 | In progress |  |
| SEC-PL-3471 | In progress |  |
| SEC-PL-3474-2860 | In progress |  |
| SEC-PL-3488 | In progress |  |
| SEC-PL-3503 | In progress |  |
| SEC-PL-3539 | In progress |  |
| SEC-PL-853 | In progress |  |
| SEC-PL-886 | In progress |  |
| SEC-PL-968 | In progress |  |
| SEC-PMIS-APP-DIRECT-EXECUTE-32-CLEANUP | In progress |  |
| SEC-SAML-IDP-GATE | Duplicate (see canonical row) |  |
| SEC-SHARE-DOOR-REFUSAL-AUDIT-ROLLBACK | Carried by open PR | #3696 open |
| SEC-SHARE-RESOLVE-RATE-LIMIT | In progress |  |
| SEC-WEBHOOK-INBOUND-PULL-ADOPT | In progress |  |
| SEC-WEBHOOK-SSRF | Done |  |
| SEC-ZAP-ISOLATED | In progress |  |
| SEQ-4267-MAIL-INBOUND | Carried by open PR |  |
| SET-DEEP-1 | Carried by open PR | #2608 #2482 #2140 open |
| SET-DEEP-10 | In progress |  |
| SET-DEEP-11 | In progress |  |
| SET-DEEP-12 | Carried by open PR | #2027 open |
| SET-DEEP-12A | Carried by open PR | #2029 #2279 open |
| SET-DEEP-12A-LIT-1 | Carried by open PR | #2330 open |
| SET-DEEP-12A-LIT-2 | Carried by open PR | #2330 open |
| SET-DEEP-13 | In progress |  |
| SET-DEEP-14 | In progress |  |
| SET-DEEP-15 | In progress |  |
| SET-DEEP-16 | Carried by open PR | #2815 open |
| SET-DEEP-17 | In progress |  |
| SET-DEEP-18 | Carried by open PR | #2217 open |
| SET-DEEP-19 | Carried by open PR | #1384 open |
| SET-DEEP-19-S0 | In progress |  |
| SET-DEEP-19-S1 | In progress |  |
| SET-DEEP-19-S2A | In progress |  |
| SET-DEEP-19-S2B | In progress |  |
| SET-DEEP-19-S2C | In progress |  |
| SET-DEEP-19-S3 | In progress |  |
| SET-DEEP-2 | Done |  |
| SET-DEEP-20 | Carried by open PR | #2116 #2140 open |
| SET-DEEP-21 | Carried by open PR | #2213 #2823 #2140 open |
| SET-DEEP-22 | Carried by open PR | #2069 #2140 open |
| SET-DEEP-23 | Carried by open PR | #2036 open |
| SET-DEEP-24 | In progress |  |
| SET-DEEP-25 | Carried by open PR | #2043 #2140 open |
| SET-DEEP-25-FLAG-EDIT-HELD | Carried by open PR | #2043 open |
| SET-DEEP-26 | Carried by open PR | #2041 #2140 open |
| SET-DEEP-27 | Carried by open PR | #2036 open |
| SET-DEEP-28 | In progress |  |
| SET-DEEP-3 | Carried by open PR | #2020 open |
| SET-DEEP-4 | In progress |  |
| SET-DEEP-5 | In progress |  |
| SET-DEEP-6 | Carried by open PR | #2029 #2140 open |
| SET-DEEP-7 | In progress |  |
| SET-DEEP-8 | In progress |  |
| SET-DEEP-9 | In progress |  |
| SET-GAP-A | Done |  |
| SET-GAP-B | In progress |  |
| SET-GAP-C | In progress |  |
| SET-GAP-D | In progress |  |
| SET-GAP-E | In progress |  |
| SET-GAP-F | In progress |  |
| SET-GAP-G | In progress |  |
| SET-KEYS-5 | In progress |  |
| SET-PROP-1 | Carried by open PR | #2373 #2140 open |
| SET-PROP-10 | In progress |  |
| SET-PROP-11 | Carried by open PR | #2225 open |
| SET-PROP-12 | Carried by open PR | #2217 open |
| SET-PROP-13 | In progress |  |
| SET-PROP-14 | Carried by open PR | #2213 #2823 open |
| SET-PROP-2 | Carried by open PR | #2022 open |
| SET-PROP-3 | Carried by open PR | #2020 #2140 open |
| SET-PROP-4 | Carried by open PR | #2020 #2140 open |
| SET-PROP-5 | In progress |  |
| SET-PROP-6 | In progress |  |
| SET-PROP-7 | In progress |  |
| SET-PROP-8 | In progress |  |
| SET-PROP-9 | In progress |  |
| SITE-LIST-LIMITS-SETTINGS | In progress |  |
| SL-1 | In progress |  |
| SL-10 | In progress |  |
| SL-11 | In progress |  |
| SL-12 | In progress |  |
| SL-2 | In progress |  |
| SL-2-CALENDAR | In progress |  |
| SL-2-CATCHUP | In progress |  |
| SL-2-DOCLIB | Closed - carried, awaiting merge |  |
| SL-2-PORT | Carried by open PR | #2386 #2392 open |
| SL-2-WEIGHTSETS | In progress |  |
| SL-3 | In progress |  |
| SL-4 | In progress |  |
| SL-5 | In progress |  |
| SL-6 | In progress |  |
| SL-7 | In progress |  |
| SL-8 | In progress |  |
| SL-9 | In progress |  |
| SPECGAP-2018 | Done |  |
| SPECGAP-2050 | In progress |  |
| SPECGAP-2088 | In progress |  |
| SPECGAP-2090 | In progress |  |
| SPECGAP-2092 | In progress |  |
| SPECGAP-2100 | In progress |  |
| SPECGAP-2112 | In progress |  |
| SPECGAP-2113 | In progress |  |
| STAFF-CHECK-GENERICISATION | In progress |  |
| SUP-1 | Done |  |
| SUP-10 | Done |  |
| SUP-11 | Done |  |
| SUP-12 | Done |  |
| SUP-13 | Done |  |
| SUP-14 | Done |  |
| SUP-15 | Done |  |
| SUP-16 | In progress |  |
| SUP-17 | In progress |  |
| SUP-2 | Done |  |
| SUP-20 | Done |  |
| SUP-21 | Done |  |
| SUP-22 | Done |  |
| SUP-23 | Done |  |
| SUP-24 | Done |  |
| SUP-25 | Done |  |
| SUP-26 | Done |  |
| SUP-27 | Done |  |
| SUP-28 | Done |  |
| SUP-29 | In progress |  |
| SUP-3 | Done |  |
| SUP-30 | In progress |  |
| SUP-31 | In progress |  |
| SUP-32 | In progress |  |
| SUP-33 | In progress |  |
| SUP-34 | In progress |  |
| SUP-35 | In progress |  |
| SUP-36 | In progress |  |
| SUP-37 | Done |  |
| SUP-38 | In progress |  |
| SUP-39 | Done |  |
| SUP-4 | Done |  |
| SUP-40 | In progress |  |
| SUP-41 | Done |  |
| SUP-42 | Done |  |
| SUP-43 | Done |  |
| SUP-44 | In progress |  |
| SUP-45 | In progress |  |
| SUP-46 | Done |  |
| SUP-47 | In progress |  |
| SUP-48 | In progress |  |
| SUP-49 | In progress |  |
| SUP-5 | Done |  |
| SUP-50 | Done |  |
| SUP-51 | In progress |  |
| SUP-52 | Done |  |
| SUP-53 | In progress |  |
| SUP-54 | In progress |  |
| SUP-55 | Done |  |
| SUP-56 | Done |  |
| SUP-57 | Closed - carried, awaiting merge |  |
| SUP-58 | Done |  |
| SUP-59 | Done |  |
| SUP-6 | Done |  |
| SUP-60 | Done |  |
| SUP-61 | Done |  |
| SUP-62 | Done |  |
| SUP-63 | In progress |  |
| SUP-64 | In progress |  |
| SUP-65 | Done |  |
| SUP-66 | Done |  |
| SUP-67 | In progress |  |
| SUP-68 | Done |  |
| SUP-69 | Done |  |
| SUP-7 | Done |  |
| SUP-70 | In progress |  |
| SUP-71 | Done |  |
| SUP-72 | In progress |  |
| SUP-73 | In progress |  |
| SUP-74 | In progress |  |
| SUP-75 | In progress |  |
| SUP-76 | In progress |  |
| SUP-77 | In progress |  |
| SUP-78 | In progress |  |
| SUP-79 | In progress |  |
| SUP-8 | Done |  |
| SUP-80 | In progress |  |
| SUP-81 | In progress |  |
| SUP-82 | In progress |  |
| SUP-83 | In progress |  |
| SUP-84 | Done |  |
| SUP-85 | In progress |  |
| SUP-86 | In progress |  |
| SUP-87 | In progress |  |
| SUP-88 | In progress |  |
| SUP-89 | In progress |  |
| SUP-9 | Done |  |
| SWEEP-3490-DUAL-REVOKE | Closed - carried, awaiting merge |  |
| T-3 | In progress |  |
| TB-1 | Done |  |
| TEMPLATE-DOWNLOAD-NOTIFY | In progress |  |
| TEMPLATE-GEN-AUDIT | In progress |  |
| TESTS-ERRPATHS | In progress |  |
| TOUCH-TARGETS | In progress |  |
| TRG-BENCH | Duplicate (see canonical row) |  |
| TRG-DESIGN | In progress |  |
| TRG-F1 | In progress |  |
| TRG-F10 | In progress |  |
| TRG-F11 | In progress |  |
| TRG-F12 | In progress |  |
| TRG-F13 | Carried by open PR |  |
| TRG-F2 | In progress |  |
| TRG-F3 | In progress |  |
| TRG-F4 | In progress |  |
| TRG-F5 | In progress |  |
| TRG-F6 | In progress |  |
| TRG-F7 | In progress |  |
| TRG-F8 | In progress |  |
| TRG-F9 | In progress |  |
| TRG-PROP-1 | In progress |  |
| TRG-PROP-10 | In progress |  |
| TRG-PROP-2 | In progress |  |
| TRG-PROP-3 | In progress |  |
| TRG-PROP-4 | In progress |  |
| TRG-PROP-5 | In progress |  |
| TRG-PROP-6 | In progress |  |
| TRG-PROP-7 | In progress |  |
| TRG-PROP-8 | In progress |  |
| TRG-PROP-9 | In progress |  |
| TRG-REVIEW | Duplicate (see canonical row) |  |
| TRIAGE-DROPPED-NOTES-1458 | In progress |  |
| TRUNCATED-FLAG-RMA-SUPPLIERS | In progress |  |
| U-01 | In progress |  |
| U-02 | In progress |  |
| U-03 | In progress |  |
| U-04 | In progress |  |
| U-05 | In progress |  |
| U-06 | In progress |  |
| U-07 | In progress |  |
| U-08 | In progress |  |
| U-09 | In progress |  |
| U-10 | In progress |  |
| U-11 | In progress |  |
| U-12 | In progress |  |
| U-13 | Carried by open PR | #2280 open |
| U-14 | In progress |  |
| U-15 | In progress |  |
| U-16 | In progress |  |
| U-17 | In progress |  |
| U-18 | In progress |  |
| U-18-PR2 | Duplicate (see canonical row) |  |
| U-19 | In progress |  |
| U-20 | Carried by open PR | #2281 #2291 #2295 #2297 open |
| U-21 | In progress |  |
| U-22 | In progress |  |
| U-22-S1 | Carried by open PR | #2082 #2106 #2042 open |
| U-22-S2 | In progress |  |
| U-22-S3 | In progress |  |
| U-22-S4 | In progress |  |
| U-22-S5 | In progress |  |
| U-23 | In progress |  |
| U-24 | Carried by open PR | #2280 open |
| U-25 | In progress |  |
| U-26 | In progress |  |
| U-27 | In progress |  |
| U18-1 | In progress |  |
| U18-2 | In progress |  |
| U18-3 | In progress |  |
| U18-4 | In progress |  |
| U18-5 | In progress |  |
| U18-6 | In progress |  |
| UI-1 | Carried by open PR | #783 open |
| UI-2 | Done |  |
| USERS-GROUPS-STATES | In progress |  |
| UX-1 | In progress |  |
| UX-10 | In progress |  |
| UX-11 | In progress |  |
| UX-12 | In progress |  |
| UX-13 | In progress |  |
| UX-14 | In progress |  |
| UX-2 | Done |  |
| UX-3 | In progress |  |
| UX-4 | In progress |  |
| UX-5 | In progress |  |
| UX-6 | In progress |  |
| UX-7 | In progress |  |
| UX-8 | In progress |  |
| UX-9 | In progress |  |
| V-1 | In progress |  |
| V-2 | In progress |  |
| V-3 | In progress |  |
| V-4 | In progress |  |
| V-5 | In progress |  |
| V-6 | In progress |  |
| V2REM-1933-USINGTRUE | In progress |  |
| V2REM-3100-TOKENS | In progress |  |
| V2REM-NORLS-15 | In progress |  |
| V2REM-RECHECKS | In progress |  |
| VIS-1 | In progress |  |
| WF-SITE-LOCKS-ERROR | In progress |  |
| WH-1 | Carried by open PR |  |
| WH-10 | Carried by open PR |  |
| WH-11 | Done |  |
| WH-12 | Carried by open PR |  |
| WH-13 | Carried by open PR |  |
| WH-14 | Done |  |
| WH-15 | Carried by open PR |  |
| WH-16 | Carried by open PR |  |
| WH-17 | Carried by open PR |  |
| WH-18 | Carried by open PR |  |
| WH-19 | Carried by open PR |  |
| WH-2 | Carried by open PR |  |
| WH-20 | Carried by open PR |  |
| WH-21 | Carried by open PR |  |
| WH-22 | Carried by open PR |  |
| WH-23 | Carried by open PR |  |
| WH-24 | Carried by open PR |  |
| WH-25 | Carried by open PR |  |
| WH-26 | Carried by open PR |  |
| WH-27 | Carried by open PR |  |
| WH-28 | Carried by open PR |  |
| WH-29 | Carried by open PR |  |
| WH-3 | Carried by open PR |  |
| WH-30 | Carried by open PR |  |
| WH-31 | Carried by open PR |  |
| WH-32 | Carried by open PR |  |
| WH-4 | Carried by open PR |  |
| WH-5 | Carried by open PR |  |
| WH-6 | Done |  |
| WH-7 | Carried by open PR |  |
| WH-8 | Carried by open PR |  |
| WH-9 | Carried by open PR |  |
| WH-ASN | Carried by open PR |  |
| WH-B1 | Carried by open PR |  |
| WH-B2 | Carried by open PR |  |
| WH-BIN | Carried by open PR |  |
| WH-CC | Carried by open PR |  |
| WH-DR | Carried by open PR |  |
| WH-GS1 | Carried by open PR |  |
| WH-I1 | Carried by open PR |  |
| WH-I2 | Carried by open PR |  |
| WH-LC | Carried by open PR |  |
| WH-LOADMORE | Carried by open PR |  |
| WH-MF | Carried by open PR |  |
| WH-P1 | Carried by open PR |  |
| WH-P2 | Carried by open PR |  |
| WH-Q | Carried by open PR |  |
| X-11 | Done |  |
| X-13 | In progress |  |
| XL-1 | In progress |  |
| XL-2 | In progress |  |
| XL-3 | In progress |  |
| XL-4 | In progress |  |
| XL-5 | In progress |  |
| XL-6 | In progress |  |
| XL-6c | In progress |  |
| XL-6e | In progress |  |
| XL-7 | In progress | #1521 open |
| XL-8 | In progress |  |
| m001 | In progress |  |
| m002 | Done |  |
| m003 | Done |  |
| m004 | Done |  |
| m005 | In progress |  |
| m006 | Done |  |
| m007 | In progress |  |
| m008 | Done |  |
| m009 | Done |  |
| m010 | Done |  |
| m011 | Done |  |
| m012 | Done |  |
| m013 | Done |  |
| m014 | Done |  |
| m015 | Done |  |
| m016 | Done |  |
| m017 | Done |  |
| m018 | In progress |  |
| m019 | In progress |  |
| m020 | In progress |  |
| m021 | In progress |  |
| m022 | Done |  |
| m023 | Done |  |
| m024 | Done |  |
| m025 | Done |  |
| m026 | Done |  |
| m027 | Done |  |
| m028 | Done |  |
| m029 | Done |  |
| m030 | Done |  |
| m031 | Done |  |
| m032 | Done |  |
| m033 | Done |  |
| m034 | Done |  |
| m035 | Done |  |
| m036 | Done |  |
| m037 | Done |  |
| m038 | Done |  |
| m039 | Done |  |
| m040 | Done |  |
| m041 | Done |  |
| m042 | Done |  |
| m043 | Done |  |
| m044 | Done |  |
| m045 | Done |  |
| m046 | Done |  |
| m047 | In progress |  |
| m048 | In progress |  |
| m049 | Done |  |
| m050 | Done |  |
| m051 | Done |  |
| m052 | Done |  |
| m053 | Done |  |
| m054 | Done |  |
| m055 | Done |  |
| m056 | Done |  |
| m057 | Done |  |
| m058 | Done |  |
| m059 | Done |  |
| m061 | Done |  |
| m062 | Done |  |
| m063 | Done |  |
| m064 | Done |  |
| m065 | Done |  |
| m066 | Done |  |
| m067 | Done |  |
| m068 | Done |  |
| m069 | Done |  |
| m070 | In progress |  |
| m071 | In progress |  |
| m072 | Done |  |
| m073 | In progress |  |
| m074 | In progress |  |
| m075 | In progress |  |
| m076 | In progress |  |
| m077 | In progress |  |
| m078 | In progress |  |
| m079 | Done |  |
| m080 | Done |  |
| m081 | Done |  |
| m082 | Done |  |
| m083 | Done |  |
| m084 | Done |  |
| m085 | Done |  |
| m086 | Done |  |
| m087 | Done |  |
| m088 | In progress |  |
| m089 | Done |  |
| m090 | In progress |  |
| m091 | Done |  |
| m092 | Done |  |
| m094 | Done |  |
| m095 | Done |  |
| m096 | In progress |  |
| m097 | In progress |  |
| m098 | Done |  |
| m099 | Done |  |
| m100 | Done |  |
| m101 | Done |  |
| m103 | Done |  |
| m104 | Done |  |
| m105 | Done |  |
| m106 | Done |  |
| m108 | Done |  |
| m110 | In progress |  |
| m113 | In progress |  |
| m114 | Done |  |
| m115 | Done |  |
| m116 | Done |  |
| m117 | In progress |  |
| m118 | Done |  |
| m119 | Done |  |
| m120 | Done |  |
| m121 | Done |  |
| m122 | Done |  |
| m123 | Done |  |
| m124 | In progress |  |
| m125 | Done |  |
| m126 | Done |  |
| m127 | Done |  |
| m128 | Done |  |
| m130 | Done |  |
| m132 | Done |  |
| m133 | Done |  |
| m135 | In progress |  |
| m136 | Done |  |
| m137 | Done |  |
| m138 | Done |  |
| m139 | Done |  |
| m140 | Done |  |
| m141 | Done |  |
| m142 | Done |  |
| m143 | Done |  |
| m144 | Done |  |
| m145 | Done |  |
| m146 | Done |  |
| m147 | Done |  |
| m148 | Done |  |
| m149 | In progress |  |
| m150 | Done |  |
| m151 | Done |  |
| m152 | Done |  |
| m153 | Done |  |
| m154 | Done |  |
| m155 | In progress |  |
| m156 | Done |  |
| m157 | Done |  |
| m158 | In progress |  |
| m159 | In progress |  |
| m159b | In progress |  |
| m159c | Done |  |
| m159d | Done |  |
| m159e | In progress |  |
| m160 | Done |  |
| m161 | In progress |  |
| m162 | Done |  |
| m163 | Done |  |
| m164 | In progress |  |
| m165 | In progress |  |
| m166 | In progress |  |
| m167 | In progress |  |
| m168 | Done |  |
| m169 | In progress |  |
| m170 | In progress |  |
| m171 | Done |  |
| m172 | Done |  |
| m173 | Done |  |
| m174 | In progress |  |
| m175 | In progress |  |
| m176 | Done |  |
| m177 | In progress |  |
| m178 | In progress |  |
| m179 | In progress |  |
| m180 | In progress |  |
| m181 | In progress |  |
| m182 | In progress |  |
| m183 | Done |  |
| m184 | In progress |  |
| m185 | Done |  |
| m186 | Done |  |
| m187 | In progress |  |
| m188 | Done |  |
| m189 | Done |  |
| m190 | Done |  |
| m191 | In progress |  |
| m192 | In progress |  |
| m193 | In progress |  |
| m194 | In progress |  |
| m195 | Done |  |
| m196 | In progress |  |
| m197 | Done |  |
| m198 | Done |  |
| m199 | In progress |  |
| m200 | In progress |  |
| m201 | In progress |  |
| m202 | In progress |  |
| m203 | In progress |  |
| m204 | Done |  |
| m208 | In progress |  |
| m215 | Done |  |
| m216 | Done |  |
| m217 | Done |  |
| m218 | Done |  |
| m219 | Done |  |
| m220 | Done |  |
| m221 | Done |  |
| m222 | Done |  |
| m223 | Done |  |
| m224 | Done |  |
| m225 | Done |  |
| m226 | Done |  |
| m227 | Done |  |
| m228 | Done |  |
| m229 | Done |  |
| m230 | Done |  |
| m231 | Done |  |
| m232 | Done |  |
| m233 | Done |  |
| m234 | Done |  |
| m235 | Done |  |
| m236 | Done |  |
| m237 | Done |  |
| m238 | Done |  |
| m239 | Done |  |
| m240 | Done |  |
| m241 | Done |  |
| m242 | Done |  |
| m243 | In progress |  |
| m244 | Done |  |
| m245 | In progress |  |
| m246 | Done |  |
| rule-1 | In progress |  |
| rule-10 | In progress |  |
| rule-11 | In progress |  |
| rule-12 | In progress |  |
| rule-13 | In progress |  |
| rule-14 | In progress |  |
| rule-15 | In progress |  |
| rule-16 | In progress |  |
| rule-17 | In progress |  |
| rule-18 | In progress |  |
| rule-19 | In progress |  |
| rule-2 | In progress |  |
| rule-3 | In progress |  |
| rule-4 | In progress |  |
| rule-5 | In progress |  |
| rule-6 | In progress |  |
| rule-7 | In progress |  |
| rule-8 | In progress |  |
| rule-9 | In progress |  |
| s13k | In progress | #668 merged, #671 merged, #1817 open |
| s13n | In progress | #1665 closed |
| s13q | In progress | #577 merged, #797 open |
| AGR-DOCS-REMOVE-PILOT | Done |  |
| AUD-WRITETHROUGH-WORKVIEW-2E | Done | none |
| AUDIT-1050-1099 | Done | no PR (audit report row, per main 05:30) |
| AUDIT-1300-1399 | Done | no PR (audit report row, per main 05:30) |
| AUDIT-1700-1799 | Done | no PR (audit report row, per main 05:30) |
| AUDIT-1800-1899 | Done | no PR (audit report row, per main 05:30) |
| AUDIT-1900-1999 | Done | no PR (audit report row, per main 05:30) |
| AUDIT-900-999 | Done | no PR (audit report row, per main 05:30) |
| AUDIT-FIX-383-799 | Done | no PR (audit report row, per main 05:30) |
| BRN-01 | Done | branch contained (auditor), no PR |
| BRN-02 | Done | branch contained (auditor), no PR |
| BRN-03 | Done | branch contained (auditor), no PR |
| BRN-04 | Done | branch contained (auditor), no PR |
| BRN-05 | Done | branch contained (auditor), no PR |
| BRN-06 | Done | branch contained (auditor), no PR |
| BRN-07 | Done | branch contained (auditor), no PR |
| BRN-09 | Done | branch contained (auditor), no PR |
| BRN-10 | Done | branch contained (auditor), no PR |
| BRN-11 | Done | branch contained (auditor), no PR |
| BRN-12 | Done | branch contained (auditor), no PR |
| BRN-16 | Done | branch contained (auditor), no PR |
| BRN-17 | Done | branch contained (auditor), no PR |
| BRN-19 | Done | branch contained (auditor), no PR |
| BRN-20 | Done | branch contained (auditor), no PR |
| C-05 | Done | #1417 closed, #1462 merged, #1463 merged, #1464 merged |
| DAY1-10 | Done | #349 merged |
| DAY1-17 | Done | none |
| DAY1-19 | Done | #679 merged |
| DAY1-28 | Done | #374 merged |
| DAY1-34 | Done | #464 merged |
| DAY1-35 | Done | #447 merged, #439 merged, #423 merged, #420 merged, #438 merged, #432 merged, #426 merged, #433 merged, #442 merged, #435 merged |
| DAY1-36 | Done | #454 merged |
| DAY1-37 | Done | #344 merged |
| DAY1-40 | Done | #414 merged |
| DAY1-41 | Done | #410 merged, #419 merged, #412 merged, #409 merged, #422 merged, #450 merged |
| DAY1-42 | Done | #458 merged |
| DAY1-43 | Done | #458 merged |
| DAY1-45 | Done | #449 merged |
| DAY1-46 | Done | #566 merged |
| DAY1-5 | Done | none |
| DB-2 | Done | #1244 merged |
| DB-6 | Done | #267 merged, #285 merged, #287 merged, #302 merged, #307 merged, #320 merged, #323 merged, #510 merged |
| DB-M | Done | #1218 merged |
| DB-P1 | Done | #1200 merged |
| DB-P10 | Done | #1234 merged |
| DB-P12 | Done | #1220 merged |
| DB-P13 | Done | #1226 merged |
| DB-P14 | Done | #1235 merged |
| DB-P15 | Done | #1235 merged, #1239 merged |
| DB-P16 | Done | #1239 merged, #1241 merged |
| DB-P9 | Done | #1226 merged, #1230 merged |
| DB-R | Done | #1217 merged, #1422 merged |
| DB-X | Done | #1208 merged |
| DB-Y | Done | #434 merged |
| DI-1 | Done | #884 merged |
| DI-12 | Done | #956 merged |
| DI-13 | Done | #344 |
| DI-2 | Done | #885 merged |
| DI-3 | Done | #890 merged |
| DI-6 | Done | #888 merged |
| DS-8 | Done | #904 merged, #1429 merged |
| ENG-8 | Done | #1528 merged |
| F3-151-PARSE-ERROR-PRS | Done | #1550 #1641 #1741 #1760 #1897 #1992 #2792 #1020 #1182 #1541 #1549 #1595 #421 #1355 (parse fixes) |
| F6-I18N-ASYMMETRY | Done | none |
| FINAL-T2 | Done | #1053 merged, #1449 merged |
| FR-7 | Done | #1225 merged, #1476 merged |
| G-1 | Done | #963 merged |
| GR-4 | Done | #973 merged, #1425 merged |
| GR-7 | Done | #998 merged |
| HOLD-COMPLETION-CRITERION | Done |  |
| LS-3 | Done | #1107 merged |
| LS-5 | Done | #1236 merged |
| LS-6 | Done | #1240 merged |
| N-001 | Done | #324 merged, #480 merged, #510 merged, #692 merged |
| N-004 | Done | commit 5b1b8d4dc on main (auditor) |
| N-005 | Done | #702 merged |
| N-008 | Done | #710 merged |
| N-009 | Done | #710 merged |
| N-010 | Done | #698 merged |
| N-011 | Done | #780 merged |
| N-017 | Done | #754 merged |
| N-018 | Done | #757 merged |
| N-023 | Done | #789 merged |
| N-026 | Done | #663 merged, #1258 merged |
| N-027 | Done | #730 merged |
| N-029 | Done | #775 merged, #1268 merged |
| N-030 | Done | #699 merged |
| N-031 | Done | #699 merged |
| N-032 | Done | #710 merged |
| N-033 | Done | #703 merged |
| N-034 | Done | #695 merged |
| N-035 | Done | #706 merged |
| N-036 | Done | #721 merged |
| N-037 | Done | commit 3d115979f on main (auditor) |
| N-038 | Done | #780 merged, #1412 merged |
| N-039 | Done | #718 merged |
| N-040 | Done | #703 merged |
| N-041 | Done | #700 merged |
| N-042 | Done | #709 merged |
| N-043 | Done | commit 614c24bc5 on main (auditor) |
| N-044 | Done | #765 merged |
| N-046 | Done | #762 merged, #763 merged |
| N-047 | Done | #724 merged |
| N-048 | Done | verified on main by auditor, no hash given |
| N-049 | Done | #720 merged |
| N-050 | Done | #820 merged |
| N-051 | Done | #676 merged, #678 merged, #767 merged |
| N-058 | Done | #716 merged |
| N-067 | Done | #776 merged, #812 merged |
| N-068 | Done | #694 merged |
| N-069 | Done | #715 merged |
| N-070 | Done | #772 merged |
| N-071 | Done | #727 merged |
| N-074 | Done | #719 merged |
| N-076 | Done | #673 merged, #782 merged |
| N-077 | Done | #711 merged |
| N-080 | Done | #579 merged, #729 merged |
| N-081 | Done | #687 merged, #764 merged |
| N-082 | Done | #722 merged |
| N-083 | Done | #733 merged |
| N-088 | Done | #697 merged |
| N-089 | Done | #734 merged |
| N-093 | Done | #414 merged, #755 merged |
| N-095 | Done | #678 merged, #705 merged, #717 merged, #732 merged, #744 merged |
| N-099 | Done | #731 merged |
| N-101 | Done | #786 merged |
| N-104 | Done | #562 merged, #726 merged |
| N-105 | Done | #726 merged |
| N-106 | Done | commit a29328d14 on main (auditor) |
| N-107 | Done | #726 merged |
| N-109 | Done | #765 merged |
| N-112 | Done | #727 merged, #747 merged |
| N-113 | Done | #768 merged, #694 (separate open item of another row, not this row) |
| N-115 | Done | #603 merged, #809 merged |
| N-116 | Done | #769 merged |
| N-117 | Done | #742 merged |
| N-119 | Done | #773 merged |
| N-121 | Done | #746 merged |
| N-123 | Done | #742 merged |
| P-03 | Done | #824 merged |
| P-07 | Done | #829 merged |
| P-1056 | Done | #1056 merged |
| P-1415 | Done | #1415 merged |
| P-1416 | Done | #1416 merged (GitHub live search, closed_at 13:21Z) |
| P-1854 | Done | #1854 merged |
| P-1907 | Done | #1907 merged |
| P-1995 | Done | #1995 merged 5f7e812ff9 |
| P-2004 | Done | #2004 merged |
| P-382 | Done | #382 merged |
| P-539 | Done | #539 merged |
| P-549 | Done | #549 merged |
| P-626 | Done | #626 merged |
| P-698 | Done | #698 merged |
| P-708 | Done | #708 merged |
| P-765 | Done | #765 merged |
| P-824 | Done | #824 merged |
| P-829 | Done | #829 merged |
| P-910 | Done | #910 merged |
| PIN-2 | Done | #1535 merged |
| PR-2019 | Done | #2019 merged |
| PR-2735 | Done |  |
| PR-2808 | Done |  |
| PR-2838 | Done | #2838 open (draft) |
| PR-2839 | Done | #2839 open (draft) |
| PR-2840 | Done | #2840 open (draft) |
| PR-2841 | Done | #2841 open (draft) |
| PR-2842 | Done | #2842 open (draft) |
| PR-2843 | Done | #2843 open (draft) |
| PR-2844 | Done | #2844 open (draft) |
| PR-2845 | Done | #2845 open (draft) |
| PR-2846 | Done | #2846 open (draft) |
| PR-2847 | Done | #2847 open (draft) |
| PR-2884 | Done | #2884 open (draft) |
| PR-2885 | Done | #2885 open (draft) |
| PRROW-2735 | Done | #2735 open |
| PRROW-2808 | Done | #2808 open |
| R3-17 | Done | #1026 merged |
| R3-21 | Done | #1151 merged |
| R3-23 | Done | #1032 merged |
| REVIEW-LEFT-14 | Done | #529 closed unmerged, contained on main (auditor) |
| REVIEW-LEFT-15 | Done | #532 closed unmerged, contained on main (auditor) |
| REVIEW-LEFT-20 | Done | #584 closed unmerged, contained on main (auditor) |
| REVIEW-LEFT-21 | Done | #596 closed unmerged, contained on main (auditor) |
| S-10 | Done | #867 merged |
| S-13 | Done | #660 merged, #870 merged |
| S-3 | Done | #862 merged |
| S-6 | Done | #865 merged |
| SEC-1 | Done | #1434 merged, #1435 merged, #1399 mis-cite (superseded) |
| SEC-3 | Done | check only, no PR (0 open secret-scanning alerts, per main 9:56) |
| SET-DEEP-16 | Done | on main: 22858df326, 85e794d8f1, 34a923242c |
| SET-DEEP-2 | Done | #772 merged |
| SUP-1 | Done | #851 merged |
| SUP-10 | Done | #785 merged, #851 merged |
| SUP-11 | Done | #914 merged into stack base, content on main (evolved) |
| SUP-12 | Done | #915 merged into stack base, content on main (evolved) |
| SUP-13 | Done | #916 merged into stack base, content on main (evolved) |
| SUP-14 | Done | #918 merged into stack base, content on main (evolved) |
| SUP-15 | Done | #1259 merged |
| SUP-2 | Done | #856 merged |
| SUP-20 | Done | #1181 merged |
| SUP-21 | Done | #1192 merged |
| SUP-22 | Done | #1194 merged |
| SUP-23 | Done | #1195 merged |
| SUP-24 | Done | #1196 merged |
| SUP-25 | Done | #1233 merged |
| SUP-26 | Done | #1251 merged |
| SUP-27 | Done | #1270 merged |
| SUP-28 | Done | #1326 merged |
| SUP-3 | Done | #879 merged |
| SUP-37 | Done | #1344 merged |
| SUP-39 | Done | #1347 merged |
| SUP-4 | Done | #899 merged |
| SUP-41 | Done | #1349 merged |
| SUP-42 | Done | #1350 merged |
| SUP-43 | Done | #1351 merged |
| SUP-5 | Done | none |
| SUP-50 | Done | #652 merged, #1358 merged |
| SUP-52 | Done | #1376 merged |
| SUP-55 | Done | #1397 merged |
| SUP-56 | Done | #1398 merged |
| SUP-57 | Done | #1254 merged, #1398 merged, #1400 merged, #850 mis-cite (superseded) |
| SUP-58 | Done | #1403 merged |
| SUP-59 | Done | #1411 merged |
| SUP-6 | Done | #748 merged |
| SUP-60 | Done | #1414 merged |
| SUP-62 | Done | #1413 merged |
| SUP-66 | Done | #1513 merged |
| SUP-68 | Done | #1642 merged |
| SUP-69 | Done | #1537 merged |
| SUP-7 | Done | #818 merged |
| SUP-71 | Done | #1659 merged |
| SUP-8 | Done | #736 merged |
| SUP-9 | Done | #737 merged |
| TB-1 | Done | #1449 merged |
| WH-11 | Done | #1586 merged |
| WH-14 | Done | #1583 merged |
| WH-6 | Done | #1542 merged |
| X-11 | Done | #651 merged |
| m002 | Done | #355 merged |
| m003 | Done | #344 merged |
| m004 | Done | #475 merged, #528 merged |
| m006 | Done | #460 merged |
| m008 | Done | #438 merged, #439 merged |
| m009 | Done | #273 merged, #397 merged, #400 merged |
| m010 | Done | #216 merged, #231 merged, #232 merged, #234 merged, #235 merged, #471 merged |
| m011 | Done | #228 merged, #233 merged, #413 merged, #527 merged |
| m012 | Done | #470 merged |
| m013 | Done | #346 merged, #460 merged |
| m014 | Done | #345 merged |
| m015 | Done | #427 merged |
| m016 | Done | #454 merged |
| m017 | Done | #549 merged, #554 merged |
| m022 | Done | #521 merged |
| m023 | Done | #258 merged, #259 merged |
| m024 | Done | #226 merged |
| m025 | Done | #214 merged |
| m026 | Done | #359 merged, #406 merged, #417 merged, #437 merged, #445 merged, #524 merged, #525 merged, #567 merged |
| m027 | Done | #352 merged |
| m028 | Done | #348 merged, #402 merged |
| m029 | Done | #296 merged |
| m030 | Done | #314 merged, #330 merged, #336 merged, #449 merged |
| m031 | Done | #337 merged, #343 merged, #368 merged, #455 merged, #487 merged |
| m032 | Done | #471 merged, #476 merged, #481 merged, #485 merged, #491 merged, #494 merged, #502 merged, #507 merged |
| m033 | Done | #444 merged, #451 merged, #453 merged |
| m034 | Done | #473 merged |
| m035 | Done | #505 merged |
| m036 | Done | #371 merged, #441 merged, #448 merged |
| m037 | Done | #413 merged, #527 merged |
| m038 | Done | #513 merged, #515 merged |
| m039 | Done | #511 merged, #514 merged, #516 merged |
| m040 | Done | #246 merged, #248 merged, #249 merged, #257 merged, #262 merged, #283 merged, #303 merged |
| m041 | Done | #247 merged, #248 merged, #292 merged |
| m042 | Done | #239 merged, #240 merged, #243 merged, #245 merged, #278 merged, #310 merged, #332 merged, #469 merged |
| m043 | Done | #266 merged, #340 merged, #405 merged |
| m044 | Done | #263 merged |
| m045 | Done | #298 merged |
| m046 | Done | #517 merged |
| m049 | Done | #375 merged, #399 merged, #547 merged |
| m050 | Done | #216 merged, #257 merged, #303 merged, #443 merged, #495 merged, #501 merged |
| m051 | Done | #508 merged, #526 merged |
| m052 | Done | #492 merged, #522 merged, #530 merged |
| m053 | Done | #472 merged, #550 merged |
| m054 | Done | #362 merged, #364 merged, #488 merged, #499 merged, #500 merged, #600 merged |
| m055 | Done | #340 merged, #354 merged |
| m056 | Done | #509 merged, #552 merged |
| m057 | Done | #284 merged, #316 merged, #414 merged |
| m058 | Done | #601 merged, #609 merged |
| m061 | Done | #221 merged, #278 merged |
| m062 | Done | #219 merged |
| m063 | Done | #474 merged |
| m064 | Done | #272 merged, #285 merged, #287 merged, #292 merged, #302 merged, #307 merged, #320 merged, #323 merged |
| m065 | Done | #277 merged, #486 merged, #560 merged |
| m066 | Done | #458 merged, #461 merged, #465 merged, #478 merged |
| m067 | Done | #465 merged, #478 merged |
| m068 | Done | #434 merged, #592 merged, #594 merged |
| m069 | Done | #265 merged, #306 merged, #311 merged |
| m072 | Done | #618 merged |
| m073 | Done | #574 merged |
| m079 | Done | #220 merged, #274 merged, #291 merged, #331 merged, #349 merged, #358 merged |
| m080 | Done | #339 merged, #462 merged, #464 merged, #468 merged |
| m081 | Done | #305 merged, #328 merged, #337 merged, #467 merged |
| m082 | Done | #361 merged, #366 merged, #374 merged, #415 merged, #416 merged, #418 merged, #483 merged, #564 merged |
| m083 | Done | #420 merged, #423 merged, #426 merged, #432 merged, #433 merged, #435 merged, #442 merged, #447 merged |
| m084 | Done | #218 merged, #270 merged, #562 merged |
| m085 | Done | #227 merged, #236 merged, #237 merged, #264 merged |
| m086 | Done | #222 merged, #223 merged, #224 merged, #293 merged, #300 merged, #304 merged, #321 merged, #325 merged, #327 merged, #367 merged, #479 merged |
| m087 | Done | #493 merged |
| m089 | Done | #595 merged, #603 merged, #606 merged, #607 merged, #612 merged, #614 merged |
| m091 | Done | #225 merged, #233 merged, #244 merged |
| m092 | Done | #428 merged, #444 merged, #451 merged, #453 merged |
| m094 | Done | #458 merged, #580 merged, #713 merged, #743 merged |
| m095 | Done | #482 merged, #557 merged, #560 merged |
| m098 | Done | #288 merged, #326 merged, #333 merged, #342 merged, #357 merged |
| m099 | Done | #376 merged, #377 merged, #378 merged, #379 merged, #448 merged |
| m100 | Done | #496 merged, #563 merged, #635 merged, #660 merged, #661 merged, #662 merged, #820 merged, #831 merged |
| m101 | Done | #477 merged, #501 merged |
| m103 | Done | #408 merged, #410 merged, #412 merged, #419 merged, #422 merged |
| m104 | Done | #217 merged, #286 merged, #350 merged, #363 merged, #370 merged, #396 merged, #401 merged |
| m105 | Done | #463 merged, #626 merged |
| m106 | Done | #380 merged, #404 merged, #411 merged, #450 merged |
| m107 | Done | #380 merged, #422 merged |
| m108 | Done | repo setting, no PR (not re-verifiable anonymously) |
| m114 | Done | #509 merged |
| m115 | Done | #637 merged |
| m116 | Done | #330 merged, #624 merged |
| m118 | Done | #160 merged, #638 merged |
| m119 | Done | #469 merged, #639 merged |
| m120 | Done | #332 merged |
| m121 | Done | #503 merged |
| m122 | Done | #336 merged |
| m123 | Done | #506 merged |
| m125 | Done | #640 merged |
| m126 | Done | #642 merged |
| m127 | Done | #643 merged |
| m128 | Done | #644 merged |
| m130 | Done | #263 merged |
| m132 | Done | #298 merged |
| m133 | Done | #517 merged |
| m136 | Done | #518 merged |
| m137 | Done | #277 merged, #560 merged |
| m138 | Done | #519 merged |
| m139 | Done | #520 merged |
| m140 | Done | #521 merged |
| m141 | Done | #522 merged |
| m143 | Done | #496 merged, #563 merged |
| m144 | Done | #371 merged, #441 merged, #448 merged, #456 merged |
| m145 | Done | #310 merged |
| m146 | Done | #332 merged |
| m147 | Done | #799 merged |
| m148 | Done | #360 merged |
| m149 | Done | #756 merged |
| m150 | Done | #271 merged, #272 merged, #273 merged, #274 merged, #275 merged, #276 merged, #279 merged, #280 merged |
| m151 | Done | #272 merged, #277 merged, #285 merged, #287 merged, #292 merged, #302 merged, #307 merged, #320 merged |
| m152 | Done | #293 merged, #300 merged, #304 merged, #305 merged, #306 merged, #309 merged, #315 merged, #318 merged, #319 merged, #321 merged, #325 merged, #327 merged, #329 merged, #331 merged |
| m153 | Done | #294 merged, #295 merged, #297 merged, #299 merged, #301 merged, #302 merged, #310 merged, #311 merged |
| m154 | Done | #615 merged |
| m156 | Done | #620 merged |
| m157 | Done | #629 merged |
| m159c | Done | #651 merged, #669 merged, #670 merged |
| m159d | Done | #651 merged, #670 merged |
| m162 | Done | #518 merged, #605 merged, #649 merged |
| m163 | Done | #634 merged |
| m168 | Done | #654 merged |
| m171 | Done | #626 merged |
| m172 | Done | #647 merged |
| m173 | Done | #628 merged |
| m176 | Done | #636 merged |
| m181 | Done | #567 merged |
| m183 | Done | #511 merged, #652 merged |
| m185 | Done | #513 merged, #778 closed, #1679 merged |
| m186 | Done | #514 merged, #793 merged |
| m187 | Done | #515 merged |
| m188 | Done | #516 merged, #815 merged, #816 merged |
| m190 | Done | on main |
| m195 | Done | #647 merged |
| m197 | Done | #682 merged |
| m198 | Done | #658 merged |
| m204 | Done | standing rule, no PR |
| m215 | Done | standing rule, no PR |
| m216 | Done | standing rule, no PR |
| m217 | Done | #229 merged |
| m218 | Done | #230 merged |
| m219 | Done | #238 merged |
| m220 | Done | #260 merged |
| m221 | Done | #261 merged |
| m222 | Done | #267 merged |
| m223 | Done | #268 merged |
| m224 | Done | #269 merged |
| m225 | Done | #281 merged |
| m226 | Done | #334 merged |
| m227 | Done | #338 merged |
| m228 | Done | #347 merged |
| m229 | Done | #365 merged |
| m230 | Done | #369 merged |
| m231 | Done | #372 merged |
| m232 | Done | #398 merged |
| m233 | Done | #403 merged |
| m234 | Done | #409 merged |
| m235 | Done | #424 merged |
| m236 | Done | #429 merged |
| m237 | Done | #431 merged |
| m238 | Done | #436 merged |
| m239 | Done | #459 merged |
| m240 | Done | #480 merged |
| m241 | Done | #489 merged |
| m242 | Done | #510 merged |
| m244 | Done | #241 merged, #250 merged, #252 merged, #253 merged, #254 merged, #255 merged, #256 merged, #289 merged, #308 merged, #313 merged, #317 merged, #335 merged, #341 merged, #351 merged, #356 merged, #407 merged, #425 merged, #533 merged, #535 merged, #537 merged, #538 merged, #540 merged, #542 merged, #544 merged, #546 merged, #571 merged |
| m246 | Done | #213 merged, #214 merged |
| s13a | Done | #656 merged |
| s13b | Done | #635 merged |
| s13c | Done | #634 merged, #636 merged, #647 merged, #654 merged |
| s13d | Done | #641 merged |
| s13e | Done | #657 merged |
| s13f | Done | #660 merged, #820 merged, #831 merged |
| s13g | Done | #661 merged |
| s13h | Done | #662 merged |
| s13i | Done | #663 merged |
| s13j | Done | #666 merged |
| s13l | Done | #675 merged |
| s13m | Done | #684 merged, #686 merged |
| s13o | Done | #689 merged |
| s13p | Done | #792 merged |
| N-075-VISIT-CHECKLISTS | In progress |  |
| s13a | Done |  |
| s13b | Done |  |
| s13c | Done |  |
| s13d | Done |  |
| s13e | Done |  |
| s13f | Done |  |
| s13g | Done |  |
| s13h | Done |  |
| s13i | Done |  |
| s13j | Done |  |
| s13k | In progress |  |
| s13l | Done |  |
| s13m | Done |  |
| s13n | Done |  |
| s13o | Done |  |
| s13p | Done |  |
| s13q | In progress |  |
| no-site-caps | Done | migration 9611: no cap on sites in six functions, web slices of 12 and 50 and the mock cap of 200 removed; decisions in db/sql/9611_no_site_caps.sql and docs/changelog-fragments/2026-12-09-no-site-caps.md |
