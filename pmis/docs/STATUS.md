# STATUS

Generated from the master list on 2026-12-06 (14:19 EET export). One row per item: current status and the pull requests carrying it. 4171 items.

**Zero-missing proof (2026-12-06):** 170 closed-unmerged PRs accounted 170/170 — 20 in main, 64 carried by open PR, 84 partial resolved (24 artifact, 41 superseded, 19 substantive), 2 rejected artifacts; unverified 0 and substantive missing 0. Carriers still merge pending; merge only one of #2306/#3265.

Lifecycle standard: Plan = future approved not started only; Ongoing/Execution = started with owner/carrier/status in canonical Master; Executed/Done = verified completion evidence in Master/history (for code: merged carrier on main + auditor CLEAN), removed from plan and ongoing; Issue Log = problems/defects only, closed when fixed/verified; HANDOVER/STATUS = current snapshot pointing to canonical Master with no duplicate item ownership; Drive/Notion = synchronized views/copies with same IDs/status. Preserve audit history/evidence in the canonical record.

**Claude 3 reports coverage:** Claude 3 reports coverage (2026-12-06): strict 72 unique PRs (Report1 OWASP/visual 38, Report2 gap strict 1 pre-close, Report3 benchmark FT2/GAP2 34, overlap #3325; assigned incl. pre-existing gap carriers 77). Canonical Master rows SEC-OWASP-CLAUDE-20261206 and GAP-CLAUDE-20261206; Issue Log ISS-109/ISS-115. Report2 close: #3417 ready (A3,A7,A8,A10,Opp1 data), #3418 ready (R2-R7,R9-R11,Opp6), #3420 ready (A9,F5,F6,F7), F2 #3410 ready reserved for Ahmed (auth), F3 #3384, F8 #1105, Opp2 #3175/#3184/#1789/#3405, Opp3 #3117, F1 HOLD, A4 intentional. Report1 uncovered being pushed separately: P-M2 #3067,#3148,#3102,#3318,#3166,#2097,#3098,#3326; P-L7 #645,#2353,#3057; P-L8 #3363; P-L9 #3366; P-L12 #1589,#3121,#1957; V2-V7,V11 #3419 ready, V8/V9 via #3382 amendment, V10 pending; P-M3-P-M5 unmapped (Master rows REP1-*). Benchmark carriers #3385-#3412 open ready. Nothing here is executed until its carrier is merged on main with auditor CLEAN; plan remains the future-only 6 items below, unchanged.

Current ongoing work (2026-12-06 14:19 EET — execution, not plan items): continuous checking/merging in sole-merger waves (one PR at a time, latest-main 9/9 gate); zero-missing 170 auditor confirmation of each row (nothing merged or dropped on proof strength before confirmation); preliminary Claude full-OWASP plus visual Level 3 review awaiting result (final SEC-OWASP/HOLD-VISUAL-L3 remain plan only); approved isolated-environment update/full synthetic test running (final tests remain plan only); App Marketplace, SiteConnect and Multi Project execution slices; identity census, 39 stage documents, document final-delete and point-linking, and repository-cleanup carriers in checking/audit/merge; daily dated Drive backup recurring until merging ends; all new PR titles fully English.

## Remaining six plan items — executor detail

Plan count is 6. The six end-phase items below are detailed so any executor can run them without guessing; OWASP system-wide compliance and security review and visual inspection Level 3 are separate items, and final tests include load test and penetration test as subpoints. Stage documents (PR #3364), identity census, Document Library final delete and level/point binding, and repository cleanup are executing now and are not plan items; see HANDOVER.md for their canonical state and do not duplicate their builds.

Remaining six plan items — executor detail (items 1-6 above):

Common conditions for all six: start only in the end phase on a frozen final candidate merged on `main`; record the candidate SHA in every report; take/verify a dated backup first; use synthetic/test data unless a step explicitly says otherwise; never put passwords, tokens, reset links or secret values in evidence; log every defect as a separate tracked item, fix it in a ready (non-draft) PR through checks/audit/merge, then retest on the new merged SHA; a candidate change restarts every affected check. No item below is executed, and none is removed from the plan, until its success criteria and evidence are complete and signed off.

1. **OWASP system-wide compliance and security review (SEC-OWASP) — one item only.**
   - Decision: Ahmed final clarification, 2026-12-06 13:58 EET — keep BOTH visual inspection Level 3 (HOLD-VISUAL-L3, separate) and full OWASP as the system-wide security standard; plan count is 6. ASVS Level 3 security is inside OWASP (ASVS is OWASP's Application Security Verification Standard; cumulative L1 70, L2 253, L3 345 requirements) and is not the visual item. Full OWASP package: Top 10:2025 (10 categories, 248 CWE attachments), ASVS 5.0.0 (17 chapters, 345 requirements), API Security Top 10:2023, MASVS/MASTG/MASWE for SiteConnect, WSTG, Cheat Sheet Series and Proactive Controls, Dependency-Check/supply-chain and SAMM where applicable; ZAP remains HOLD-ZAP, not duplicated here.
   - Goal: prove the whole final merged system follows applicable OWASP guidelines, or document each non-applicable control with rationale.
   - Prerequisites: build/feature freeze; candidate merged on `main` with recorded SHA and green checks; architecture, data-flow, roles/permissions and deployment configuration available; test accounts for every role; backup taken; final-test/ZAP findings available or run in parallel without changing the candidate mid-review.
   - Steps: record SHA, scope, environments and exclusions; map the full OWASP package (Top 10:2025 with all 248 CWE attachments, ASVS 5.0.0 through Level 3, API Security Top 10:2023, MASVS/MASTG/MASWE where applicable, WSTG, Cheat Sheet Series/Proactive Controls, Dependency-Check/supply-chain and SAMM where applicable) to applicable/not-applicable with rationale; assess architecture, authentication, session, access control, validation/encoding, cryptography, error handling/logging, data protection, communications, malicious code, business logic, files/resources, API/web service and configuration controls by code/config review plus manual negative tests; verify RLS/grants, least privilege, secrets handling, audit trails and secure defaults directly; log each finding with severity, affected OWASP guidance/control, reproduction and owner; fix in separate ready PRs (never weaken a control to pass); retest every fix on the new merged SHA and update the matrix.
   - Conditions: read-only review first; no production data or secret values in evidence; no deploy.
   - Success criteria: 100% of applicable OWASP guidance/controls assessed; zero open critical/high findings; every applicable control passes; not-applicable items have written rationale; medium/low findings fixed or formally accepted with owner and date.
   - Evidence: dated OWASP compliance matrix (guidance/control/result/method/candidate SHA), findings register, retest results and final sign-off note.

2. **Visual inspection Level 3 (HOLD-VISUAL-L3) — one separate item.**
   - Decision: Ahmed final clarification, 2026-12-06 13:58 EET — keep BOTH visual inspection Level 3 and full OWASP. This visual item is separate from ASVS Level 3 security, which is inside SEC-OWASP.
   - Goal: prove every in-scope screen/flow is visually correct and usable in Arabic/English, RTL/LTR, light/dark and agreed viewports/devices on the final merged candidate.
   - Prerequisites: build/feature freeze; candidate merged on `main` with recorded SHA and green checks; screen/flow inventory, roles/permissions, test data/accounts and agreed viewports/devices available; dated backup taken.
   - Steps: inventory every screen, dialog, state (empty/loading/error/success/permission-denied), print/export view and SiteConnect surface; capture/inspect EN/AR, RTL/LTR, light/dark and agreed desktop/tablet/mobile sizes; check layout, overlap/clipping, alignment, typography, contrast, focus/keyboard visibility, icons, tables/forms/charts, dates/numbers/bidi and responsive behaviour; log each defect with screen, viewport, language/theme, screenshot evidence, severity and owner; fix in separate ready PRs; re-inspect every fix and affected screens on the new merged SHA.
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
| A1-18 | In progress | #2976 |
| A1-19 | Done |  |
| A11Y-FIX-2617 | In progress | #2617 open |
| ACCESS-SCREENS-GAPS | In progress | #2611 open |
| AGR-CHART-ENTRANCE-ANIM | In progress | #1905 #2903 #2897 open |
| AGR-DOCS-REMOVE-PILOT | Done | #2901 merged, #2902 merged |
| AGR-FROZEN-COLS-SITEHUB | In progress | #2905 open |
| AGR-HEADER-ALIGN | Done | #2900 MERGED 13:28 (74030a3faf) |
| AGR-LINK-BEFORE-SUBMIT | In progress | #2899 open |
| AGR-UPLINK-NOT-READY | Done | #2906 merged |
| AGR-UPLOAD-POLICY-SETTING | In progress | #1486 #2911 open |
| AH-02 | In progress | #3183 |
| AH-06 | In progress | #3076 |
| AH-26 | Done |  |
| AH-32 | In progress | #3185 |
| AH-45 | In progress | #3312 |
| AH-52 | In progress | #3222 |
| AH-55 | In progress | #3022, #3077 |
| AH-66 | In progress | #3078 |
| AH-68 | In progress | #3307 |
| AH-69 | In progress | #3311 |
| AH-70 | In progress | #3051, #2887, #3178 |
| AH-71 | In progress | #3040, #3041, #3042, #3044, #3045, #3046, #3062, #3063, #3065, #3066, #3068, #3091, #3099, #3101, #3103, #3104, #3106, #3107, #3111, #3122, #3165, #3177, #3188, #3294 |
| AH-72 | In progress | #3061, #3044, #3073, #3118, #3126, #3133, #3171, #3139, #3186 |
| AH71-G-B01 | Superseded | #3091, #3099, #3101, #3106, #3107, #3111, #3122 |
| AH71-G-B02 | Superseded | #3099, #3101, #3106, #3107, #3111, #3122, #3091 |
| AH71-G-B03 | In progress | #3188 |
| AH71-G-B04 | In progress | #3062, #3063, #3065 |
| AH71-G-B05 | In progress | #3026, #3039, #3104 |
| AH71-G-B06 | In progress | #3026, #3039, #3104 |
| AH71-G-B07 | In progress | #3104 |
| AH71-G-B08 | Done | #3294 (rebuild of closed #3193), #3040 |
| AH71-G-B09 | In progress | #2939, #3103 |
| AH71-G-B10 | In progress | #2075, #3108, #3103 |
| AH71-G-B11 | In progress | #3177, #3103 |
| AH71-G-B12 | In progress | #3177, #3165 |
| AH71-G-B13 | In progress | #3177, #3103 |
| AH71-G-B14 | In progress | #3182, #3103 |
| AH71-G-B15 | In progress | #3041 |
| AH71-G-B16 | In progress | #3042, secondary #3026-#3039 |
| AH71-G-B17 | In progress | #3045, secondary #3026-#3039 |
| AH71-G-B18 | In progress | #3044, secondary #3026-#3039 |
| AH71-G-B19 | In progress | #3044, secondary #3026-#3039 |
| AH71-G-B20 | In progress | #3046, secondary #3026-#3039 |
| AH71-G-B21 | In progress | #3046, secondary #3026-#3039 |
| AH71-G-B22 | Done | #3294 (rebuild of closed #3193), #3040 |
| AH71-G-B23 | Done | #3040, secondary #3026-#3039 |
| AH71-G-B24 | Done | #3040, secondary #3026-#3039 |
| AH71-G-B25 | In progress | #3066, #3068 |
| AH71-G-B26 | In progress | #3068, #3066 |
| AH71-G-C1 | Superseded | #3043 |
| AH71-G-C10 | Superseded | #3095, #3175, #3184 |
| AH71-G-C11 | In progress | #3052 |
| AH71-G-C12 | In progress | #3069 |
| AH71-G-C13 | In progress | #3071 |
| AH71-G-C2 | In progress | #3047 |
| AH71-G-C3 | In progress | #3049 |
| AH71-G-C4 | In progress | #3050 |
| AH71-G-C5 | In progress | #3049 |
| AH71-G-C6 | In progress | #3058 |
| AH71-G-C7 | Superseded | #3047 |
| AH71-G-C8 | Done |  |
| AH71-G-C9 | In progress | #3048 |
| AH72-I1 | Superseded | #3061, #3070 |
| AH72-I2 | In progress | #3044 |
| AH72-I3 | In progress | #3073, #3072 |
| AH72-I4 | In progress | #3118 |
| AH72-I5 | In progress | #3126 |
| AH72-I6 | In progress | #3133, #3171 |
| AH72-I7 | In progress | #3186, #3139 |
| AI-1 | In progress | #1784 open, #1785 open, #1786 open, #1787 open, #1788 open, #1795 open, #1796 open, #1797 open, #1798 open, #1799 open |
| AI-2 | In progress | #1788 open, #1795 open, #1799 open, #1811 open |
| AI-3 | In progress | #2177 merged, #1900 merged, #2000 open, #2001 open, #2002 open, #3349 merged |
| ALERT-ROLE-1948 | In progress | #2641 open |
| ARIA-LABELS | In progress | #2617 #2637 #2641 #2649 #2655 #2664 #2672 #2674 #2678 #2683 #2702 #2703 |
| ASK-1 | In progress | #1949 |
| ASK-2 | In progress | #1981 |
| ASK-3 | In progress | #1986 |
| ASK-4 | In progress | #1797 |
| ASK-5 | In progress | #3249 |
| AT-01 | Done | #2980 merged |
| AT-02 | Done | #2969 merged |
| AU-01 | In progress | #853 open |
| AU-02 | In progress | #853 open |
| AUD-AU-09-RETURN-CLAIMED-TASKS | In progress | #3105 open |
| AUD-AU-11-OVERLAP-SKIP | Done |  |
| AUD-DB-04 | In progress | #2879 merged into stack (#2878 open, not main) |
| AUD-DB-05 | In progress | #3080 open |
| AUD-DB-06 | In progress | #2882 open |
| AUD-DB-10 | In progress | #3083 open |
| AUD-DISMANTLE-EXCEL-TEMPLATE | In progress | #2887 |
| AUD-DL-10-GUARD-TEST | In progress | #2895 open |
| AUD-LISTS-LIBRARY-TREE | In progress | #2888 #2923 open |
| AUD-MB-02-PHOTO-STAMP | In progress | #2892 (inferred, unverified) |
| AUD-MB-03-GEOFENCE-RESULT | In progress | #2889, #2929, #2933 |
| AUD-MB-04-CAMERA-SIGNATURE | In progress | #2894 |
| AUD-MENU-HIDE-PER-USER | Done |  |
| AUD-RG-ASB-D8-PAC-LINK | Done | #2912 |
| AUD-RG-CHG-APPROVAL-EFFECTS | In progress | #2909 |
| AUD-RG-GEC-EXACTLY-ONE-ROW | In progress | #2836 (rename, open) |
| AUD-RG-HLC-D52-FIBER-ALERT | In progress | #2904 |
| AUD-RG-ISS-DQ24-ORDERING | In progress | #3087 open |
| AUD-RG-PRC-PR-TO-PO-WD | In progress | #2907 |
| AUD-RG-QI-ITP-READY-BLOCKING | In progress | #3195 |
| AUD-RG-RDY-CALCS | In progress | #3092 open |
| AUD-RG-RSK-CREATE-ISSUE | Done | #2917 merged |
| AUD-RG-RSK-LEVEL-BANDS | In progress | #3252 open (ready) |
| AUD-RG-WH-SUMMARY-SHORTFALL | In progress | #2908 |
| AUD-SITEMASTER-PENDING-CHIP | In progress | #2890 #2924 open |
| AUD-SPEC-STALE-WF-MX | In progress | #3079 |
| AUD-TI-02-GRACE-14D | In progress | #3081 open |
| AUD-WF-03-DEFAULT-START-TE-MOS | In progress | #3082 open |
| AUD-WF-03-LOCK-REASON-TEXT | Done |  |
| AUD-WF-07-COMMENT-EDIT-15MIN | In progress | #3189 |
| AUD-WH-MOVEMENT-SCREEN-STEP9 | In progress | #2886 open, #3357 merged |
| AUD-WIDE-VIEW-VISUAL-REVIEW | In progress | #2893 #2890 open |
| AUD-WRITETHROUGH-WORKVIEW-2E | Done |  |
| AUDIT-1050-1099 | Done | no PR (audit report row, per main 05:30) |
| AUDIT-1100-1199 | In progress | #1000 open, #1123 closed, #1164 closed, #1756 open, #1997 open |
| AUDIT-1200-1299 | In progress | #988 open, #1065 open, #1069 open, #1168 open, #1203 open, #1207 closed, #1214 open, #1224 open, #1229 open, #1238 open, #1242 open, #1245 closed, #1253 open, #1261 open, #1262 closed, #1263 closed, #1264 open, #1265 open, #1267 open, #1269 open, #1272 open, #1273 open, #1274 open, #1276 open, #1278 open, #1281 open, #1293 open, #1620 open |
| AUDIT-1300-1399 | Done | no PR (audit report row, per main 05:30) |
| AUDIT-1400-1499 | In progress | #1404 closed, #1409 merged into a branch, not main, #1417 closed, #1418 open, #1423 open, #1426 open, #1427 open, #1437 open, #1443 open, #1452 open, #1455 open, #1473 closed, #1481 open, #1482 open, #1486 open, #1489 open, #1494 open, #1495 open, #1496 open, #1500 open, #1503 open, #1512 open, #1517 closed, #1695 open |
| AUDIT-1500-1599 | In progress | #1500 open, #1505 closed, #1506 open, #1507 closed, #1509 closed, #1510 closed, #1511 closed, #1512 open, #1529 open, #1530 open, #1536 open, #1538 open, #1541 merged, #1543 open, #1560 open, #1569 merged, #1571 closed, #1579 open, #1582 open, #1585 open, #1588 open, #1595 open, #1596 open, #1597 open, #1825 open, #1831 open |
| AUDIT-1600-1699 | In progress | #900 open, #999 open, #1100 open, #1199 open, #1299 open, #1600 open, #1604 open, #1605 open, #1606 open, #1612 open, #1617 open, #1619 open, #1624 open, #1627 open, #1644 open, #1665 closed, #1675 open, #1800 open |
| AUDIT-1700-1799 | Done | no PR (audit report row, per main 05:30) |
| AUDIT-1800-1899 | Done | no PR (audit report row, per main 05:30) |
| AUDIT-1900-1999 | Done | no PR (audit report row, per main 05:30) |
| AUDIT-2000-2099 | In progress | #2000 open, #2005 open, #2006 open, #2007 open, #2162 open |
| AUDIT-800-899 | In progress | #803 closed, #828 closed, #842 closed, #852 closed, #854 closed, #860 closed, #878 closed, #1348 open, #1577 open, #1767 open, #1840 open |
| AUDIT-900-999 | Done | no PR (audit report row, per main 05:30) |
| AUDIT-FIX-383-799 | Done | no PR (audit report row, per main 05:30) |
| AUTO-3070-DATECOPY-STARTERS | Superseded | #2075 |
| AUTO-3070-GAPS | In progress | #3070, #3175 |
| AUTO-3070-PM-DRAFT-ACTION | Superseded | #3184 |
| AUTO-7-MISSING-REGISTERS | In progress | #3091, #3099, #3101, #3106, #3107, #3111, #3122 |
| AUTO-ACT-ENFORCE-FLIP | Superseded | #3324 |
| AUTO-ACT-SMTP-VAPID-JOBS | Superseded | #3191 |
| AUTO-DUE-RECURRING | In progress | #1103 |
| AUTO-FREEZE-MONTHEND | In progress | #1648 |
| AUTO-G1 | In progress | #2939 |
| AUTO-G10 | In progress | #3155 |
| AUTO-G11 | In progress | #3157 |
| AUTO-G12 | In progress | #3160 |
| AUTO-G13-IMPORT-RECALC | In progress | #3329 open |
| AUTO-G14 | Done | #3297 merged |
| AUTO-G15 | Superseded | #3160 |
| AUTO-G2 | In progress | #2075, #2640 |
| AUTO-G3 | In progress | #2075, #2640 |
| AUTO-G4 | In progress | #3108 |
| AUTO-G5 | In progress | #2694 |
| AUTO-G6 | In progress | #1934 |
| AUTO-G7 | In progress | #3151, #3174 |
| AUTO-G8 | In progress | #3179 |
| AUTO-G9 | In progress | #3158 |
| AUTO-GAP2-STUDIOADD | In progress | #3173 |
| AUTO-GEN-ON-APPROVAL | In progress | #3154 |
| AUTO-MATRIX-HOLDERS-8REG | In progress | #3167 |
| AUTO-ONPICKED-3019 | In progress | #3172 (also #3019) |
| AUTO-SLA-HOURLY | In progress | #3150 |
| AUTO-TASK-SOURCES-SEEDS-4REG | Superseded | #3160 |
| AUTO-TRIG-BACKBONE | Superseded | #1272, #2172, #1249 |
| BR-settings-ui-confirmations | In progress | #2733 open (ready) |
| BRN-01 | Done | branch contained (auditor), no PR |
| BRN-02 | Done | branch contained (auditor), no PR |
| BRN-03 | Done | branch contained (auditor), no PR |
| BRN-04 | Done | branch contained (auditor), no PR |
| BRN-05 | Done | branch contained (auditor), no PR |
| BRN-06 | Done | branch contained (auditor), no PR |
| BRN-07 | Done | branch contained (auditor), no PR |
| BRN-08 | In progress | #2643 open (ready) |
| BRN-08-PR | In progress | #2643 open |
| BRN-09 | Done | branch contained (auditor), no PR |
| BRN-10 | Done | branch contained (auditor), no PR |
| BRN-11 | Done | branch contained (auditor), no PR |
| BRN-12 | Done | branch contained (auditor), no PR |
| BRN-13 | In progress | #2136 open (ready), auditor to confirm) |
| BRN-14 | In progress | #2644 open (ready), #3212 |
| BRN-15 | In progress | #2134 open (ready), #2645 (#2646 closed, contained) |
| BRN-15A-PR | In progress | #2645 open |
| BRN-15B-PR | In progress | #2646 closed |
| BRN-16 | Done | branch contained (auditor), no PR |
| BRN-17 | Done | branch contained (auditor), no PR |
| BRN-18 | In progress | #2647 open (ready), #3204 |
| BRN-18-PR | In progress | #2647 open, #3204 |
| BRN-19 | Done | branch contained (auditor), no PR |
| BRN-20 | Done | branch contained (auditor), no PR |
| BRN-21 | In progress | #2125 open (ready) |
| BRN-22 | In progress | #2140 open (draft, on hold) |
| BRN-23 | In progress | #874 open |
| BRN-24 | In progress | #1329 open |
| BRN-25 | In progress | #1330 open |
| BRN-26 | In progress | #1341 open |
| BRN-27 | In progress | #1342 open |
| BRN-28 | In progress | #2148 open (ready) |
| C-01 | Superseded | #830 open, #1513 merged, #3200 |
| C-02 | Superseded | #1415 merged, #1457 merged, #1461 open |
| C-03 | Superseded | #873 open |
| C-04 | Superseded | #1416 merged, #1494 open, #1495 open, #1496 open, #1773 open |
| C-05 | Superseded | #1417 not merged; carried by #2298 and #2805 (open), #1462/#1463/#1464 merged |
| C3-01 | In progress | #2992 open |
| C3-02 | In progress | #2982 open |
| C3-03 | Superseded | #2987 open |
| C3-04 | In progress | #2970 open |
| C3-05 | In progress | #2968 open |
| C3-06 | In progress | #2973 closed; carried by #3004 (open, head 8e250f301313) |
| C3-07 | Done | #2974 |
| C3-16 | In progress | #2962 open |
| C3-19 | In progress | #2965 open |
| CC-07 | In progress | #1994 open, #1707 open |
| CC07-M166 | In progress | #1821 open (ready) |
| CI-PURGE-1 | Done |  |
| CI-REPAIR | In progress |  |
| CODE-C3-01 | In progress | #2992 |
| CODE-C3-02 | In progress | #2982 |
| CODE-C3-03 | Superseded | #3181 |
| CODE-C3-04 | In progress | #2970 |
| CODE-C3-05 | In progress | #2968 |
| CODE-C3-06 | In progress | #3004 |
| CODE-C3-07 | Done | #2974 MERGED (5868e67a03) |
| CODE-C3-19 | In progress | #2965 |
| COMMITTEE-POLICY-MAPPING-REPORT | In progress | #3321 open |
| COMPONENTS-STATES | In progress | #2638 open |
| CON-1 | In progress | #2003 |
| CONTRAST | In progress | #2413 open |
| CP-01 | In progress | #2961 open |
| CP-02 | In progress | #2971 open |
| CP-03 | In progress | #3001 open |
| CP-04 | In progress | #2993 open |
| CP-05 | In progress | #3003 open |
| DASH-OPS-THRESHOLDS | In progress | #2482 open |
| DAY1-1 | In progress | #2123 open (ready), #2122 open (P-2122) |
| DAY1-10 | Done | #349 merged |
| DAY1-11 | In progress | #2174 open (ready) |
| DAY1-12 | Done | #2126 merged |
| DAY1-13 | In progress | #2132 open (ready) |
| DAY1-14 | In progress | #2118 open |
| DAY1-15 | In progress | #2155 open (ready) |
| DAY1-16 | In progress | #2128 open (ready), #2705 open (ready) |
| DAY1-16b | In progress | #2128 open (ready), #2705 open |
| DAY1-17 | Done |  |
| DAY1-18 | In progress |  |
| DAY1-19 | Done | #679 merged |
| DAY1-2 | In progress | #2117 open (ready) |
| DAY1-20 | Done | #474 merged |
| DAY1-21 | In progress | #2367 open (ready) |
| DAY1-22 | In progress | #2175 open (ready) |
| DAY1-23 | In progress | #3321 open |
| DAY1-24 | In progress | #2112 open |
| DAY1-25 | In progress | #2113 open |
| DAY1-26 | In progress | #2978 open |
| DAY1-27 | In progress | #1861 open (ready) |
| DAY1-28 | Done | #374 merged |
| DAY1-29 | Done |  |
| DAY1-3 | In progress | #2121 open (ready) |
| DAY1-30 | In progress | #2809 open (ready) |
| DAY1-31 | Done |  |
| DAY1-32 | In progress | #2809 open (ready) |
| DAY1-33 | In progress | #1348 open (ready) |
| DAY1-34 | Done | #464 merged |
| DAY1-35 | Done | #447 merged, #439 merged, #423 merged, #420 merged, #438 merged, #432 merged, #426 merged, #433 merged, #442 merged, #435 merged |
| DAY1-36 | Done | #454 merged |
| DAY1-37 | Done | #344 merged |
| DAY1-38 | In progress | #2150 open (ready) |
| DAY1-39 | In progress | #2149 open (ready) |
| DAY1-4 | In progress | #2107 open |
| DAY1-40 | Done | #414 merged |
| DAY1-41 | Done | #410 merged, #419 merged, #412 merged, #409 merged, #422 merged, #450 merged |
| DAY1-42 | Done | #458 merged |
| DAY1-43 | Done | #458 merged |
| DAY1-44 | In progress | #2143 open |
| DAY1-45 | Done | #449 merged |
| DAY1-46 | Done | #566 merged |
| DAY1-47 | In progress | #2144 open (ready), #684 merged; #686 spec+built on main per main 03:23; #2144 open (ready) |
| DAY1-48 | In progress | #1628 open (ready), follow-ups #1629 #1635 |
| DAY1-49 | In progress | #905 open (ready), #1621 open (ready); #2146 open (ready) |
| DAY1-5 | Done |  |
| DAY1-50 | In progress | #2178 open |
| DAY1-50-P2 | In progress | #3268 open (ready) |
| DAY1-50-P3 | In progress | #3269 open (ready) |
| DAY1-6 | In progress | #2314 open (ready) |
| DAY1-7 | In progress | #2147 open (ready) |
| DAY1-8 | In progress | #2820 open |
| DAY1-9 | In progress | #2176 open (ready) |
| DB-1 | In progress | #1037 open, #1038 open |
| DB-2 | Done | #1244 merged |
| DB-3 | In progress | #876 open, #935 closed, #1042 open, #1767 open, #1820 open |
| DB-4 | In progress | #1037 open |
| DB-5 | In progress | #1041 open |
| DB-6 | Done | #267 merged, #285 merged, #287 merged, #302 merged, #307 merged, #320 merged, #323 merged, #510 merged |
| DB-AG | In progress | #668 merged, #671 merged, #1048 open, #1049 open, #1050 open |
| DB-F | In progress | #668 merged, #1137 open, #1147 open, #1154 open, #1168 open |
| DB-F2 | In progress | #1052 open |
| DB-H | In progress | #1043 open |
| DB-IDX | In progress | #1049 open |
| DB-K | In progress | #1996 open |
| DB-M | Done | #1218 merged |
| DB-M2 | Done | #1218 merged, #1456 merged, #1460 merged, #1465 open |
| DB-N | In progress | #1124 open, #1217 merged |
| DB-O | In progress | #1046 open |
| DB-P1 | Done | #1200 merged |
| DB-P10 | Done | #1234 merged |
| DB-P10b | In progress | #1234 merged, #1402 merged, #1717 open, #1727 open |
| DB-P11 | In progress | #1045 open |
| DB-P12 | Done | #1220 merged |
| DB-P13 | Done | #1226 merged |
| DB-P14 | Done | #1235 merged |
| DB-P15 | Done | #1235 merged, #1239 merged |
| DB-P16 | Done | #1239 merged, #1241 merged |
| DB-P2 | In progress | #1200 merged, #1201 open, #1608 open |
| DB-P3 | In progress | #1206 open, #1608 open, #1611 open |
| DB-P4 | In progress | #1210 open, #1608 open, #1611 open, #1616 open, #1618 open |
| DB-P5 | In progress | #1044 open |
| DB-P6 | In progress | #1216 open, #1608 open, #1611 open, #1616 open, #1618 open, #1625 open |
| DB-P7 | In progress | #1044 open |
| DB-P8 | In progress | #1047 open, #1909 open |
| DB-P9 | Done | #1226 merged, #1230 merged |
| DB-R | Done | #1217 merged, #1422 merged |
| DB-SECURITY-CASES | In progress | #2948 open (ready), #2940 open (ready) |
| DB-T | Done | #1244 merged, #1685 open |
| DB-X | Done | #1208 merged |
| DB-Y | Done | #434 merged |
| DE-BATCH-2 | In progress | #1342 #1343 #1345 #1346 open |
| DEMAND-TRUNC-FLAG | In progress | #2403 open |
| DEP-1 | Done |  |
| DI-1 | Done | #884 merged |
| DI-10 | In progress | #876 open, #952 closed, #1666 open, #1767 open |
| DI-11 | In progress | #964 open, #982 open |
| DI-12 | Done | #956 merged |
| DI-13 | Done | #344 |
| DI-14 | In progress | #921 open, #1146 open, #1897 open |
| DI-15 | In progress | #2159 open (ready), #1667 merged |
| DI-2 | Done | #885 merged |
| DI-3 | Done | #890 merged |
| DI-4 | Done |  |
| DI-5 | In progress | #898 open, #917 closed, #1686 open, #1872 open, #1876 open, #3348 open (ready) |
| DI-6 | Done | #888 merged |
| DI-7 | In progress | #1692 open, #1702 open |
| DI-8 | In progress | #1682 open |
| DI-9 | In progress | #949 closed, #1666 closed, #2090 open, #3351 merged (restack of #1666) |
| DIRTY-REBASE | In progress | #1001 open (ready) |
| DISMANTLE-API-STREAM | In progress | #2751 open (ready), #2757 open (ready) |
| DOC-LIB-FINAL-DELETE | In progress |  |
| DOC-LIB-LEVEL-POINT | In progress |  |
| DOCFAM-T | In progress | #2157 open (ready) |
| DOCFAM-T-SCOPE | In progress | #2827 open (ready) |
| DOCS-FOLLOWUP-3-FILES | Done | #2885 merged |
| DRIVE-1 | Done |  |
| DROP-F1-952 | In progress | #2770 #2159 open |
| DROP-F2-1112 | In progress | #1840 open |
| DROP-F3-1772-1263 | In progress | #2771 open |
| DROP-F5-LEFTOVERS | In progress | #2773 #2774 #2775 #2781 #2797 open |
| DROP-RESTORE-251 | In progress | #2762-#2765 #2767-#2770 open |
| DROP-RESTORE-591 | In progress | #2767 open, #3350 open (restack of #591) |
| DROP-RESTORE-599 | In progress | #1701 open |
| DS-1 | In progress | #990 open |
| DS-10 | In progress | #941 open, #992 open, #1563 open |
| DS-11 | In progress | #924 open, #1000 open, #1164 closed |
| DS-12 | In progress | #924 open, #1858 open, #1859 open, #1016 open, #1850 open, #1853 open |
| DS-2 | In progress | #991 open |
| DS-3 | In progress | #999 open, #1177 open |
| DS-4 | In progress | #1204 open, #1243 open, #911 open |
| DS-5 | In progress | #1004 open |
| DS-6 | In progress | #1002 open |
| DS-7 | In progress | #895 open, #1212 open, #1828 open |
| DS-8 | Done | #904 merged, #1429 merged |
| DS-9 | In progress | #1139 open |
| DS4-BATCH-20-29 | In progress | #2266 open #2270 open #2271 open #2272 open #2273 open #2274 open #2275 open #2276 open #2282 open #2283 open #2284 open #2285 open #2286 open #2288 open #2292 open #2313 open #2315 open #2317 open #2318 open #2319 open #2321 open #2322 open #2327 open #2329 open |
| E4-FU | In progress | #1993 open |
| EMPTY-STATES | In progress | #2848 open (ready), #2710, #1016 open (ready) |
| ENG-1 | In progress | #624 merged, #1627 open, #1661 open |
| ENG-10 | In progress | #1552 open |
| ENG-11 | In progress | #1532 open, #1533 open |
| ENG-12 | In progress | #1168 open, #1541 merged, #1595 open |
| ENG-13 | In progress | #1549 open |
| ENG-14 | In progress | #1552 open |
| ENG-15 | In progress | #1536 open |
| ENG-16 | In progress | #1550 open |
| ENG-17 | In progress | #1538 open (ready) |
| ENG-18 | In progress | #1540 open (ready) |
| ENG-19 | In progress | #1944 open |
| ENG-2 | In progress | #1425 merged, #1531 open |
| ENG-20 | In progress | #1932 open, #1934 open |
| ENG-20-TRANSMITTAL-CORE | In progress | #1921 open (ready), #1934 open (ready) |
| ENG-21 | In progress | #1939 open |
| ENG-22 | In progress | #1940 open |
| ENG-23 | In progress | #1935 closed, #1948 open |
| ENG-24 | In progress | #1943 open |
| ENG-25 | In progress | #1947 open |
| ENG-26 | In progress | #1942 open |
| ENG-27 | In progress | #1941 open |
| ENG-28 | In progress | #1983 open |
| ENG-3 | In progress | #1425 merged, #1554 open |
| ENG-4 | In progress | #1425 merged, #1553 open |
| ENG-5 | In progress | #1425 merged, #1530 open, #1564 open |
| ENG-6 | In progress | #1529 open, #1602 merged |
| ENG-7 | In progress | #1604 open |
| ENG-8 | Done | #1528 merged |
| ENG-9 | In progress | #1544 merged, #1545 open |
| ENG-PROPOSALS | In progress | #3007 |
| F-10 | Superseded | #2985 |
| F-11 | In progress | #2982 |
| F-12 | In progress | #2986 |
| F-3 | In progress | #2979 |
| F-5 | In progress | #2939 |
| F-6 | In progress | #2984 |
| F-7 | In progress | #2985 |
| F-8 | In progress | #2986 |
| F-9 | In progress | #2986 |
| F15 | Superseded | #2964 open |
| F3-151-PARSE-ERROR-PRS | In progress | #1550 #1641 #1741 #1760 #1897 #1992 #2792 #1020 #1182 #1541 #1549 #1595 #421 #1355 (parse fixes) |
| F5-23-DUP-CLAIM-GROUPS | In progress | #3321 open |
| F5-88-CONTRACT-COLLISIONS | In progress | #3321 open |
| F6-I18N-ASYMMETRY | Done |  |
| F7-TESTS | In progress | #2229 open (ready) |
| F8-1406-ALIGNMENT-CHECK | In progress | #2800 open |
| F8-P1-1415 | In progress | #2803 open |
| F8-P2-1416 | Done | #2802 |
| F8-P3-1838 | In progress | #2804 open (ready) |
| FINAL-C1 | In progress | #771 open, #1066 open |
| FINAL-C2 | In progress | #1117 merged, #1136 merged, #1562 open |
| FINAL-C3 | In progress | #805 open, #807 open, #930 open, #932 open, #951 open, #1067 open, #1071 open |
| FINAL-C4 | In progress | #1065 open, #1073 open, #1074 open, #1076 open, #1881 open |
| FINAL-C5 | In progress | #414 merged, #599 closed, #876 open, #1108 open, #1120 closed, #1598 open, #1701 open, #1767 open, #2769 open, #3359 open (ready, restack of #1120) |
| FINAL-CHECK | In progress | #778 closed, #1209 open, #1215 open, #1709 open, #1710 open |
| FINAL-D1 | In progress | #1258 merged, #1261 open, #1262 closed, #3338 |
| FINAL-D1b | In progress | #987 open, #998 merged, #1168 open, #1229 open, #1258 merged |
| FINAL-D1c | In progress | #1258 merged, #1262 closed, #1620 open |
| FINAL-D2 | In progress | #1070 open |
| FINAL-D3 | In progress | #1266 merged, #1419 open, #1420 merged, #1455 open |
| FINAL-D4 | In progress | #978 open, #1077 merged, #1083 open |
| FINAL-D5 | In progress | #650 closed, #661 merged, #680 closed, #792 merged, #1257 open, #1260 merged, #1325 open |
| FINAL-H1 | In progress | #876 open, #987 open, #998 merged, #1168 open, #1229 open, #1541 merged, #1767 open, #1777 open |
| FINAL-H2 | In progress | #1032 merged, #1128 open, #1140 open |
| FINAL-H3 | In progress | #793 merged, #986 closed, #994 open, #1026 merged, #1028 merged |
| FINAL-H4 | In progress | #1242 open, #1524 merged |
| FINAL-H5 | In progress | #1032 merged, #1128 open, #1140 open |
| FINAL-H6 | In progress | #1156 open, #1159 open |
| FINAL-N1 | In progress | #1090 open |
| FINAL-N2a | In progress | #1156 open, #1159 open, #1202 open |
| FINAL-N2b | In progress | #1091 open, #1092 open, #1095 open |
| FINAL-N3 | In progress | #1090 open |
| FINAL-N4 | In progress | #1156 open, #1159 open, #1199 open |
| FINAL-N5 | In progress | #1105 open |
| FINAL-N6 | In progress | #1161 open |
| FINAL-N7 | In progress | #1090 open |
| FINAL-R1 | In progress | #1051 merged, #1054 merged, #1055 merged, #1134 merged, #1167 merged, #1171 merged, #1265 open, #1779 open, #1870 open |
| FINAL-R2 | In progress | #654 merged, #778 closed, #876 open, #983 open, #985 open, #1245 closed, #1681 open, #1711 open, #1767 open |
| FINAL-R3 | In progress | #1207 closed, #1645 open |
| FINAL-R4 | In progress | #1247 open |
| FINAL-R5 | In progress | #844 merged, #876 open, #878 closed, #1250 open, #1767 open, #1816 open |
| FINAL-S1 | In progress | #871 open, #1203 open, #1886 open |
| FINAL-S2 | In progress | #778 closed, #876 open, #1245 closed, #1263 closed, #1712 open, #1767 open |
| FINAL-S3 | In progress | #1205 open, #1263 closed, #1662 merged |
| FINAL-S3-IND-FIELD | In progress | #1205 open, #2187 open, #2350 open |
| FINAL-S4 | In progress | #1060 open |
| FINAL-S5 | In progress | #1058 open, #1472 merged, #1480 open |
| FINAL-T1 | In progress | #1061 open |
| FINAL-T2 | Done | #1053 merged, #1449 merged |
| FINAL-T3 | In progress | #652 merged, #654 merged, #766 open (ready), #1057 open (ready), #1272 open (ready), #1473 closed, #2156 open (ready) (spec carrier), #1739 open (ready), #1789 open (ready) |
| FINAL-T4 | In progress | #1452 open (ready) |
| FINAL-T5 | In progress | #1061 open, #1459 closed, #1478 open, #1483 closed, #1491 closed, #1502 merged, #1508 merged, #1512 open |
| FINAL-U1 | In progress | #1317 open, #1318 open, #1319 open, #1320 open, #1321 open |
| FINAL-U2 | In progress | #1172 open, #1891 open |
| FINAL-U3 | In progress | #1408 open, #1410 open, #1518 open |
| FINAL-U4a | In progress | #1119 open |
| FINAL-U4b | In progress | #1079 open, #1183 open |
| FINAL-U4c | In progress | #1110 open |
| FINAL-U4d | In progress | #1027 open, #1121 open, #1142 open, #1144 open |
| FINAL-U5 | In progress | #940 open, #1163 open |
| FR-1 | In progress | #778 closed, #793 merged, #801 open, #814 merged, #844 merged, #876 open, #878 closed, #1716 open |
| FR-10 | In progress | #1249 open |
| FR-11 | In progress | #1036 open |
| FR-12 | In progress | #1039 open, #1126 open, #1135 open, #1162 open, #1284 open, #1381 open, #1382 open, #1383 open, #1386 open, #1520 open, #1116 open, #1214 open, #1363 open, #1364 open, #1366 open, #1367 open, #1370 open, #1373 open, #1375 open, #1378 open, #1379 open |
| FR-12-DEMAND-GRID | In progress | #2623 open |
| FR-12-FLOW-GRID | In progress | #2620 open |
| FR-12-GATE-LOG-GRID | In progress | #2622 open |
| FR-13 | In progress | #1027 open |
| FR-14 | In progress | #1238 open |
| FR-15 | In progress | #1030 open |
| FR-16 | In progress | #966 open, #3217 |
| FR-17 | In progress | #1257 open |
| FR-2 | In progress | #778 closed, #793 merged, #799 merged, #801 open, #814 merged, #815 merged, #844 merged, #876 open, #878 closed, #1718 closed, #1720 open, #1723 open, #1767 open |
| FR-3 | In progress | #876 open, #1222 open, #1767 open, #1815 open |
| FR-4 | In progress | #778 closed, #793 merged, #799 merged, #801 open, #814 merged, #815 merged, #844 merged, #1470 open, #1485 open, #1490 open, #1497 open, #1501 open, #1505 closed, #1506 open |
| FR-5 | In progress | #778 closed, #793 merged, #799 merged, #801 open, #814 merged, #815 merged, #844 merged, #886 open, #1778 open, #1782 open, #1780 merged into stack (not main), #1781 open |
| FR-6 | In progress | #876 open, #919 open, #1141 open, #1479 merged, #1481 open, #1504 open, #1507 closed, #1509 closed, #1510 closed, #1511 closed, #1767 open, #1825 closed, #1831 open, #1852 open, #3355 open (restack of #1825) |
| FR-7 | Done | #1225 merged, #1476 merged |
| FR-8 | In progress | #1252 merged, #1676 open |
| FR-9 | In progress | #1254 merged, #1683 open |
| FT-01 | In progress | #3053 |
| FT-02 | In progress | #3096 |
| FT-03 | In progress | #3093, #3190 |
| FT-04 | In progress | #3098 |
| FT-05 | In progress | #1770, #1811, AI stack |
| FT-06 | In progress | #3318 |
| FT-07 | In progress | #3100 |
| FT-08 | In progress | #3060 |
| FT-09 | In progress | #3109 |
| FT-10 | In progress | #3088 |
| FT-11 | In progress | #3056 |
| FT-12 | In progress | #3086 |
| FT-13 | In progress | #3121 |
| FT-14 | In progress | #3102 |
| FT-15 | In progress | #3054 |
| FT-16 | In progress | #3316 |
| FT-17 | In progress | #3067 |
| FT-18 | In progress | #3148 |
| FT-19 | In progress | #3117 |
| FT-20 | In progress | #3176 |
| FT-21 | In progress | #3170 |
| FT-22 | In progress | #3153 |
| FT-23 | In progress | #3055 |
| FT-24 | In progress | #3149 |
| FT-25 | In progress | #3147 |
| FT-26 | In progress | #3162 |
| FT-27 | In progress | #3325 |
| FT-28 | In progress | #3326 |
| FT-29 | In progress | #3326 |
| FT-30 | In progress | #3326 |
| FT-31 | Done | #3317 merged |
| FT-32 | In progress | #3345 open (ready), #3363 open (ready, Part 2 approvals/releases) |
| FT-33 | In progress | #3360 open ready (slice 1 settings/sync core) |
| FT-34 | In progress | #3325; #3336 |
| FT-35 | In progress | #3320, #3332 |
| FT-36 | In progress | #3320, #3331 |
| FT-37 | In progress | #3320, #3339 |
| FT-38 | In progress | #3327 |
| FT-39 | In progress | #3325 |
| FT-40 | In progress | #3320; #3335 |
| FT-41 | In progress | #3320, #3332 |
| FT-42 | In progress | #3325; #3334 |
| FT-43 | In progress | #3325 |
| FT-44 | In progress | #3320, #3331 |
| FU-117 | In progress | #877 open (ready) |
| G-1 | Done | #963 merged |
| G-10 | Done | #1988 merged |
| G-11 | In progress | #1954 open |
| G-12 | In progress | #980 open, #1143 open, #1144 open, #1984 open |
| G-13 | In progress | #1971 open |
| G-14 | In progress | #1970 open |
| G-15 | In progress | #977 open |
| G-16 | In progress | #1973 open |
| G-17 | In progress | #1965 open |
| G-18 | In progress | #2230 open (ready) |
| G-2 | In progress | #967 open, #1766 open |
| G-3 | In progress | #968 open |
| G-4 | In progress | #963 merged, #987 open, #988 open |
| G-5 | In progress | #855 open |
| G-6 | In progress | #977 open, #980 open, #1134 merged |
| G-7 | In progress | #989 open |
| G-8 | In progress | #969 open, #1874 open, #1927 open |
| G-9 | In progress | #970 open |
| GAP-1424-LTREE-BUILD | In progress | #1424 open (ready) |
| GAP-1601-WH10-BUILD | In progress | #1636 open (ready) |
| GAP-1646-RESTACK | In progress | #2609 open |
| GAP-1907-WH29-BUILD | In progress | #1607 open (ready), #2825 open (ready) head 27fb5dd73b |
| GAP-1976-1906-FINALREVIEW | In progress |  |
| GAP-2375-UICHECK | In progress | #2375 open |
| GAP-2376-HANDOVER-PLAN | In progress | #2376 open |
| GAP-2379-PLAN | In progress | #2379 open |
| GAP-2381-CUSTDOC | In progress | #2381 open |
| GAP-2382-DUP0941 | In progress | #2382 open |
| GAP-2386-TESTS | In progress | #2386 open |
| GAP-2387-TESTS-PLAN | In progress | #2387 open |
| GAP-6 | In progress | #3064 |
| GAP-847-TESTS | In progress | #847 open, #2391 open |
| GAP-874-TESTS | In progress | #874 open, #2393 open |
| GAP-LTREE-CONFORMANCE | In progress | #1424 open, #2394 open |
| GR-1 | In progress | #978 open, #1755 open |
| GR-10 | In progress | #1134 merged, #2821 open (ready) (head acb277f26), #2822 open (ready) (head 1c6b1c0af), #2824 open (ready) |
| GR-11 | In progress | #997 open |
| GR-12 | In progress | #1922 open (ready), #1924 open (ready) |
| GR-13 | In progress | #1924 open (ready) |
| GR-14 | In progress | #1922 open (ready) |
| GR-15 | In progress | #1934 open |
| GR-16 | In progress | #1925 open |
| GR-2 | In progress | #971 open |
| GR-3 | In progress | #972 open, #1134 merged |
| GR-4 | Done | #973 merged, #1425 merged |
| GR-5 | In progress | #980 open, #1134 merged |
| GR-5P | In progress | #980 open (ready) |
| GR-6 | In progress | #974 open |
| GR-7 | Done | #998 merged |
| GR-7c | In progress | #979 open |
| GR-8 | In progress | #975 open, #1134 merged |
| GR-9 | In progress | #976 open |
| HELD-SNAG-1 | Done |  |
| HOLD-1036-VIEWSUBS | In progress | #1036 open (ready) |
| HOLD-1168-RLS | In progress | #1168 open (ready) |
| HOLD-1214 | In progress | #1214 |
| HOLD-1238 | In progress | #1238 |
| HOLD-1357 | In progress | #886 open (ready) |
| HOLD-1369 | In progress | #1369 open (ready) |
| HOLD-1371 | In progress | #1371 open |
| HOLD-1385 | In progress | #1385 open |
| HOLD-1409 | In progress | #1409 merged-into-stack, #1437 open |
| HOLD-1437 | In progress | #1409 merged-into-stack, #1437 open |
| HOLD-1511 | In progress | #1511 closed (live 02:56) |
| HOLD-1529 | In progress |  |
| HOLD-1530 | In progress | #1530 draft |
| HOLD-1536 | In progress | #1536 open (ready) |
| HOLD-1538 | In progress | #1538 open (ready) |
| HOLD-1541 | Done | #1541 open (ready) |
| HOLD-1543 | In progress | #1543 open |
| HOLD-1545 | In progress | #1545 open (ready) |
| HOLD-1560 | In progress | #1560 open (ready) |
| HOLD-1569 | Done | #1569 merged |
| HOLD-1577 | In progress | #1577 open (ready) |
| HOLD-1588 | In progress | #1588 open (ready) |
| HOLD-1595 | In progress | #1595 open (ready) |
| HOLD-1597 | In progress | #1597 open (ready) |
| HOLD-1606 | In progress | #1606 open (ready) |
| HOLD-1612 | Done | #1612 merged |
| HOLD-1636 | In progress | #1636 open (ready) |
| HOLD-1664 | In progress | #1664 open (ready) |
| HOLD-1694 | In progress | #1694 open (ready) |
| HOLD-1809 | In progress | #1809 open (ready) |
| HOLD-1821 | In progress | #1821 open (draft) |
| HOLD-1831 | In progress | #1831 open (ready) |
| HOLD-850-VIEWAS | In progress | #850 open (ready) |
| HOLD-868-CODEOWNERS | In progress | #868 open (ready) |
| HOLD-886-ENTITYFEAT | In progress | #886 open (ready) |
| HOLD-979-TABLE | In progress | #979 open (ready) |
| HOLD-982-IMPORT | In progress | #982 open (ready) |
| HOLD-983-ROLLUP | In progress | #983 open (ready) |
| HOLD-AUTH-DOCS-LICENSE-MOVE | In progress | #3322 open (ready) |
| HOLD-BACKUP-NIGHTLY | Done |  |
| HOLD-COMPLETION-CRITERION | Done |  |
| HOLD-DAY1-33-TESTCOL | In progress | #2180 open (ready) |
| HOLD-EMAIL-RESET-TEST | Plan |  |
| HOLD-END-OF-WORK-ITEMS | Plan |  |
| HOLD-FA-NEW-DRAFT-NON-L1-APPROVER | In progress | #2024 |
| HOLD-FINAL-TESTS | Plan |  |
| HOLD-FORMAT-CONFLICT | In progress |  |
| HOLD-GRANT-TEMPLATE | In progress | #1188 open (ready) |
| HOLD-MULTI-PROJECT | In progress | #2488 open ready |
| HOLD-R2-12-PUBLIC-SHARE-LINKS | In progress | #2860, #2859 |
| HOLD-REC-4-8-AS-BUILT-SERIALS | In progress | #3323 |
| HOLD-REC-4-8-CAR-DISPATCHER-REFS | In progress | #3323 |
| HOLD-REC-4-8-CONTRACT-SCOPES-LIST | In progress | #3323 |
| HOLD-REC-4-8-CONTRACTORS-LICENCE | In progress | #3323 |
| HOLD-REC-4-8-DELIVERABLES-LINKS | In progress | #3323 |
| HOLD-REC-4-8-FIN-ADVANCES | In progress | #3323 |
| HOLD-REC-4-8-PROCUREMENT-DUP-CHECK | In progress | #3323 |
| HOLD-REC-4-8-QUALITY-LINKED-RECORD | In progress | #3323 |
| HOLD-REC-4-8-RF-DESIGN-PER-SECTOR | In progress | #3323 |
| HOLD-REC-4-8-RISKS-AFFECTED-SITES | In progress | #3323 |
| HOLD-REC-4-8-RISKS-APPETITE | In progress | #3323 |
| HOLD-REC-4-8-STRUCTURAL | Superseded |  |
| HOLD-VISUAL-L3 | Plan |  |
| HOLD-ZAP | Plan |  |
| I18N-ALL-HEADS | In progress | #2557 #2559 #2560 #2562 #2563 #2572 #2575 |
| I18N-ERRORS-ALL | In progress | #2708 open |
| IDENTITY-CENSUS | In progress | #3365 |
| INVITE-EXPIRY-2826 | In progress | #2826 draft |
| K5-COMPANY-SCORE | Done | on main |
| KEYBOARD-ALT-1923 | In progress | #2637 (carrier; depends on #1923 merging first) |
| KEYBOARD-PLAN-PIN | In progress | #2637 open |
| L-A1 | In progress | #1423 open, #1426 open |
| L-A2 | In progress | #1219 open |
| L-A3 | In progress | #1221 open |
| L-A4 | In progress | #1213 open |
| L-A5 | In progress | #1223 open |
| L-A6 | In progress | #1228 open |
| L-A7 | In progress | #1231 open (ready) |
| L-A8 | In progress | #876 open, #931 open, #1219 open, #1221 open, #1223 open, #1228 open, #1231 open, #1246 open, #1767 open |
| LI-1 | In progress | #913 open |
| LI-2 | In progress | #876 open, #924 open, #953 open, #955 open, #1767 open |
| LI-3 | In progress | #1184 open |
| LI-4 | In progress | #924 open |
| LI-5 | In progress | #1139 open |
| LI-6 | In progress | #908 open, #1004 open |
| LI-7 | In progress | #2368 open (ready), #1185 open |
| LI-8 | In progress | #1015 open, #1029 open |
| LI-EXPLORER | In progress | #1424 open, #1431 open, #1432 open, #1437 open, #1438 open |
| LNK-1 | In progress | #2057 open (ready) |
| LNK-10 | In progress | #1231 open (ready) |
| LNK-12 | In progress | #2097 open (ready) |
| LNK-13 | In progress | #2080 open |
| LNK-14 | In progress | #2103 open (ready) |
| LNK-15 | In progress | #2115 open (ready) |
| LNK-16 | In progress | #2085 open (ready) |
| LNK-17 | In progress | #2079 open (ready) |
| LNK-18 | In progress | #2071 open (ready) |
| LNK-19 | In progress | #2066 open (ready) |
| LNK-2 | In progress | #2098 open |
| LNK-20 | In progress | #2103 |
| LNK-21 | In progress | #2072 open (ready) |
| LNK-22 | In progress | #2248 open (ready) |
| LNK-23 | In progress | #2059 open (ready) |
| LNK-24 | In progress | #2064 open |
| LNK-25 | In progress | #2074 open (ready) |
| LNK-26 | In progress | #2099 open (ready) |
| LNK-27 | In progress | #2094 open (ready) |
| LNK-28 | In progress | #2084 open (ready) |
| LNK-28-CRIT | In progress | #2976 open |
| LNK-29 | In progress | #2081 open (ready) |
| LNK-3 | In progress | #1610 open (ready) |
| LNK-30 | In progress | #2058 open (ready) |
| LNK-31 | In progress | #2047 open (ready) |
| LNK-32 | In progress | #2062 open (ready) |
| LNK-33 | In progress | #2204 open (ready) |
| LNK-34 | In progress | #2204 open (ready) |
| LNK-35 | In progress | #2204 open (ready) |
| LNK-36 | In progress | #2204 open (ready) |
| LNK-38 | In progress | #2068 open |
| LNK-39 | In progress | #2111 open |
| LNK-4 | In progress | #2067 open (ready) |
| LNK-4-CRIT | Done |  |
| LNK-40 | In progress | #2095 open |
| LNK-5 | In progress | #2076 open (ready) |
| LNK-8 | In progress | #2065 open |
| LNK-9 | In progress | #2070 open |
| LNK-EDITOR | In progress | #2375 open, #2396 open |
| LNK-S1 | In progress | #2109 open |
| LNK-S2 | In progress | #2110 open (ready) |
| LNK-S3 | In progress | #2108 open (ready) |
| LNK-S4 | In progress | #2115 open (ready) |
| LNK-S5 | In progress | #2105 open (ready) |
| LS-1 | In progress | #1772, #1764 open (ready), #1766 open (ready) |
| LS-2 | In progress | #861 open, #1236 merged, #1525 open, #1527 open |
| LS-3 | Done | #1107 merged |
| LS-4 | In progress | #871 open |
| LS-5 | Done | #1236 merged |
| LS-6 | Done | #1240 merged |
| LZ-1 | In progress | #1999 open |
| M-2 | In progress | #3187 |
| m001 | In progress | migrations 0051/0037/0060 on main, #3178 |
| m002 | Done | #355 merged |
| m003 | Done | #344 merged |
| m004 | Done | #475 merged, #528 merged |
| m005 | In progress | #456 merged, #457 merged, #1468 open, #1486 open |
| m006 | Done | #460 merged |
| m007 | In progress | #568 merged, #690 open, #3197 |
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
| m018 | In progress | #551 open, #559 open |
| m019 | In progress | #497 merged, #512 open |
| m020 | In progress | #553 merged, #555 open, #561 merged |
| m021 | In progress | #556 merged, #1639 open, #1646 open, #1652 open |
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
| m047 | In progress | #466 open |
| m048 | In progress | #360 merged, #490 merged, #548 open, #1867 open |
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
| m059 | In progress | #276 merged, #598 open, #3202 |
| m061 | Done | #221 merged, #278 merged |
| m062 | Done | #219 merged |
| m063 | Done | #474 merged |
| m064 | Done | #272 merged, #285 merged, #287 merged, #292 merged, #302 merged, #307 merged, #320 merged, #323 merged |
| m065 | Done | #277 merged, #486 merged, #560 merged |
| m066 | Done | #458 merged, #461 merged, #465 merged, #478 merged |
| m067 | Done | #465 merged, #478 merged |
| m068 | Done | #434 merged, #592 merged, #594 merged |
| m069 | Done | #265 merged, #306 merged, #311 merged |
| m070 | In progress | #446 merged, #452 open (ready), #577 merged |
| m071 | In progress | #585 open, #591 closed, #597 merged, #605 merged, #613 open, #1818 open, #1819 open, #1820 open |
| m072 | Done | #618 merged |
| m073 | Done | #574 merged |
| m074 | In progress | #646 open, #650 closed, #655 closed, #672 closed, #1684 open, #1698 open, #1721 open |
| m075 | In progress | #646 open, #650 closed, #655 closed, #665 closed, #672 closed, #1684 open, #1698 open |
| m076 | In progress | #646 open, #650 closed, #655 closed, #1684 open, #1698 open, #1871 open, #1721 open |
| m077 | In progress | #646 open, #650 closed, #655 closed, #1684 open, #1698 open |
| m078 | In progress | #1994 open |
| m079 | Done | #220 merged, #274 merged, #291 merged, #331 merged, #349 merged, #358 merged |
| m080 | Done | #339 merged, #462 merged, #464 merged, #468 merged |
| m081 | Done | #305 merged, #328 merged, #337 merged, #467 merged |
| m082 | Done | #361 merged, #366 merged, #374 merged, #415 merged, #416 merged, #418 merged, #483 merged, #564 merged |
| m083 | Done | #420 merged, #423 merged, #426 merged, #432 merged, #433 merged, #435 merged, #442 merged, #447 merged |
| m084 | Done | #218 merged, #270 merged, #562 merged |
| m085 | Done | #227 merged, #236 merged, #237 merged, #264 merged |
| m086 | Done | #222 merged, #223 merged, #224 merged, #293 merged, #300 merged, #304 merged, #321 merged, #325 merged, #327 merged, #367 merged, #479 merged |
| m087 | Done | #493 merged |
| m088 | In progress | #554 merged, #581 open, #604 merged, #632 open |
| m089 | Done | #595 merged, #603 merged, #606 merged, #607 merged, #612 merged, #614 merged |
| m090 | In progress | #498 open, #504 open, #558 open |
| m091 | Done | #225 merged, #233 merged, #244 merged |
| m092 | Done | #428 merged, #444 merged, #451 merged, #453 merged |
| m094 | Done | #458 merged, #580 merged, #713 merged, #743 merged |
| m095 | Done | #482 merged, #557 merged, #560 merged |
| m096 | In progress | #523 open |
| m097 | In progress | #572 merged, #586 open, #588 merged, #589 merged, #590 merged, #596 closed, #3194 |
| m098 | Done | #288 merged, #326 merged, #333 merged, #342 merged, #357 merged |
| m099 | Done | #376 merged, #377 merged, #378 merged, #379 merged, #448 merged |
| M1 | In progress | #1916 open |
| M10 | In progress | #1991 open |
| m100 | Done | #496 merged, #563 merged, #635 merged, #660 merged, #661 merged, #662 merged, #820 merged, #831 merged |
| m101 | Done | #477 merged, #501 merged |
| m103 | Done | #408 merged, #410 merged, #412 merged, #419 merged, #422 merged |
| m104 | Done | #217 merged, #286 merged, #350 merged, #363 merged, #370 merged, #396 merged, #401 merged |
| m105 | Done | #463 merged, #626 merged |
| m106 | Done | #380 merged, #404 merged, #411 merged, #450 merged |
| m108 | Done | repo setting, no PR (not re-verifiable anonymously) |
| M11 | In progress | #1920 open |
| m110 | In progress | #373 merged, #381 merged, #382 merged, #383 merged, #384 merged, #385 merged, #386 merged, #387 merged, #388 open (ready), #389 merged, #390 merged, #391 merged, #392 merged, #393 merged, #394 merged, #395 merged |
| m113 | In progress | #933 merged, #1011 merged, #1148 open |
| m114 | Done | #509 merged |
| m115 | Done | #637 merged |
| m116 | Done | #330 merged, #624 merged |
| m117 | In progress | #523 open |
| m118 | Done | #160 merged, #638 merged |
| m119 | Done | #469 merged, #639 merged |
| m120 | Done | #332 merged |
| m121 | Done | #503 merged |
| m122 | Done | #336 merged |
| m123 | Done | #506 merged |
| m124 | In progress | #455 merged, #487 merged, #876 open, #1471 merged, #1493 closed, #1498 closed, #1503 open, #1555 open, #1767 open |
| m125 | Done | #640 merged |
| m126 | Done | #642 merged |
| m127 | Done | #643 merged |
| m128 | Done | #644 merged |
| m130 | Done | #263 merged |
| m132 | Done | #298 merged |
| m133 | Done | #517 merged |
| m135 | In progress | #466 open |
| m136 | Done | #518 merged |
| m137 | Done | #277 merged, #560 merged |
| m138 | Done | #519 merged |
| m139 | Done | #520 merged |
| m140 | Done | #521 merged |
| m141 | Done | #522 merged |
| m142 | In progress | #598 open, #3202 |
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
| m155 | In progress | #1556 open (ready) |
| m156 | Done | #620 merged |
| m157 | Done | #629 merged |
| m158 | In progress | #645 open, #1763 open |
| m159 | In progress | #593 open, #651 merged, #1421 open |
| m159b | In progress | #618 merged, #651 merged, #681 merged, #804 open (ready) |
| m159c | Done | #651 merged, #669 merged, #670 merged |
| m159d | Done | #651 merged, #670 merged |
| m159e | In progress | #669 merged, #1405 open, #1648 open |
| m160 | In progress | #620 merged, #648 open |
| m161 | In progress | #645 open |
| m162 | Done | #518 merged, #605 merged, #649 merged |
| m163 | Done | #634 merged |
| m164 | In progress | #625 open |
| m165 | In progress | #598 open, #602 open |
| m166 | In progress | #620 merged, #665 closed, #672 closed, #876 open, #1475 open, #1487 closed, #1499 closed, #1500 open, #1767 open, #1821 open |
| m167 | In progress | #1405 open (ready) |
| m168 | Done | #654 merged |
| m169 | In progress | #625 open, #1708 open |
| m170 | In progress | #575 merged, #625 open, #627 open, #630 open, #631 open, #1561 merged |
| m171 | Done | #626 merged |
| m172 | Done | #647 merged |
| m173 | Done | #628 merged |
| m174 | In progress | #598 open, #810 open, #3202 |
| m175 | In progress | #645 open, #651 merged, #680 closed |
| m176 | Done | #636 merged |
| m177 | In progress | #1469 open, #1488 open |
| m178 | In progress | #1885 open |
| m179 | In progress | #1772 open |
| m180 | In progress | #1772 open |
| m181 | Done | #567 merged |
| m182 | In progress | #510 merged, #817 open, #3215 |
| m183 | Done | #511 merged, #652 merged |
| m184 | In progress | #512 open, #814 merged |
| m185 | Done | #513 merged, #778 closed, #1679 merged |
| m186 | Done | #514 merged, #793 merged |
| m187 | Done | #515 merged |
| m188 | Done | #516 merged, #815 merged, #816 merged |
| m189 | In progress | #648 open, #676 merged |
| m190 | Done | on main |
| m191 | In progress | #649 merged, #1776 open, #1729 open |
| m192 | In progress | #631 open |
| m193 | In progress | #1994 open |
| m194 | In progress | #679 merged, #1427 open |
| m195 | Done | #647 merged |
| m196 | In progress | #633 open |
| m197 | Done | #682 merged |
| m198 | Done | #658 merged |
| m199 | In progress | #582 merged, #583 merged, #584 closed, #585 open, #586 open, #587 merged, #588 merged, #589 merged, #590 merged, #591 closed, #592 merged, #593 open, #594 merged, #596 closed, #597 merged, #599 closed, #602 open, #608 merged, #610 open, #611 merged, #613 open, #667 merged, #673 merged, #674 merged, #683 merged, #685 merged, #687 merged |
| M2 | In progress | #1918 open |
| m200 | In progress | #563 merged, #582 merged, #583 merged, #584 closed, #585 open, #586 open, #587 merged, #598 open, #602 open |
| m201 | In progress | #616 open, #617 open, #619 open, #622 open, #623 merged, #1560 open |
| m202 | In progress | #572 merged, #573 merged, #574 merged, #575 merged, #576 merged, #577 merged, #578 open, #579 merged, #580 merged, #581 open, #592 merged |
| m203 | In progress | #653 open |
| m204 | Done | standing rule, no PR |
| m208 | In progress | #1112 closed, #1739 open, #1748 open, #1751 open, #1758 open, #1761 open, #1788 open, #1790 open, #1791 open, #1792 open, #1793 open, #1794 open |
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
| m243 | In progress | #531 open |
| m244 | Done | #241 merged, #250 merged, #252 merged, #253 merged, #254 merged, #255 merged, #256 merged, #289 merged, #308 merged, #313 merged, #317 merged, #335 merged, #341 merged, #351 merged, #356 merged, #407 merged, #425 merged, #533 merged, #535 merged, #537 merged, #538 merged, #540 merged, #542 merged, #544 merged, #546 merged, #571 merged |
| m245 | In progress | #534 closed, #536 open, #539 merged, #545 open |
| m246 | Done | #213 merged, #214 merged |
| M3 | In progress | #1920 open |
| M4 | In progress | #1915 open |
| M5 | In progress | #1917 open |
| M6 | In progress | #1919 open |
| M7 | In progress | #1920 open |
| M8 | In progress | #1989 open |
| M9 | In progress | #1990 open |
| MAIL-COMPOSE-ARIA | In progress | #2649 open |
| MF-1207 | In progress | #1207 closed, #2301 open, #2351 open, #2356 closed |
| MF-1417 | In progress | #2298 open (ready), #2805 open |
| MF-1440-1442 | In progress | #1440 open, #1441 open, #1442 open, #2309 open |
| MF-1444-1448 | In progress | #1444 closed, #1448 closed, #2308 open |
| MF-1487-1499 | In progress | #1487 closed, #1499 closed, #2306 open |
| MF-1935 | In progress | #1935 closed, #2299 open |
| MF-421-SEC-2 | In progress | #421 open (ready) |
| MF-440 | In progress | #440 closed, #2307 closed; carried by #2100 (open, mig 4383) |
| MF-664-HELD | In progress | #664 open (ready) |
| MF-665 | In progress | #665 closed, #1684 open, #1840 open, #2311 open |
| MF-854-S-1 | In progress | #854 closed, #2305 closed, #2363 closed; carried by #2369 (open, MFA), #2306 and #1707 (open, contacts) |
| MF-854-S-1-2FA-HELD | In progress | #2369 open (ready) |
| MF-944 | In progress | #944 (unresolved), #2304 closed, #2346 closed; carried by #1822 (open) |
| MF-958 | In progress | #958 closed, #2160 open, #2303 open |
| MF-FR2-CHANGELOG-AR | In progress | #1767 open |
| MF-GRANT-OUTBOUND-CHANNELS | In progress | #1459 closed, #1483 closed, #1491 closed, #2372 open |
| MF-REPORTCENTER-I18N | In progress | #650 closed, #655 closed, #1684 open |
| MF-UNLOCKNOTE-I18N | In progress | #1507 closed, #1509 closed, #1510 closed, #1825 closed, #1831 open, #3355 open (restack of #1825) |
| MIG-37-COLLISIONS | In progress | #3321 open |
| MIG-COLLISIONS | In progress | #3310 |
| MIG-LEFT-2225 | In progress | #2225 open |
| MIG-LEFT-791 | Done | #791 merged |
| ML-01 | In progress | #2997 open |
| ML-02 | In progress | #2996 open, #3356 open (ready) |
| ML-03 | In progress | #2977 open |
| ML-04 | In progress | #3005 open, #3358 open (ready, restack of #3000) |
| ML-04-DAILYSTEP | Closed carried, awaiting merge | #3005 open |
| ML-04-RESTORE-VS-3000 | Closed carried, awaiting merge | #3005 open |
| ML-05 | In progress | #3002 open, #3358 open (ready, restack of #3000) |
| ML-05-CHECK-VS-3000 | Closed carried, awaiting merge | #3002 open |
| ML-05-COUNTERS | Closed carried, awaiting merge | #3002 open |
| ML-06 | In progress | #2994 |
| ML-07 | In progress | #2988 open |
| ML-08 | In progress | #2999 |
| MO-1 | In progress | #901 open (ready) |
| MO-2 | In progress | #1006 open |
| MO-3 | In progress | #1079 open, #1021 open, #1740 open |
| MO-4 | In progress | #859 merged, #1017 open, #1022 open, #1713 open |
| MO-5 | In progress | #1187 open, #1186 open |
| MO-6 | In progress | #901 open, #929 open, #1878 open |
| MOBILE-CARDS | In progress | #2397 open, #2398 open |
| MOBILE-NONSETTINGS | In progress | #2397 open, #2398 open |
| MSG-1 | In progress | #1916 open (ready) |
| MSG-1-GAP1 | In progress | #1916 open (ready), #2003 open |
| MSG-1-GAP2 | In progress | #2011 open |
| MSG-1-GAP3 | In progress | #2014 open |
| MSG-1-GAP4 | In progress | #2009 open |
| MSG-1-GAP5 | In progress | #2010 open |
| MSG-1-GAP6 | In progress | #1916 open (ready), #2005 open, #2006 open, #2007 open |
| MSG-1-GAP7 | In progress | #2008 open |
| MSG-1-GAP8 | In progress | #1913 open (ready) |
| N-001 | Done | #324 merged, #480 merged, #510 merged, #692 merged |
| N-002 | Done | #691 merged |
| N-003 | In progress | #707 open (ready) |
| N-004 | Done | commit 5b1b8d4dc on main (auditor) |
| N-005 | Done | #702 merged |
| N-006 | In progress | #808 open |
| N-007 | In progress | #787 open |
| N-008 | Done | #710 merged |
| N-009 | Done | #710 merged |
| N-010 | Done | #698 merged |
| N-011 | Done | #780 merged |
| N-012 | In progress | #806 open |
| N-013 | In progress | #749 open |
| N-014 | Done | #750 merged |
| N-015 | Done | #751 open, #3209 |
| N-016 | In progress | #723 open, #3205 |
| N-017 | Done | #754 merged |
| N-018 | Done | #757 merged |
| N-019 | In progress | #619 open, #701 open, #811 open, #2340 open, #3203 |
| N-020 | In progress | #529 closed, #794 open, #1999 open |
| N-021 | In progress | #788 open |
| N-022 | In progress | #701 open, #3203 |
| N-023 | Done | #789 merged |
| N-024 | Done | #691 merged |
| N-025 | In progress | #813 open |
| N-026 | Done | #663 merged, #1258 merged |
| N-027 | Done | #730 merged |
| N-028 | In progress | #788 open |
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
| N-045 | Done |  |
| N-045G | Done |  |
| N-045G-CARRIER | Done | #2179 merged |
| N-046 | Done | #762 merged, #763 merged |
| N-047 | Done | #724 merged |
| N-048 | Done | verified on main by auditor, no hash given |
| N-049 | Done | #720 merged |
| N-050 | Done | #820 merged |
| N-051 | Done | #676 merged, #678 merged, #767 merged |
| N-052 | In progress | #759 open |
| N-053 | In progress | #788 open |
| N-054 | In progress | #798 merged, #1013 open, #1774 open |
| N-055 | In progress | #813 open |
| N-056 | In progress | #796 open (CONTAINED), #1541 merged, #3227 open (carrier), #3340 |
| N-057 | In progress | #725 open, #1974 open |
| N-057-SITE-STAGE-LINKS-HELD | In progress | #1974 open |
| N-058 | Done | #716 merged |
| N-059 | Done | #784 merged |
| N-060 | In progress | #806 open |
| N-061 | In progress | #790 merged, #1680 open |
| N-062 | In progress | #1182 open |
| N-063 | In progress | #739 merged, #1454 merged, #1459 closed, #1483 closed, #1491 closed, #1512 open |
| N-063-CHANNELS-REBUILD | In progress | #2189 open (ready), #2819 open (ready) |
| N-064 | In progress | #838 open |
| N-065 | In progress | #853 open |
| N-066 | In progress | #577 merged, #613 open, #696 merged |
| N-067 | Done | #776 merged, #812 merged |
| N-068 | Done | #694 merged |
| N-069 | Done | #715 merged |
| N-070 | Done | #772 merged |
| N-071 | Done | #727 merged |
| N-072 | In progress | #777 open |
| N-073 | In progress | #808 open |
| N-074 | Done | #719 merged |
| N-075 | In progress | #599 closed, #803 closed, #1577 open |
| N-076 | Done | #673 merged, #782 merged |
| N-077 | Done | #711 merged |
| N-078 | Done | #761 merged |
| N-079 | In progress | #805 open |
| N-080 | Done | #579 merged, #729 merged |
| N-081 | Done | #687 merged, #764 merged |
| N-082 | Done | #722 merged |
| N-083 | Done | #733 merged |
| N-084 | In progress | #1066 open |
| N-085 | In progress | #807 open |
| N-086 | In progress | #588 merged, #590 merged, #725 open |
| N-087 | In progress | #738 open, #1664 open |
| N-088 | Done | #697 merged |
| N-089 | Done | #734 merged |
| N-090 | Done | #704 merged, #819 open |
| N-091 | In progress | #766 open |
| N-092 | In progress | #831 merged, #850 open |
| N-093 | Done | #414 merged, #755 merged |
| N-094 | Done |  |
| N-094-SMS-CAL | In progress | #2817 open (draft) |
| N-095 | Done | #678 merged, #705 merged, #717 merged, #732 merged, #744 merged |
| N-096 | In progress | #708 merged, #714 open, #728 merged, #795 open, #801 open, #802 open |
| N-097 | Done | #753 open, #3211 |
| N-098 | In progress | #735 open |
| N-099 | Done | #731 merged |
| N-100 | In progress | #740 merged, #781 closed, #1264 open, #1998 open |
| N-101 | Done | #786 merged |
| N-102 | In progress | #752 merged, #779 open |
| N-103 | In progress | #606 merged, #840 open |
| N-104 | Done | #562 merged, #726 merged |
| N-105 | Done | #726 merged |
| N-106 | Done | commit a29328d14 on main (auditor) |
| N-107 | Done | #726 merged |
| N-108 | In progress | #822 open, #846 open, #3199 |
| N-109 | Done | #765 merged |
| N-112 | Done | #727 merged, #747 merged |
| N-113 | Done | #768 merged, #694 (separate open item of another row, not this row) |
| N-114 | In progress | #1675 open |
| N-115 | Done | #603 merged, #809 merged |
| N-116 | Done | #769 merged |
| N-117 | Done | #742 merged |
| N-118 | Done | #774 merged |
| N-119 | Done | #773 merged |
| N-120 | In progress | #770 open |
| N-121 | Done | #746 merged |
| N-123 | Done | #742 merged |
| N-124 | In progress | #1912 open |
| N-125 | In progress | #1946 open |
| N-126 | In progress | #1921 open |
| N-127 | In progress | #1923 open |
| N-128 | In progress | #1020 open (ready) |
| N-129 | In progress | #1972 open |
| N-130 | In progress | #1926 open |
| N-131 | In progress | #1930 open |
| N-132 | In progress | #1936 open |
| N-134 | In progress | #1933 open |
| N-135 | In progress | #1937 open |
| N-136 | In progress | #1931 open |
| N-137 | In progress | #1929 open |
| N-138 | In progress | #1992 open |
| N-140 | In progress | #1949 open (ready), #1981 open (ready) (B), #1986 open (ready) (C) |
| OV-10 | In progress | #2878 open (ready) |
| OVR-1 | In progress | #1729 open (ready) |
| OVR-2 | In progress | #1846 open (ready) |
| P-1000 | In progress | #1000 open (ready) |
| P-1001 | In progress | #1001 open |
| P-1002 | In progress | #1002 open |
| P-1003 | Done | #1003 closed superseded by #1805 merged |
| P-1004 | In progress | #1004 open (ready) |
| P-1005 | In progress | #967 open (ready) |
| P-1006 | In progress | #1006 open (ready) |
| P-1008 | In progress | #1008 open (ready) |
| P-1009 | In progress | #1009 open |
| P-1010 | In progress | #1010 open (ready) |
| P-1012 | In progress | #1012 open |
| P-1013 | In progress | #1013 open (ready) |
| P-1014 | In progress | #1014 open |
| P-1015 | In progress | #1015 open |
| P-1016 | In progress | #1016 open (ready) |
| P-1017 | In progress | #1017 open (ready) |
| P-1018 | In progress | #1018 open (ready) |
| P-1019 | In progress | #1019 open |
| P-1020 | In progress | #1020 open (ready) |
| P-1021 | In progress | #1021 open (ready) |
| P-1023 | In progress | #1023 open (ready) |
| P-1024 | In progress | #1024 open (ready) |
| P-1025 | In progress | #1025 open (ready) |
| P-1027 | In progress | #1027 open (ready) |
| P-1029 | In progress | #1029 open |
| P-1030 | In progress | #1030 open (ready) |
| P-1031 | In progress | #1031 open (ready) |
| P-1033 | In progress | #1033 open |
| P-1034 | In progress | #1034 open |
| P-1035 | In progress | #1035 open (ready) |
| P-1036 | In progress | #1036 open |
| P-1037 | In progress | #1000 open, #1037 open |
| P-1038 | In progress | #1038 open (ready) |
| P-1039 | In progress | #1039 open (ready) |
| P-1040 | In progress | #1040 open |
| P-1041 | In progress | #1000 open, #1041 open |
| P-1042 | In progress | #1042 open (ready) |
| P-1043 | In progress | #1043 open |
| P-1044 | In progress | #1044 open (ready) |
| P-1045 | In progress | #1045 open (ready) |
| P-1046 | In progress | #1046 open |
| P-1047 | In progress | #1047 open |
| P-1048 | In progress | #1048 open |
| P-1049 | In progress | #1049 open |
| P-1050 | In progress | #1050 open |
| P-1052 | In progress | #1052 open |
| P-1056 | Done | #1056 merged |
| P-1057 | In progress | #1057 open (ready) |
| P-1058 | In progress | #1058 open (ready) |
| P-1059 | In progress | #1059 open |
| P-1060 | In progress | #1060 open |
| P-1061 | In progress | #1061 open (ready) |
| P-1062 | In progress | #1062 open |
| P-1063 | In progress | #1063 open |
| P-1065 | In progress | #1065 open |
| P-1066 | In progress | #1066 open (ready) |
| P-1067 | In progress | #1067 open |
| P-1068 | In progress | #1068 open |
| P-1069 | In progress | #1069 open |
| P-1070 | In progress | #1070 open |
| P-1071 | In progress | #1071 open |
| P-1073 | In progress | #1073 open |
| P-1074 | In progress | #1074 open |
| P-1075 | In progress | #1075 open |
| P-1076 | In progress | #1076 open |
| P-1078 | In progress | #1078 open |
| P-1079 | In progress | #1079 open |
| P-1080 | Done | #1080 merged |
| P-1081 | In progress | #1081 open |
| P-1082 | In progress | #1082 open |
| P-1083 | In progress | #1083 open (ready) |
| P-1084 | In progress | #1084 open |
| P-1085 | In progress | #1085 open |
| P-1086 | In progress | #1086 open |
| P-1087 | In progress | #1087 open |
| P-1088 | In progress | #1088 open |
| P-1089 | In progress | #1089 open |
| P-1090 | In progress | #1090 open (ready) |
| P-1091 | In progress | #1091 open |
| P-1092 | In progress | #1092 open |
| P-1093 | In progress | #1093 open |
| P-1094 | In progress | #1094 open |
| P-1095 | In progress | #1095 open |
| P-1096 | In progress | #1096 open |
| P-1097 | In progress | #1097 open |
| P-1098 | In progress | #1098 open |
| P-1099 | In progress | #1099 open |
| P-1100 | In progress | #1100 open |
| P-1101 | In progress | #1101 open |
| P-1102 | In progress | #1102 open |
| P-1103 | In progress | #1103 open (ready) |
| P-1105 | In progress | #1105 open |
| P-1106 | In progress | #1106 open |
| P-1108 | In progress | #1108 open (ready) |
| P-1109 | In progress | #1109 open |
| P-1110 | In progress | #1110 open |
| P-1111 | In progress | #1066 open (ready) |
| P-1112 | In progress | #1100 open (ready) |
| P-1113 | In progress | #1113 open |
| P-1115 | In progress | #1115 open |
| P-1116 | In progress | #1007 open (ready) |
| P-1118 | In progress | #1118 open (ready) |
| P-1119 | In progress | #1119 open |
| P-1120 | In progress | #1100 open (ready), #1120 closed, #2769 open, #3359 open (ready, restack of #1120) |
| P-1121 | In progress | #1121 open (ready) |
| P-1122 | In progress | #1122 open |
| P-1124 | In progress | #1124 open |
| P-1125 | In progress | #1125 open (ready) |
| P-1126 | In progress | #1126 open (ready) |
| P-1127 | In progress | #1127 open (ready) |
| P-1128 | In progress | #1128 open (ready) |
| P-1129 | In progress | #1129 open (ready) |
| P-1130 | In progress | #1130 open |
| P-1131 | In progress | #1131 open |
| P-1132 | In progress | #1132 open |
| P-1133 | In progress | #1133 open |
| P-1135 | In progress | #1100 open (ready) |
| P-1137 | In progress | #1137 open |
| P-1138 | In progress | #1138 open |
| P-1139 | In progress | #1139 open (ready) |
| P-1140 | In progress | #1100 open (ready) |
| P-1141 | In progress | #1100 open (ready) |
| P-1142 | In progress | #1142 open |
| P-1143 | In progress | #1100 open (ready) |
| P-1144 | In progress | #1100 open, #1144 open |
| P-1145 | In progress | #1100 open (ready) |
| P-1146 | In progress | #1146 open (ready) |
| P-1147 | In progress | #1147 open |
| P-1148 | In progress | #1148 open (ready) |
| P-1149 | In progress | #1149 open |
| P-1150 | In progress | #1150 open (ready) |
| P-1152 | In progress | #1152 open |
| P-1154 | In progress | #1154 open |
| P-1155 | In progress | #1155 open (ready) |
| P-1156 | In progress | #1156 open (ready) |
| P-1157 | In progress | #1157 open |
| P-1158 | In progress | #1158 open |
| P-1159 | In progress | #1159 open (ready) |
| P-1160 | In progress | #1160 open (ready) |
| P-1161 | In progress | #1161 open |
| P-1162 | In progress | #1162 open (ready) |
| P-1163 | Done | #909 merged |
| P-1165 | In progress | #1165 open (ready) |
| P-1166 | In progress | #1166 open |
| P-1168 | In progress | #1100 open (ready) |
| P-1169 | In progress | #1152 open (ready) |
| P-1170 | In progress | #1170 open |
| P-1172 | In progress | #1172 open |
| P-1173 | In progress | #1173 open |
| P-1174 | In progress | #1174 open (ready) |
| P-1175 | In progress | #1175 open (ready) |
| P-1176 | In progress | #1176 open |
| P-1177 | In progress | #999 open, #1100 open, #1143 open, #1177 open, #1267 open |
| P-1178 | In progress | #1178 open |
| P-1179 | In progress | #1179 open |
| P-1180 | In progress | #1180 open |
| P-1182 | In progress | #1182 open (ready) |
| P-1183 | In progress | #1183 open |
| P-1184 | In progress | #1184 open (ready) |
| P-1185 | Done | #1185 merged |
| P-1186 | In progress | #1186 open (ready) |
| P-1187 | In progress | #1187 open (ready) |
| P-1188 | In progress | #498 open, #817 open, #912 open, #1015 open, #1100 open, #1188 open, #1455 open, #3215 |
| P-1189 | In progress | #1189 open (ready) |
| P-1190 | In progress | #1190 open (ready) |
| P-1191 | In progress | #1191 open |
| P-1197 | In progress | #1197 open |
| P-1198 | In progress | #1198 open |
| P-1199 | In progress | #1199 open (ready) |
| P-12 | In progress | #872 open |
| P-1201 | In progress | #1201 open |
| P-1202 | In progress | #1202 open (ready) |
| P-1203 | In progress | #1203 open |
| P-1204 | In progress | #1204 open (ready) |
| P-1205 | In progress | #1205 open (ready) |
| P-1206 | In progress | #1206 open |
| P-1210 | In progress | #1210 open |
| P-1212 | In progress | #1212 open (ready) |
| P-1213 | In progress | #1213 open (ready) |
| P-1214 | In progress | #1214 open |
| P-1215 | In progress | #1215 open (ready) |
| P-1216 | In progress | #1216 open (ready) |
| P-1219 | In progress | #1219 open (ready) |
| P-1221 | In progress | #1221 open (ready) |
| P-1222 | In progress | #1222 open (ready) |
| P-1223 | In progress | #1223 open (ready) |
| P-1224 | In progress | #1224 open |
| P-1227 | In progress | #1227 open |
| P-1228 | In progress | #1228 open (ready) |
| P-1229 | In progress | #1168 open, #1229 open, #1242 open, #1261 open |
| P-1237 | In progress | #1237 open |
| P-1238 | In progress | #1238 open (ready) |
| P-1242 | In progress | #1229 open (ready) |
| P-1243 | In progress | #1204 open (ready) |
| P-1246 | In progress | #1246 open (ready) |
| P-1247 | In progress | #1247 open |
| P-1249 | In progress | #1249 open (ready) |
| P-1250 | In progress | #1250 open (ready) |
| P-1253 | In progress | #1253 open (ready) |
| P-1256 | In progress | #1256 open (ready) |
| P-1257 | In progress | #1257 open (ready) |
| P-1261 | In progress | #1261 open |
| P-1263 | In progress | #3108 (carrier), #1263 closed (draft) |
| P-1264 | In progress | #1264 open (ready) |
| P-1265 | In progress | #1265 open (ready) |
| P-1267 | In progress | #1267 open |
| P-1269 | In progress | #1253 open (ready) |
| P-1271 | In progress | #1271 open |
| P-1272 | In progress | #1272 open (ready) |
| P-1273 | In progress | #1273 open (ready) |
| P-1274 | In progress | #1273 open (ready) |
| P-1275 | In progress | #1275 open |
| P-1276 | In progress | #1273 open (ready) |
| P-1277 | In progress | #1277 open |
| P-1278 | In progress | #1273 open (ready) |
| P-1279 | In progress | #1279 open |
| P-1280 | In progress | #1280 open |
| P-1281 | In progress | #1273 open (ready) |
| P-1282 | In progress | #1282 open |
| P-1283 | In progress | #1283 open |
| P-1284 | In progress | #1284 open (ready) |
| P-1285 | In progress | #1285 open (ready) |
| P-1286 | In progress | #1286 open |
| P-1287 | In progress | #1287 open |
| P-1288 | In progress | #1288 open (ready) |
| P-1289 | In progress | #1289 open |
| P-1290 | In progress | #1290 open (ready) |
| P-1291 | In progress | #1291 open (ready) |
| P-1292 | In progress | #1292 open (ready) |
| P-1293 | In progress | #1293 open (ready) |
| P-1294 | In progress | #1294 open (ready) |
| P-1295 | In progress | #1295 open (ready) |
| P-1296 | In progress | #1296 open |
| P-1297 | In progress | #1297 open |
| P-1298 | In progress | #1298 open (ready) |
| P-1299 | In progress | #1299 open |
| P-1300 | In progress | #1300 open |
| P-1301 | In progress | #1301 open |
| P-1302 | In progress | #1302 open |
| P-1303 | In progress | #1303 open |
| P-1304 | In progress | #1304 open |
| P-1305 | In progress | #1305 open |
| P-1306 | In progress | #1306 open |
| P-1307 | In progress | #1307 open |
| P-1308 | In progress | #1308 open |
| P-1309 | In progress | #1309 open |
| P-1310 | In progress | #1310 open |
| P-1311 | In progress | #1311 open |
| P-1312 | In progress | #1312 open |
| P-1313 | In progress | #1313 open |
| P-1314 | In progress | #1314 open |
| P-1315 | In progress | #1315 open |
| P-1316 | In progress | #1316 open |
| P-1317 | In progress | #1300 open (ready) |
| P-1318 | In progress | #1300 open (ready) |
| P-1319 | In progress | #1300 open (ready) |
| P-1320 | In progress | #1300 open (ready) |
| P-1321 | In progress | #1300 open (ready) |
| P-1322 | In progress | #1322 open |
| P-1323 | In progress | #1323 open |
| P-1324 | In progress | #1324 open |
| P-1325 | In progress | #1325 open (ready) |
| P-1326 | Done |  |
| P-1327 | In progress | #1327 open (ready) |
| P-1328 | In progress | #1328 open (ready) |
| P-1329 | In progress | #1329 open (ready) |
| P-1330 | In progress | #1330 open (ready) |
| P-1331 | In progress | #1331 open (ready) |
| P-1332 | In progress | #1332 open |
| P-1333 | In progress | #1333 open |
| P-1334 | In progress | #1334 open |
| P-1335 | In progress | #1335 open |
| P-1336 | In progress | #1336 open (ready) |
| P-1337 | In progress | #1337 open |
| P-1338 | In progress | #1338 open |
| P-1339 | In progress | #1339 open (ready) |
| P-1340 | In progress | #1340 open |
| P-1341 | In progress | #1341 open (ready) |
| P-1342 | In progress | #1342 open (ready) |
| P-1343 | In progress | #1343 open |
| P-1344 | Done |  |
| P-1345 | In progress | #1345 open |
| P-1346 | In progress | #1399 open (ready) |
| P-1348 | In progress | #1311 open, #1348 open, #1355 open |
| P-1352 | In progress | #1352 open |
| P-1355 | In progress | #1348 open (ready) |
| P-1356 | In progress | #1356 open (ready) |
| P-1357 | Done | #1357 open |
| P-1363 | In progress | #1363 open |
| P-1364 | In progress | #1364 open |
| P-1365 | In progress | #1365 open |
| P-1366 | In progress | #1366 open |
| P-1367 | In progress | #1399 open (ready) |
| P-1369 | In progress | #1369 open (ready) |
| P-1370 | In progress | #1370 open |
| P-1371 | In progress | #1300 open (ready) |
| P-1372 | In progress | #1372 open |
| P-1373 | In progress | #1373 open |
| P-1374 | In progress | #1374 open |
| P-1375 | In progress | #1375 open |
| P-1377 | In progress | #1377 open |
| P-1378 | In progress | #1378 open |
| P-1379 | In progress | #1379 open |
| P-1380 | In progress | #1380 open |
| P-1381 | In progress | #1381 open |
| P-1382 | In progress | #1382 open |
| P-1383 | In progress | #1383 open |
| P-1384 | In progress | #1006 open (ready) |
| P-1385 | In progress | #1999 open (ready) |
| P-1386 | In progress | #1386 open |
| P-1387 | In progress | #1387 |
| P-1388 | In progress | #1006 open (ready) |
| P-1389 | In progress | #1300 open (ready) |
| P-1395 | In progress | #1395 open |
| P-1399 | In progress | #1399 open |
| P-1401 | Done |  |
| P-1405 | In progress | #1405 open (ready) |
| P-1406 | In progress | #1406 open (ready) |
| P-1408 | In progress | #1408 open (ready) |
| P-1409 | In progress | #1188 open (ready) |
| P-1410 | In progress | #1410 open |
| P-1415 | Done | #1415 merged |
| P-1416 | Done | #1416 merged (GitHub live search, closed_at 13:21Z) |
| P-1418 | In progress | #1418 open (ready) |
| P-1419 | In progress | #1419 open |
| P-1421 | In progress | #1421 open |
| P-1423 | In progress | #1423 open (ready) |
| P-1424 | In progress | #1424 open (ready) |
| P-1426 | In progress | #1423 open (ready) |
| P-1427 | In progress | #1427 open (ready) |
| P-1428 | In progress | #1428 open |
| P-1431 | In progress | #1431 open (ready) |
| P-1432 | In progress | #1432 open |
| P-1437 | In progress | #1437 open |
| P-1438 | In progress | #1438 open |
| P-1443 | In progress | #1443 open (ready) |
| P-1447 | In progress | #1447 open (ready) |
| P-1452 | In progress | #1452 open (ready) |
| P-1455 | In progress | #1455 open |
| P-1458 | In progress | #1458 open |
| P-1461 | In progress | #1461 open (ready) |
| P-1465 | Done |  |
| P-1468 | In progress | #1468 open (ready) |
| P-1469 | In progress | #1469 open (ready) |
| P-1470 | In progress | #1470 open (ready) |
| P-1475 | In progress | #1475 open (ready) |
| P-1478 | In progress | #1478 open (ready) |
| P-1480 | In progress | #1480 open (ready) |
| P-1481 | In progress | #1481 open |
| P-1482 | In progress | #1482 open |
| P-1484 | In progress | #1484 open (ready) |
| P-1485 | In progress | #1485 open (ready) |
| P-1486 | In progress | #1486 open (ready) |
| P-1488 | In progress | #1488 open (ready) |
| P-1489 | In progress | #1489 open |
| P-1490 | In progress | #1490 open (ready) |
| P-1494 | In progress | #1494 open (ready) |
| P-1495 | In progress | #1495 open (ready) |
| P-1496 | In progress | #1496 open (ready) |
| P-1500 | In progress | #2799 open (ready) |
| P-1501 | In progress | #1501 open (ready) |
| P-1503 | In progress | #1503 open (ready) |
| P-1504 | In progress | #1504 open |
| P-1506 | In progress | #1506 open |
| P-1511 | In progress | #2316 (carrier, #1825 open (ready) |
| P-1512 | In progress | #1512 open |
| P-1514 | In progress | #1514 closed |
| P-1516 | In progress | #1516 open |
| P-1517 | In progress | #1517 closed |
| P-1518 | In progress | #1518 open |
| P-1519 | In progress | #1519 open |
| P-1520 | In progress | #1520 open |
| P-1521 | In progress | #1521 (state unchecked) |
| P-1522 | In progress | #1522 open |
| P-1523 | In progress | #1523 open |
| P-1525 | In progress | #1525 open (ready) |
| P-1527 | In progress | #1527 open (ready) |
| P-1529 | In progress | #1529 open |
| P-1530 | In progress | #1530 open |
| P-1531 | In progress | #1531 open |
| P-1532 | In progress | #1532 open (ready) |
| P-1533 | In progress | #1533 open (ready) |
| P-1534 | In progress | #1534 open (ready) |
| P-1536 | In progress | #1536 open (ready) |
| P-1538 | In progress | #1538 open (ready) |
| P-1539 | In progress | #1539 open (ready) |
| P-1540 | In progress | #1540 open (ready) |
| P-1541 | Done | #1541 merged |
| P-1543 | In progress | #1543 open |
| P-1545 | In progress | #1545 open (ready) |
| P-1546 | In progress | #1546 open |
| P-1547 | In progress | #1547 open |
| P-1549 | In progress | #1549 open (ready) |
| P-1550 | In progress | #1550 open (ready) |
| P-1551 | In progress | #1551 open |
| P-1553 | In progress | #1553 open (ready) |
| P-1554 | In progress | #1554 open |
| P-1555 | In progress | #1555 open (ready) |
| P-1556 | In progress | #1556 open (ready) |
| P-1557 | In progress | #1557 open (ready) |
| P-1558 | In progress | #1558 open (ready) |
| P-1559 | In progress | #1559 open |
| P-1560 | In progress | #1560 open (ready) |
| P-1562 | In progress | #1562 open (ready) |
| P-1563 | In progress | #1563 open |
| P-1564 | In progress | #1564 open |
| P-1565 | In progress | #1565 open (ready) |
| P-1566 | In progress | #1566 open |
| P-1567 | In progress | #1567 open |
| P-1568 | In progress | #1568 open (ready) |
| P-1569 | Done | #1569 merged |
| P-1570 | In progress | #1570 open |
| P-1571 | In progress | #1607 open (ready) |
| P-1573 | In progress | #1573 open (ready) |
| P-1574 | In progress | #1574 open |
| P-1575 | In progress | #1575 open |
| P-1576 | In progress | #1576 open |
| P-1577 | In progress | #1577 open (ready) |
| P-1578 | In progress | #1578 open |
| P-1579 | In progress | #1579 open |
| P-1580 | In progress | #1580 open (ready) |
| P-1581 | In progress | #1581 open (ready) |
| P-1582 | In progress | #1582 open (ready) |
| P-1585 | In progress | #1500 open, #1585 merged |
| P-1587 | In progress | #1587 open (ready) |
| P-1588 | In progress | #1588 open (ready) |
| P-1589 | In progress | #1589 open (ready) |
| P-1590 | In progress | #1590 open (ready) |
| P-1592 | In progress | #1592 open (ready) |
| P-1593 | In progress | #1593 open (ready) |
| P-1594 | In progress | #1594 open (ready) |
| P-1595 | In progress | #1595 open (ready) |
| P-1596 | In progress | #1596 open |
| P-1597 | In progress | #1597 open (ready) |
| P-1598 | In progress | #1598 open (ready) |
| P-1599 | In progress | #1599 open |
| P-1600 | In progress | #1591 open, #1600 open |
| P-1601 | In progress | #1600 open (ready) |
| P-1603 | In progress | #1600 open (ready) |
| P-1604 | In progress | #1600 open (ready) |
| P-1605 | In progress | #1600 open (ready) |
| P-1606 | In progress | #1600 open (ready) |
| P-1607 | In progress | #1607 open (ready) |
| P-1608 | In progress | #1608 open (ready) |
| P-1609 | In progress | #1600 open (ready) |
| P-1610 | In progress | #1600 open (ready) |
| P-1611 | In progress | #1600 open (ready) |
| P-1612 | Done | #1612 merged |
| P-1613 | In progress | #1600 open (ready) |
| P-1614 | In progress | #1600 open (ready) |
| P-1615 | In progress | #1600 open (ready) |
| P-1616 | In progress | #1600 open (ready) |
| P-1617 | In progress | #1600 open (ready) |
| P-1618 | In progress | #1600 open (ready) |
| P-1619 | In progress | #1600 open (ready) |
| P-1620 | In progress | #1620 open |
| P-1621 | In progress | #1600 open (ready) |
| P-1622 | In progress | #1622 open (ready) |
| P-1623 | In progress | #1623 open (ready) |
| P-1624 | In progress | #1600 open (ready) |
| P-1625 | In progress | #1600 open (ready) |
| P-1626 | In progress | #1600 open (ready) |
| P-1627 | In progress | #1600 open (ready) |
| P-1628 | In progress | #1600 open (ready) |
| P-1629 | In progress | #1600 open (ready) |
| P-1630 | In progress | #1600 open (ready) |
| P-1631 | In progress | #1600 open (ready) |
| P-1632 | In progress | #1600 open (ready) |
| P-1633 | In progress | #1600 open (ready) |
| P-1634 | In progress | #1600 open (ready) |
| P-1635 | In progress | #1635 open |
| P-1636 | In progress | #1600 open (ready) |
| P-1637 | In progress | #1600 open (ready) |
| P-1638 | In progress | #1600 open (ready) |
| P-1639 | In progress | #1600 open (ready) |
| P-1640 | In progress | #1600 open (ready) |
| P-1641 | In progress | #1600 open (ready) |
| P-1642 | In progress | #1600 open |
| P-1643 | In progress | #1600 open (ready) |
| P-1644 | In progress | #1644 open |
| P-1645 | In progress | #1600 open (ready) |
| P-1646 | In progress | #1600 open (ready) |
| P-1647 | In progress | #1600 open (ready) |
| P-1648 | In progress | #1600 open (ready) |
| P-1649 | In progress | #1600 open (ready) |
| P-1650 | In progress | #1650 open |
| P-1651 | In progress | #1600 open (ready) |
| P-1652 | In progress | #1600 open (ready) |
| P-1653 | In progress | #1600 open (ready) |
| P-1654 | In progress | #1600 open (ready) |
| P-1655 | In progress | #1600 open (ready) |
| P-1656 | In progress | #1600 open (ready) |
| P-1657 | In progress | #1600 open (ready) |
| P-1658 | In progress | #1600 open (ready) |
| P-1659 | In progress | #1600 open |
| P-1660 | In progress | #1600 open (ready) |
| P-1661 | In progress | #1600 open (ready) |
| P-1662 | In progress | #1600 open |
| P-1663 | In progress | #1600 open |
| P-1664 | In progress | #1600 open (ready) |
| P-1665 | In progress | #1600 open, #1665 closed |
| P-1666 | In progress | #1666 closed (duplicate of #2090) |
| P-1667 | In progress | #1600 open |
| P-1668 | In progress | #1600 open (ready) |
| P-1669 | In progress | #1669 open |
| P-1670 | In progress | #1670 open |
| P-1671 | In progress | #1671 open |
| P-1672 | In progress | #1672 open |
| P-1673 | In progress | #1600 open (ready) |
| P-1674 | In progress | #1600 open (ready) |
| P-1675 | In progress | #1600 open (ready) |
| P-1676 | In progress | #1600 open (ready) |
| P-1678 | In progress | #1600 open (ready) |
| P-1680 | In progress | #1680 open (ready) |
| P-1682 | In progress | #1600 open (ready) |
| P-1683 | In progress | #1600 open (ready) |
| P-1684 | In progress | #1840 open (ready) |
| P-1685 | Done | #1685 merged |
| P-1686 | In progress | #1600 open (ready) |
| P-1687 | In progress | #1600 open (ready) |
| P-1688 | In progress | #1600 open (ready) |
| P-1689 | In progress | #1600 open (ready) |
| P-1690 | In progress | #1600 open (ready) |
| P-1692 | In progress | #1692 open |
| P-1693 | In progress | #1693 open (ready) |
| P-1694 | In progress | #1600 open (ready) |
| P-1698 | In progress | #1698 open |
| P-1700 | In progress | #1700 open |
| P-1701 | In progress | #1701 open (ready) |
| P-1702 | In progress | #1702 open |
| P-1703 | In progress | #1703 open (ready) |
| P-1704 | In progress | #1704 open (ready) |
| P-1705 | In progress | #1705 open (ready) |
| P-1706 | In progress | #1706 open |
| P-1707 | In progress | #1707 open |
| P-1708 | In progress | #1708 open |
| P-1709 | In progress | #1703 open (ready) |
| P-1710 | In progress | #1710 open |
| P-1713 | In progress | #1300 open (ready) |
| P-1714 | In progress | #1714 open |
| P-1715 | In progress | #1715 open |
| P-1716 | In progress | #1716 open |
| P-1717 | In progress | #1717 open (ready) |
| P-1718 | In progress | #1700 open, #1710 open, #1718 closed, #1767 open |
| P-1719 | In progress | #1719 open |
| P-1720 | In progress | #1720 open |
| P-1721 | In progress | #1721 open |
| P-1722 | In progress | #1722 open |
| P-1723 | In progress | #1723 open |
| P-1724 | In progress | #1724 closed |
| P-1725 | In progress | #1725 closed |
| P-1726 | In progress | #1726 open |
| P-1727 | In progress | #1717 open (ready) |
| P-1728 | In progress | #1728 open |
| P-1729 | In progress | #1729 open |
| P-1730 | In progress | #1730 open |
| P-1731 | In progress | #1731 open |
| P-1732 | In progress | #1732 open |
| P-1733 | In progress | #1733 open |
| P-1734 | In progress | #1734 open |
| P-1735 | In progress | #1735 open |
| P-1736 | In progress | #1736 open |
| P-1737 | In progress | #1737 open |
| P-1738 | In progress | #1738 open |
| P-1739 | In progress | #1739 open (ready) |
| P-1740 | In progress | #1740 open |
| P-1741 | In progress | #1741 open |
| P-1742 | In progress | #1742 open |
| P-1743 | In progress | #1743 open |
| P-1744 | In progress | #1744 open |
| P-1745 | In progress | #1745 open |
| P-1746 | In progress | #1746 open |
| P-1747 | In progress | #1747 open |
| P-1748 | In progress | #1739 open (ready) |
| P-1749 | In progress | #1749 open |
| P-1750 | In progress | #1750 open |
| P-1751 | In progress | #1748 open (ready) |
| P-1752 | In progress | #1752 open |
| P-1753 | In progress | #1753 open |
| P-1754 | In progress | #1754 open |
| P-1755 | In progress | #1755 open (ready) |
| P-1756 | In progress | #1756 open |
| P-1757 | In progress | #1757 open |
| P-1758 | In progress | #1748 open (ready) |
| P-1759 | In progress | #1759 open |
| P-1760 | In progress | #1760 open |
| P-1761 | In progress | #1748 open (ready) |
| P-1762 | In progress | #1762 open |
| P-1763 | In progress | #1763 open |
| P-1764 | In progress | #1764 open (ready) |
| P-1765 | In progress | #1765 open |
| P-1766 | In progress | #1766 open |
| P-1767 | In progress | #1767 open |
| P-1768 | In progress | #1768 open (ready) |
| P-1769 | In progress | #1769 open |
| P-1770 | In progress | #1770 open |
| P-1771 | In progress | #1770 open (ready) |
| P-1772 | In progress | #1770 open (ready), #1772 open (ready) |
| P-1773 | In progress | #1773 open (ready) |
| P-1774 | In progress | #1770 open (ready) |
| P-1775 | In progress | #1775 open |
| P-1776 | In progress | #1776 open (ready) |
| P-1777 | In progress | #1777 open |
| P-1778 | In progress | #1770 open (ready) |
| P-1779 | In progress | #1770 open (ready) |
| P-1780 | In progress | #1780 merged into stack (#1778 open, not main) |
| P-1781 | In progress | #1781 open |
| P-1789 | In progress | #1789 open (ready) |
| P-1790 | In progress | #1790 open (ready) |
| P-1791 | In progress | #1791 open |
| P-1792 | In progress | #1792 open (ready) |
| P-1793 | In progress | #1793 open (ready) |
| P-1794 | In progress | #1794 open |
| P-1800 | In progress | #1800 open |
| P-1801 | In progress | #1800 open (ready) |
| P-1802 | In progress | #1800 open (ready) |
| P-1803 | In progress | #1803 open |
| P-1804 | In progress | #1804 open |
| P-1805 | Done | #1805 MERGED 12:46 (6a015a433f, git-verified) |
| P-1807 | In progress | #1807 open |
| P-1808 | In progress | #1808 open |
| P-1809 | In progress | #1809 open |
| P-1810 | In progress | #1810 merged (draft) into stack base, content not on main; re-land #3012 open |
| P-1811 | In progress | #1811 open |
| P-1812 | In progress | #1812 open |
| P-1813 | In progress | #1813 open |
| P-1814 | In progress | #1814 open |
| P-1815 | In progress | #1800 open (ready) |
| P-1816 | In progress | #1800 open (ready) |
| P-1817 | In progress | #1817 open (ready) |
| P-1818 | In progress | #1800 open (ready) |
| P-1819 | In progress | #1800 open (ready) |
| P-1820 | In progress | #1800 open (ready) |
| P-1821 | In progress | #1800 open (ready) |
| P-1822 | In progress | #1822 open |
| P-1823 | In progress | #1800 open (ready) |
| P-1824 | In progress | #1800 open (ready) |
| P-1825 | In progress | #1800 open (ready), #3355 open (restack of #1825) |
| P-1826 | In progress | #1826 open |
| P-1827 | In progress | #1827 open |
| P-1828 | In progress | #1800 open (ready) |
| P-1829 | In progress | #1800 open (ready) |
| P-1830 | In progress | #1830 open |
| P-1831 | In progress | #1800 open, #1831 open |
| P-1832 | In progress | #1832 open |
| P-1833 | In progress | #1800 open (ready) |
| P-1834 | In progress | #1834 open |
| P-1835 | In progress | #1835 open (ready) |
| P-1836 | In progress | #1800 open (ready) |
| P-1837 | In progress | #1800 open (ready) |
| P-1838 | In progress | #1800 open (ready) |
| P-1839 | In progress | #1800 open (ready) |
| P-1840 | In progress | #1840 open (ready) |
| P-1841 | In progress | #1841 open |
| P-1842 | In progress | #1842 open |
| P-1843 | In progress | #1843 open |
| P-1844 | In progress | #1844 open |
| P-1845 | In progress | #1845 open |
| P-1846 | In progress | #1846 open |
| P-1847 | In progress | #1800 open (ready) |
| P-1848 | In progress | #1800 open (ready) |
| P-1849 | In progress | #1849 closed (duplicate of #2100) |
| P-1850 | In progress | #1800 open (ready) |
| P-1851 | In progress | #1851 open |
| P-1852 | In progress | #1800 open (ready) |
| P-1853 | In progress | #1800 open (ready) |
| P-1854 | Done | #1854 merged |
| P-1855 | In progress | #1855 open |
| P-1857 | In progress | #1857 open (ready) |
| P-1861 | In progress | #1861 open |
| P-1862 | In progress | #1862 open |
| P-1863 | In progress | #1863 closed |
| P-1864 | In progress | #1800 open (ready) |
| P-1865 | In progress | #1865 closed |
| P-1866 | In progress | #1866 closed |
| P-1868 | In progress | #1868 open |
| P-1869 | In progress | #1869 open (ready) |
| P-1870 | In progress | #1870 open (ready) |
| P-1871 | In progress | #1800 open (ready) |
| P-1872 | In progress | #1800 open (ready) |
| P-1873 | In progress | #1873 open (ready) |
| P-1874 | In progress | #1874 open |
| P-1875 | In progress | #1875 open (ready) |
| P-1876 | In progress | #1800 open (ready) |
| P-1877 | In progress | #1877 open (ready) |
| P-1878 | In progress | #1800 open (ready) |
| P-1879 | In progress | #1879 open (ready) |
| P-1880 | In progress | #907 open, #1800 open, #1880 open |
| P-1882 | In progress | #1882 open |
| P-1884 | In progress | #1884 open |
| P-1885 | In progress | #1885 open |
| P-1886 | In progress | #1800 open (ready) |
| P-1887 | In progress | #1800 open (ready) |
| P-1888 | In progress | #1888 open |
| P-1889 | In progress | #1800 open |
| P-1890 | In progress | #1890 open |
| P-1891 | In progress | #1800 open (ready) |
| P-1892 | In progress | #1892 open |
| P-1893 | In progress | #1893 open |
| P-1894 | In progress | #1894 open |
| P-1895 | In progress | #1895 open |
| P-1896 | In progress | #1800 open (ready) |
| P-1897 | In progress | #1800 open (ready) |
| P-1898 | In progress | #1800 open |
| P-1899 | In progress | #1800 open (ready) |
| P-1900 | Done | #1900 merged |
| P-1901 | In progress | #1901 open |
| P-1906 | In progress | #1906 open (ready) |
| P-1907 | Done | #1907 merged |
| P-1908 | In progress | #1908 open (ready), #3192 |
| P-1909 | In progress | #1909 open |
| P-1912 | In progress | #1912 open |
| P-1913 | In progress | #1913 open |
| P-1914 | In progress | #1914 open |
| P-1915 | In progress | #1915 open |
| P-1916 | In progress | #1916 open |
| P-1917 | In progress | #1917 open |
| P-1918 | In progress | #1918 open |
| P-1919 | In progress | #1919 open (ready) |
| P-1920 | In progress | #1920 open (ready) |
| P-1921 | In progress | #1921 open |
| P-1922 | In progress | #1922 open (ready) |
| P-1923 | In progress | #1923 open |
| P-1927 | In progress | #1927 open |
| P-1931 | In progress | #1931 open (ready) |
| P-1933 | In progress | #1933 open (ready) |
| P-1934 | In progress | #1934 open (ready) |
| P-1936 | In progress | #1936 open |
| P-1939 | In progress | #1939 open |
| P-1940 | In progress | #1940 open (ready) |
| P-1941 | In progress | #1941 open (ready) |
| P-1942 | In progress | #1942 open (ready) |
| P-1948 | In progress | #1948 open (ready) |
| P-1949 | In progress | #1949 |
| P-1951 | In progress | #1951 open (ready) |
| P-1952 | In progress | #1952 open (ready) |
| P-1953 | In progress | #1953 open |
| P-1954 | In progress | #1954 open |
| P-1955 | In progress | #1955 open |
| P-1956 | In progress | #1956 open (ready) |
| P-1957 | In progress | #1957 open |
| P-1958 | In progress | #1958 open |
| P-1959 | In progress | #1959 open |
| P-1960 | In progress | #1960 open |
| P-1961 | In progress | #1961 open |
| P-1962 | In progress | #1962 open |
| P-1963 | In progress | #1963 open |
| P-1965 | In progress | #1965 open |
| P-1966 | In progress | #1966 open |
| P-1967 | In progress | #1967 open |
| P-1968 | In progress | #1968 open |
| P-1969 | In progress | #1969 open |
| P-1970 | In progress | #1970 open (ready) |
| P-1971 | In progress | #1971 open (ready) |
| P-1972 | In progress | #1972 open (ready) |
| P-1973 | In progress | #1973 open (ready) |
| P-1975 | In progress | #1975 open (ready) |
| P-1976 | In progress | #1976 open (ready) |
| P-1977 | In progress | #1977 open (ready) |
| P-1978 | In progress | #1978 open (ready) |
| P-1979 | In progress | #1979 open |
| P-1980 | In progress | #1980 open |
| P-1981 | In progress | #1981 |
| P-1982 | In progress | #1982 open |
| P-1984 | In progress | #1984 open |
| P-1985 | In progress | #1985 open |
| P-1986 | In progress | #1986 open |
| P-1987 | In progress | #1987 open (ready) |
| P-1988 | Done | #1988 merged |
| P-1994 | In progress | #1994 open (ready) |
| P-1995 | Done | #1995 merged 5f7e812ff9 |
| P-1996 | In progress | #1996 open (ready) |
| P-1997 | In progress | #1997 open (ready) |
| P-1998 | In progress | #1998 open (ready) |
| P-1999 | In progress | #1999 open (ready) |
| P-2000 | In progress | #2000 |
| P-2001 | In progress | #2001 |
| P-2003 | In progress | #2003 open |
| P-2004 | Done | #2004 merged |
| P-2005 | In progress | #2005 open |
| P-2006 | In progress | #2006 open |
| P-2007 | In progress | #2007 open |
| P-2008 | In progress | #1916 open (ready) |
| P-2009 | In progress | #2009 open |
| P-2010 | In progress | #1916 open (ready) |
| P-2011 | In progress | #2011 open |
| P-2012 | In progress | #871 open (ready), #2012 open |
| P-2013 | In progress | #2013 open |
| P-2014 | In progress | #2014 open |
| P-2024 | In progress | #2024 open (ready) |
| P-2025 | In progress | #2025 open |
| P-2027 | In progress | #2027 open (ready) |
| P-2028 | In progress | #2028 open |
| P-2029 | In progress | #2029 |
| P-2030 | In progress | #2030 open (ready) |
| P-2031 | In progress | #2031 open (ready) |
| P-2032 | In progress | #2032 open (ready) |
| P-2033 | In progress | #2033 open (ready) |
| P-2034 | In progress | #2034 open (ready) |
| P-2035 | In progress | #2035 open |
| P-2036 | In progress | #2036 open (ready) |
| P-2037 | In progress | #2037 open (ready) |
| P-2038 | In progress | #2038 open (ready) |
| P-2039 | In progress | #2039 open (ready) |
| P-2040 | In progress | #2040 open (ready) |
| P-2041 | In progress | #2041 open (ready) |
| P-2042 | In progress | #2042 open (ready) |
| P-2043 | In progress | #2043 open (ready) |
| P-2044 | In progress | #2044 open (ready) |
| P-2045 | In progress | #2045 open (ready) |
| P-2046 | In progress | #2046 open |
| P-2047 | In progress | #2047 open (ready) |
| P-2048 | In progress | #2048 open (ready) |
| P-2049 | In progress | #2049 open (ready) |
| P-2050 | In progress | #2050 open (ready) |
| P-2051 | In progress | #2051 open (ready) |
| P-2052 | Done | #2052 merged |
| P-2053 | In progress | #2053 open (ready) |
| P-2054 | In progress | #2054 open (ready) |
| P-2055 | In progress | #2055 open |
| P-2056 | In progress | #2056 open (ready) |
| P-2057 | In progress | #2057 open (ready) |
| P-2058 | In progress | #2058 open (ready) |
| P-2060 | In progress | #2060 open (ready) |
| P-2061 | In progress | #2061 open |
| P-2062 | In progress | #2062 open (ready) |
| P-2063 | In progress | #2063 open (ready) |
| P-2065 | In progress | #2065 |
| P-2066 | In progress | #2066 |
| P-2067 | In progress | #2067 open (ready) |
| P-2069 | In progress | #2069 open (ready) |
| P-2070 | In progress | #2070 |
| P-2071 | In progress | #2071 open (ready) |
| P-2072 | In progress | #2072 open (ready) |
| P-2073 | In progress | #2073 open (ready) |
| P-2074 | In progress | #2074 open (ready) |
| P-2075 | In progress | #2075 open (ready) |
| P-2076 | In progress | #2076 open (ready) |
| P-2077 | In progress | #2077 open (ready) |
| P-2078 | In progress | #2078 open (ready) |
| P-2079 | In progress | #2079 open (ready) |
| P-2080 | In progress | #2080 open |
| P-2081 | In progress | #2081 open (ready) |
| P-2082 | In progress | #2082 open (ready) |
| P-2083 | In progress | #2083 open (ready) |
| P-2084 | In progress | #2084 open (ready) |
| P-2085 | In progress | #2085 |
| P-2086 | In progress | #2086 open (ready) |
| P-2087 | Done | #2087 merged c7fd0ac64b9b; 60-min limit live on main ci.yml |
| P-2088 | In progress | #2088 open (ready) |
| P-2089 | In progress | #2089 |
| P-2090 | In progress | #2090 open (ready) |
| P-2091 | In progress | #2091 open (ready) |
| P-2092 | In progress | #2092 open (ready) |
| P-2093 | In progress | #2093 open (ready) |
| P-2094 | In progress | #2094 open (ready) |
| P-2095 | In progress | #2095 open (ready) |
| P-2096 | Done | #2096 |
| P-2097 | In progress | #2097 open (ready) |
| P-2098 | In progress | #2098 open (ready) |
| P-2099 | In progress | #2099 open (ready) |
| P-2100 | In progress | #2100 open (ready) |
| P-2101 | In progress | #2101 |
| P-2102 | In progress | #2102 open (ready) |
| P-2103 | In progress | #2103 open (ready) |
| P-2104 | In progress | #2104 |
| P-2105 | In progress | #2105 open (ready) |
| P-2106 | In progress | #2106 open (ready) |
| P-2107 | In progress | #2107 open (ready) |
| P-2108 | In progress | #2108 open (ready) |
| P-2109 | In progress | #2109 open (ready) |
| P-2110 | In progress | #2110 open (ready) |
| P-2111 | In progress | #2111 open (ready) |
| P-2112 | In progress | #2112 open (ready) |
| P-2113 | In progress | #2113 open (ready) |
| P-2114 | In progress | #2114 open (ready) |
| P-2115 | In progress | #2115 open (ready) |
| P-2116 | In progress | #2116 |
| P-2117 | In progress | #2117 |
| P-2118 | In progress | #2118 open |
| P-2119 | In progress | #1000 open (ready) |
| P-2120 | In progress | #2120 |
| P-2121 | In progress | #2121 |
| P-2122 | In progress | #2122 |
| P-2123 | In progress | #2123 |
| P-2124 | In progress | #2124 |
| P-2125 | In progress | #2125 open (ready) |
| P-2126 | Done | #2126 merged |
| P-2127 | In progress | #2127 |
| P-2128 | In progress | #2128 open |
| P-2129 | In progress | #2129 |
| P-2130 | In progress | #2130 |
| P-2131 | In progress | #2131 open (ready) |
| P-2132 | In progress | #2132 |
| P-2133 | In progress | #2133 open (ready) |
| P-2134 | In progress | #2134 |
| P-2135 | In progress | #2135 open |
| P-2136 | In progress | #2136 |
| P-2137 | In progress | #2137 |
| P-2138 | In progress | #2138 |
| P-2139 | In progress | #2097 open (ready), #2139 |
| P-2140 | In progress | #2140 open |
| P-2141 | In progress | #2141 |
| P-2142 | In progress | #2101 open (ready), #2142 |
| P-2143 | In progress | #2143 open (ready) |
| P-2144 | In progress | #2144 open (ready) |
| P-2145 | In progress | #2145 open (ready) |
| P-2146 | In progress | #2146 open (ready) |
| P-2147 | In progress | #1348 open (ready) |
| P-2148 | In progress | #2148 open (ready) |
| P-2149 | In progress | #2149 open (ready) |
| P-2150 | In progress | #2150 open (ready) |
| P-2151 | In progress | #2151 open (ready), ON HOLD FOR MERGE |
| P-2152 | In progress | #2152 open (ready) (stacked on #2141) |
| P-2153 | In progress | #2153 |
| P-2154 | In progress | #2154 open |
| P-2155 | In progress | #2155 open (ready) |
| P-2156 | In progress | #1057 open (ready) |
| P-2157 | In progress | #2157 open |
| P-2158 | In progress | #1764 open (ready) |
| P-2159 | In progress | #2159 |
| P-2160 | In progress | #2160 open (ready) |
| P-2161 | Done | #2161 MERGED 13:17 (f56f3ae000, git-verified) |
| P-2162 | In progress | #2162 open |
| P-2163 | Done | #2163 open (ready) |
| P-2164 | In progress | #1922 open (ready) |
| P-2165 | In progress | #2165 open (ready) |
| P-2166 | In progress | #2166 open (ready) |
| P-2167 | In progress | #2167 |
| P-2168 | Done | #2168 open (ready) |
| P-2169 | In progress | #2169 open |
| P-2170 | Done | #2170 open (ready) |
| P-2171 | In progress | #2171 open (ready) |
| P-2172 | In progress | #2172 open (ready) |
| P-2173 | In progress | #2173 open (ready) |
| P-2174 | In progress | #2174 open (ready) |
| P-2175 | In progress | #2175 open (ready) |
| P-2176 | In progress | #2176 open (ready) |
| P-2177 | Done | #2177 |
| P-382 | Done | #382 merged |
| P-383 | Done | #383 merged |
| P-384 | Done | #384 merged |
| P-385 | Done | #385 merged |
| P-386 | Done | #386 merged |
| P-387 | Done | #387 merged |
| P-388 | In progress | #388 open, #3214 |
| P-389 | Done | #389 merged |
| P-390 | Done | #390 merged |
| P-391 | Done | #391 merged |
| P-393 | Done | #393 merged |
| P-446 | Done | #446 merged |
| P-452 | In progress | #452 open |
| P-466 | In progress | #466 open |
| P-498 | In progress | #498 open |
| P-504 | In progress | #504 open |
| P-512 | In progress | #512 open (ready) |
| P-523 | In progress | #523 open |
| P-531 | In progress | #531 open |
| P-536 | In progress | #536 open |
| P-539 | Done | #539 merged |
| P-545 | In progress | #545 open |
| P-548 | In progress | #548 open (ready) |
| P-549 | Done | #549 merged |
| P-551 | In progress | #551 |
| P-555 | In progress | #555 open |
| P-558 | In progress | #558 open |
| P-559 | In progress | #559 open (ready) |
| P-578 | In progress | #578 open |
| P-581 | In progress | #581 open (ready) |
| P-585 | In progress | #585 open (ready) |
| P-586 | In progress | #586 open (ready), #3194 |
| P-593 | In progress | #593 open (ready) |
| P-598 | In progress | #598 open (ready), #3202 |
| P-610 | In progress | #610 open (ready) |
| P-613 | In progress | #613 open (ready) |
| P-616 | In progress | #616 open (ready) |
| P-617 | In progress | #617 open (ready) |
| P-619 | In progress | #619 open (ready) |
| P-622 | In progress | #622 open (ready) |
| P-625 | In progress | #625 open (ready) |
| P-626 | Done | #626 merged |
| P-627 | In progress | #627 open |
| P-630 | In progress | #630 open (ready) |
| P-631 | In progress | #631 open (ready) |
| P-632 | In progress | #632 open (ready) |
| P-633 | In progress | #633 open |
| P-645 | In progress | #645 open |
| P-648 | In progress | #648 open (ready) |
| P-653 | In progress | #653 open |
| P-671 | Done | #671 merged |
| P-681 | Done | #681 merged |
| P-690 | In progress | #690 open, #3197 |
| P-691 | Done | #691 merged |
| P-698 | Done | #698 merged |
| P-701 | In progress | #701 open, #3203 |
| P-708 | Done | #708 merged |
| P-714 | In progress | #714 open |
| P-723 | In progress | #723 open (ready), #3205 |
| P-725 | In progress | #725 open (ready) |
| P-735 | In progress | #735 open |
| P-738 | Done | #738 merged |
| P-749 | In progress | #749 open |
| P-750 | Done | #750 merged |
| P-751 | Done | #751 open, #3209 |
| P-753 | Done | #753 open, #3211 |
| P-759 | In progress | #759 open |
| P-760 | In progress | #760 open |
| P-761 | Done | #761 merged |
| P-765 | Done | #765 merged |
| P-766 | In progress | #766 open |
| P-770 | In progress | #770 |
| P-771 | In progress | #771 |
| P-774 | Done | #774 merged |
| P-777 | In progress | #777 open (ready) |
| P-779 | In progress | #779 open |
| P-784 | Done | #784 merged |
| P-787 | In progress | #787 open |
| P-788 | In progress | #788 open |
| P-791 | Done | #791 merged |
| P-794 | In progress | #794 open |
| P-795 | In progress | #795 open |
| P-797 | In progress | #797 open |
| P-801 | In progress | #853 open (ready) |
| P-802 | In progress | #802 open |
| P-804 | In progress | #804 open (ready) |
| P-805 | In progress | #805 open |
| P-806 | In progress | #897 open (ready) |
| P-807 | In progress | #807 open |
| P-808 | In progress | #808 open |
| P-810 | In progress | #810 open (ready) |
| P-811 | Done | #811 merged |
| P-813 | In progress | #813 open (ready) |
| P-816 | Done |  |
| P-817 | In progress | #498 open, #817 open, #912 open, #1015 open, #1188 open, #1455 open, #3215 |
| P-819 | Done |  |
| P-821 | In progress | #821 open |
| P-822 | In progress | #822 open, #3199 |
| P-823 | Done | #823 merged |
| P-824 | Done | #824 merged |
| P-825 | In progress | #825 open, #3213 |
| P-826 | In progress | #826 open |
| P-827 | In progress | #827 open |
| P-829 | Done | #829 merged |
| P-833 | In progress | #833 open |
| P-838 | In progress | #838 open |
| P-840 | In progress | #840 open |
| P-841 | In progress | #841 open |
| P-843 | In progress | #843 open |
| P-845 | In progress | #845 open |
| P-846 | In progress | #846 open |
| P-847 | In progress | #847 open |
| P-848 | In progress | #848 open |
| P-849 | In progress | #849 open |
| P-850 | In progress | #850 open |
| P-853 | In progress | #853 open |
| P-855 | In progress | #855 open |
| P-858 | In progress | #858 open (ready) |
| P-861 | In progress | #861 open (ready) |
| P-868 | In progress | #868 open |
| P-872 | In progress | #861 open (ready) |
| P-874 | In progress | #874 open |
| P-875 | In progress | #875 open |
| P-876 | In progress | #886 open (ready) |
| P-881 | In progress | #881 open (ready) |
| P-883 | In progress | #883 open |
| P-884 | Done |  |
| P-886 | In progress | #886 open (ready) |
| P-891 | In progress | #891 open (ready) |
| P-892 | Done | #892 merged |
| P-893 | In progress | #893 open |
| P-896 | In progress | #896 open (ready) |
| P-897 | In progress | #897 open |
| P-898 | In progress | #898 open (ready) |
| P-901 | In progress | #901 open (ready) |
| P-903 | In progress | #903 open (ready) |
| P-905 | In progress | #905 open (ready) |
| P-906 | In progress | #906 open |
| P-907 | In progress | #907 open (ready) |
| P-909 | Done | #909 merged |
| P-910 | Done | #910 merged |
| P-912 | In progress | #912 open |
| P-919 | In progress | #900 open (ready) |
| P-920 | In progress | #920 open (ready) |
| P-922 | In progress | #922 open (ready) |
| P-925 | In progress | #925 open |
| P-926 | In progress | #926 open |
| P-928 | In progress | #900 open (ready) |
| P-929 | In progress | #900 open (ready) |
| P-930 | In progress | #930 open |
| P-932 | In progress | #900 open (ready) |
| P-936 | In progress | #936 open |
| P-938 | In progress | #938 open |
| P-941 | In progress | #941 open |
| P-942 | In progress | #942 open |
| P-943 | In progress | #900 open (ready) |
| P-945 | In progress | #900 open (ready) |
| P-946 | In progress | #900 open (ready) |
| P-950 | In progress | #950 open (ready) |
| P-952 | In progress | #952 closed, #962 open |
| P-955 | In progress | #900 open (ready) |
| P-957 | In progress | #957 open (ready) |
| P-959 | In progress | #959 open (ready) |
| P-961 | In progress | #961 open (ready) |
| P-962 | In progress | #2160 open (ready) |
| P-964 | In progress | #964 open |
| P-965 | In progress | #965 open (ready) |
| P-966 | In progress | #966 open (ready), #3217 |
| P-967 | In progress | #967 open (ready) |
| P-968 | In progress | #968 open (ready) |
| P-969 | In progress | #969 open |
| P-970 | In progress | #970 open (ready) |
| P-971 | In progress | #971 open (ready) |
| P-972 | In progress | #972 open |
| P-974 | In progress | #974 open (ready) |
| P-975 | In progress | #975 open |
| P-976 | In progress | #976 open |
| P-977 | In progress | #977 open (ready) |
| P-978 | In progress | #978 open (ready) |
| P-979 | In progress | #979 open |
| P-980 | In progress | #980 open (ready) |
| P-981 | In progress | #981 open |
| P-982 | In progress | #982 open |
| P-983 | In progress | #983 open (ready) |
| P-984 | In progress | #984 open (ready) |
| P-985 | In progress | #985 open (ready) |
| P-987 | In progress | #987 open (ready) |
| P-988 | Done | #988 open |
| P-989 | In progress | #989 open |
| P-990 | In progress | #990 open |
| P-991 | In progress | #991 open |
| P-992 | In progress | #992 open |
| P-993 | In progress | #993 open |
| P-996 | In progress | #996 open |
| P-997 | In progress | #997 open |
| P-999 | In progress | #999 open (ready) |
| P1263-UNBUILT | In progress | #3108 open |
| PB-596 | In progress | #596 (evolved on main) |
| PEND-1825-1852 | In progress | #1825, #1852, #3355 open (restack of #1825) |
| PERMIT-EXPIRING-DAYS-SETTING | In progress | #2650 open |
| PIN-1 | In progress | #1534 open |
| PIN-2 | Done | #1535 merged |
| PIN-3 | In progress | #1100 open, #1546 open |
| PIN-4 | In progress | #1189 open |
| PIN-5 | In progress | #876 open, #1394 closed, #1547 open, #1767 open |
| PIN-6 | Done | #1548 merged |
| PIN-7 | In progress | #1728 open (ready) |
| PLAN-REPO-CLEANUP | In progress | #873 #2298 #830 #1461 C-04 one path (#1494/#1495 or #1773) |
| PLAN-REPO-DOCS-REFRESH | In progress | #3328 |
| PLAN-STAGE-DOCS-REVIEW | In progress | #3364 |
| PP-1 | In progress | #924 open, #928 open |
| PP-2 | In progress | #924 open, #928 open |
| PR-1022 | In progress | #1022 |
| PR-1064 | Done | #1064 merged |
| PR-1072 | Done | #1072 merged |
| PR-1114 | Done | #1114 merged |
| PR-1153 | Done | #1153 merged |
| PR-1231 | In progress | #1231 open (ready) |
| PR-1248 | Done | #1248 merged |
| PR-1255 | Done | #1255 merged |
| PR-1396 | Done | #1396 merged |
| PR-1450 | Done | #1450 merged |
| PR-1451 | Done | #1451 merged |
| PR-1497 | In progress | #1497 open (ready) |
| PR-1542 | Done |  |
| PR-1591 | In progress | #1591 |
| PR-1681 | In progress | #1681 |
| PR-1691 | Done | #1691 merged |
| PR-1711 | In progress | #1711 |
| PR-1712 | In progress | #1712 |
| PR-1806 | Done | #1806 merged |
| PR-1860 | In progress | #1860 |
| PR-1881 | In progress | #1881 open (ready) |
| PR-1883 | Done | #1883 merged |
| PR-1902 | In progress | #1902 open (ready) |
| PR-1903 | Done | #1903 merged |
| PR-1911 | In progress | #1911 open (ready) |
| PR-1932 | In progress | #1932 open (ready) |
| PR-1943 | In progress | #1943 open (ready) |
| PR-1964 | In progress | #1964 |
| PR-2016 | In progress | #2016 open (ready) |
| PR-2019 | Done | #2019 merged |
| PR-2059 | In progress | #2059 |
| PR-2064 | In progress | #2064 |
| PR-2068 | In progress | #2068 |
| PR-2178 | In progress | #2178 open (ready) |
| PR-2179 | Done |  |
| PR-2180 | In progress | #2180 open (ready) |
| PR-2181 | In progress | #2181 |
| PR-2182 | In progress | #1006 open (ready) |
| PR-2183 | In progress | #2183, #2504 |
| PR-2184 | In progress | #2184 open (ready) |
| PR-2185 | In progress | #2185 |
| PR-2186 | In progress | #2186 |
| PR-2187 | In progress | #2187 open (ready) |
| PR-2188 | In progress | #1817 open (ready) |
| PR-2189 | In progress | #2189 open (ready) |
| PR-2190 | In progress | #2190 open (ready) |
| PR-2191 | In progress | #2191 open (ready) |
| PR-2192 | In progress | #2192 |
| PR-2193 | In progress | #2193 open (ready) |
| PR-2194 | In progress | #2194 |
| PR-2195 | In progress | #2195 open (ready), #3232 |
| PR-2196 | In progress | #2196 |
| PR-2197 | In progress | #2197 |
| PR-2198 | In progress | #2198 |
| PR-2199 | In progress | #2199 open (ready) |
| PR-2200 | In progress | #2200 open (ready) |
| PR-2201 | In progress | #2201, #1243 |
| PR-2202 | In progress | #2202 open (ready) |
| PR-2203 | In progress | #2203 open (ready) |
| PR-2204 | In progress | #2204 open (ready) |
| PR-2205 | In progress | #2205 |
| PR-2206 | In progress | #2206 open (ready) |
| PR-2207 | In progress | #2207, #1890 |
| PR-2208 | In progress | #2208 |
| PR-2209 | In progress | #2209 |
| PR-2210 | In progress | #2210 |
| PR-2211 | In progress | #2211 |
| PR-2212 | In progress | #2212 |
| PR-2213 | In progress | #2213 open (ready) |
| PR-2214 | In progress | #2214 |
| PR-2215 | In progress | #2215 |
| PR-2216 | In progress | #2216 |
| PR-2217 | In progress | #2217 open (ready) |
| PR-2218 | In progress | #2218 |
| PR-2219 | In progress | #2219 |
| PR-2220 | In progress | #2220 |
| PR-2221 | In progress | #2221 |
| PR-2222 | In progress | #2222 |
| PR-2223 | In progress | #2223 |
| PR-2224 | In progress | #2224 |
| PR-2225 | In progress | #2225 open (ready) |
| PR-2226 | In progress | #2226 open (ready) |
| PR-2227 | In progress | #2227 |
| PR-2228 | In progress | #2228 |
| PR-2229 | In progress | #2229 open (ready) |
| PR-2230 | In progress | #2230 open (ready) |
| PR-2231 | In progress | #2231 open (ready) |
| PR-2232 | In progress | #2232 open (ready) |
| PR-2233 | In progress | #2233 open (ready) |
| PR-2234 | In progress | #2234 open (ready) |
| PR-2235 | In progress | #2235 open (ready) |
| PR-2236 | In progress | #2236 open (ready) |
| PR-2237 | In progress | #2237 open (ready) |
| PR-2238 | In progress | #2238 open (ready) |
| PR-2239 | In progress | #2239 |
| PR-2240 | In progress | #2240 open (ready) |
| PR-2241 | In progress | #2241 open (ready) |
| PR-2242 | In progress | #2242 open (ready) |
| PR-2243 | In progress | #2243 open (ready) |
| PR-2244 | In progress | #2244 |
| PR-2245 | In progress | #2245 |
| PR-2246 | In progress | #2246 |
| PR-2247 | In progress | #2247 |
| PR-2248 | In progress | #2248 open (ready) |
| PR-2249 | In progress | #2249 open (ready) |
| PR-2250 | In progress | #2250 |
| PR-2251 | In progress | #2251 |
| PR-2252 | In progress | #2252 |
| PR-2253 | In progress | #2253 |
| PR-2254 | In progress | #2254 |
| PR-2255 | In progress | #2255 open (ready) |
| PR-2256 | In progress | #2256 |
| PR-2257 | In progress | #2257 |
| PR-2258 | In progress | #2258 |
| PR-2259 | In progress | #2259 |
| PR-2260 | In progress | #2260 |
| PR-2261 | In progress | #2261 |
| PR-2262 | In progress | #2262 |
| PR-2263 | In progress | #2263 |
| PR-2264 | In progress | #2264 |
| PR-2265 | In progress | #2265 |
| PR-2266 | In progress | #2266 |
| PR-2267 | In progress | #2267 |
| PR-2268 | In progress | #2268 |
| PR-2269 | In progress | #2269 |
| PR-2270 | In progress | #2270 |
| PR-2271 | In progress | #2271 |
| PR-2272 | In progress | #2272 |
| PR-2273 | In progress | #2273 |
| PR-2274 | In progress | #2274 |
| PR-2275 | In progress | #2275 |
| PR-2276 | In progress | #2276 |
| PR-2277 | In progress | #2277 open (ready) |
| PR-2278 | In progress | #2278 open (ready) |
| PR-2279 | In progress | #2279 |
| PR-2280 | In progress | #2280 open (ready) |
| PR-2281 | In progress | #2281 open |
| PR-2282 | In progress | #2282 |
| PR-2283 | In progress | #2283 |
| PR-2284 | In progress | #2284 |
| PR-2285 | In progress | #2285 |
| PR-2286 | In progress | #2286 |
| PR-2287 | Done | #2287 merged (effbd3cc24) |
| PR-2288 | In progress | #2288 |
| PR-2289 | In progress | #2289 open (ready) |
| PR-2290 | In progress | #2290 open (ready) |
| PR-2291 | In progress | #2291 open |
| PR-2292 | In progress | #2292 |
| PR-2293 | In progress | #2293 open |
| PR-2294 | In progress | #2294 |
| PR-2295 | In progress | #2295 |
| PR-2296 | In progress | #2296 |
| PR-2297 | In progress | #2297 open |
| PR-2298 | In progress | #2298 open (ready) |
| PR-2299 | In progress | #2299 open (ready) |
| PR-2300 | In progress | #2300 open (ready) |
| PR-2301 | In progress | #2301 open (ready) |
| PR-2302 | In progress | #2302 open (ready) |
| PR-2303 | In progress | #2303 open (ready) |
| PR-2304 | In progress | #2304 closed (duplicate of #1822) |
| PR-2305 | In progress | #2305 closed (unmerged), #2369 |
| PR-2306 | In progress | #2306 open (ready) |
| PR-2307 | In progress | #2307 closed (duplicate of #2100) |
| PR-2308 | In progress | #2308 |
| PR-2309 | In progress | #2309 |
| PR-2310 | In progress | #2819 open (ready) |
| PR-2311 | In progress | #2311 |
| PR-2312 | In progress | #2312; #3344 open (ready) |
| PR-2313 | In progress | #2313 |
| PR-2314 | In progress | #2314 open |
| PR-2315 | In progress | #2315 |
| PR-2316 | In progress | #2316 open |
| PR-2317 | In progress | #2317 |
| PR-2318 | In progress | #2318 |
| PR-2319 | In progress | #2319 |
| PR-2320 | In progress | #2320 |
| PR-2321 | In progress | #2321 |
| PR-2322 | In progress | #2322 |
| PR-2323 | In progress | #2323 |
| PR-2324 | In progress | #2324 |
| PR-2325 | In progress | #2325 open (ready) |
| PR-2326 | In progress | #2326 |
| PR-2327 | In progress | #2327 |
| PR-2328 | In progress | #2328 |
| PR-2329 | In progress | #2329 |
| PR-2330 | In progress | #2330 open (ready) |
| PR-2331 | In progress | #2331 |
| PR-2332 | In progress | #2332 |
| PR-2333 | In progress | #2333 |
| PR-2334 | In progress | #2334 |
| PR-2335 | In progress | #2335 |
| PR-2336 | In progress | #2336 |
| PR-2337 | In progress | #2337 |
| PR-2338 | In progress | #2338 |
| PR-2339 | In progress | #2339 |
| PR-2340 | In progress | #2340 |
| PR-2341 | In progress | #2341 |
| PR-2342 | In progress | #2342 open |
| PR-2343 | In progress | #2343 open |
| PR-2344 | In progress | #2344 |
| PR-2345 | In progress | #2345 open |
| PR-2346 | In progress | #2346 closed (duplicate of #1822) |
| PR-2347 | In progress | #2347 open |
| PR-2348 | In progress | #2348 |
| PR-2349 | In progress | #2349 |
| PR-2350 | In progress | #2350 open (ready) |
| PR-2351 | In progress | #2351 open (ready) |
| PR-2352 | In progress | #2352 |
| PR-2353 | In progress | #2353 open |
| PR-2354 | In progress | #2354 |
| PR-2355 | In progress | #2355 |
| PR-2356 | In progress | #2356 |
| PR-2357 | In progress | #2357 open |
| PR-2358 | In progress | #1202 open (ready) |
| PR-2359 | In progress | #2314 open (ready) |
| PR-2360 | In progress | #2360, #2370, #3265 |
| PR-2361 | In progress | #2361 open (ready) |
| PR-2362 | In progress | #2362 open |
| PR-2363 | In progress | #2369, #2306, #1707 |
| PR-2364 | In progress | #2364 open |
| PR-2365 | In progress | #2365 |
| PR-2366 | In progress | #2366, #2371, #2871, #3265 |
| PR-2367 | In progress | #2367 |
| PR-2368 | In progress | #2368 open |
| PR-2369 | In progress | #2369 open |
| PR-2370 | In progress | #2370 |
| PR-2371 | In progress | #2371 |
| PR-2372 | In progress | #2372 |
| PR-2373 | In progress | #2373 |
| PR-2374 | In progress | #2374 open |
| PR-2375 | In progress | #2375 open |
| PR-2376 | In progress | #2376 open |
| PR-2377 | In progress | #2377 open |
| PR-2378 | In progress | #2378 open |
| PR-2379 | In progress | #2379 open |
| PR-2380 | In progress | #2380 open |
| PR-2381 | In progress | #2381 open |
| PR-2382 | In progress | #2382 open |
| PR-2383 | In progress | #2383 open |
| PR-2384 | In progress | #2384 open |
| PR-2385 | In progress | #2385 open |
| PR-2386 | In progress | #2386 open |
| PR-2387 | In progress | #2387 open |
| PR-2388 | In progress | #2388 open |
| PR-2389 | In progress | #2389 open |
| PR-2390 | In progress | #2390 open |
| PR-2391 | In progress | #2391 open |
| PR-2392 | In progress | #2392 open |
| PR-2393 | In progress | #2393 open |
| PR-2394 | In progress | #2394 open |
| PR-2395 | In progress | #2395 open |
| PR-2396 | In progress | #2396 open |
| PR-2397 | In progress | #2397 open |
| PR-2398 | In progress | #2398 open |
| PR-2399 | In progress | #2399 open |
| PR-2400 | In progress | #2400 open |
| PR-2401 | In progress | #2401 open |
| PR-2402 | In progress | #2402 open |
| PR-2403 | In progress | #2403 open |
| PR-2404 | In progress | #2404 open |
| PR-2405 | In progress | #2405 open |
| PR-2406 | In progress | #2406 open |
| PR-2407 | Done | #2407 MERGED (bc9c3abaa8, git-verified) |
| PR-2408 | In progress | #2408 open |
| PR-2409 | In progress | #2409 open |
| PR-2410 | In progress | #2410 open |
| PR-2411 | In progress | #2411 open |
| PR-2412 | In progress | #2412 open |
| PR-2413 | In progress | #2413 open |
| PR-2414 | In progress | #2414 open |
| PR-2415 | In progress | #2415 open |
| PR-2416 | In progress | #2416 open |
| PR-2417 | In progress | #2417 open |
| PR-2418 | In progress | #2418 open |
| PR-2419 | In progress | #2419 open |
| PR-2420 | In progress | #2420 open |
| PR-2421 | Done |  |
| PR-2422 | In progress | #2422 open |
| PR-2423 | In progress | #2423 open |
| PR-2424 | In progress | #2424 open |
| PR-2425 | In progress | #2425 open |
| PR-2426 | In progress | #2426 open |
| PR-2427 | In progress | #2427 open |
| PR-2428 | In progress | #2428 open |
| PR-2429 | In progress | #2429 open |
| PR-2430 | In progress | #2430 open |
| PR-2431 | In progress | #2431 open |
| PR-2432 | In progress | #2432 open |
| PR-2433 | In progress | #2433 open |
| PR-2434 | In progress | #2434 open |
| PR-2435 | In progress | #2435 open |
| PR-2436 | In progress | #2436 open |
| PR-2437 | In progress | #2437 open |
| PR-2438 | In progress | #2438 open |
| PR-2439 | In progress | #2439 open |
| PR-2440 | In progress | #2440 open |
| PR-2441 | In progress | #2441 open |
| PR-2442 | In progress | #2442 open |
| PR-2443 | In progress | #2443 open |
| PR-2444 | In progress | #2444 open |
| PR-2445 | In progress | #2445 open |
| PR-2446 | In progress | #2446 open |
| PR-2447 | In progress | #2447 open |
| PR-2448 | In progress | #2448 open |
| PR-2449 | In progress | #2449 open |
| PR-2450 | In progress | #2450 open |
| PR-2451 | In progress | #2451 open |
| PR-2452 | In progress | #2452 open |
| PR-2453 | In progress | #2453 open |
| PR-2454 | In progress | #2454 open |
| PR-2455 | In progress | #2455 open |
| PR-2456 | In progress | #2456 open |
| PR-2457 | In progress | #2457 open (ready) |
| PR-2458 | In progress | #2458 open |
| PR-2459 | In progress | #2459 open |
| PR-2460 | In progress | #2460 open |
| PR-2461 | In progress | #2461 open |
| PR-2462 | In progress | #2462 open |
| PR-2463 | In progress | #2463 open |
| PR-2464 | In progress | #2464 open |
| PR-2465 | In progress | #2465 open |
| PR-2466 | In progress | #2466 open |
| PR-2467 | In progress | #2467 open |
| PR-2468 | In progress | #2468 open |
| PR-2469 | In progress | #2469 open |
| PR-2470 | In progress | #2470 open |
| PR-2471 | In progress | #2471 open |
| PR-2472 | In progress | #2472 open |
| PR-2473 | In progress | #2473 open |
| PR-2474 | Done | #2474 merged |
| PR-2475 | In progress | #2475 open |
| PR-2476 | In progress | #2476 open |
| PR-2477 | In progress | #2477 open |
| PR-2478 | In progress | #2478 open (ready) |
| PR-2479 | In progress | #2479 open |
| PR-2480 | In progress | #2480 open |
| PR-2481 | In progress | #2481 (state unchecked) |
| PR-2482 | In progress | #2482 open |
| PR-2483 | In progress | #2483 open |
| PR-2484 | In progress | #2484 open |
| PR-2485 | In progress | #2485 open |
| PR-2486 | In progress | #2486 open |
| PR-2487 | In progress | #2487 open |
| PR-2488 | Superseded | #2488 open |
| PR-2489 | In progress | #2489 open |
| PR-2490 | In progress | #2490 open |
| PR-2491 | In progress | #2491 open (ready) |
| PR-2492 | In progress | #2492 open |
| PR-2493 | In progress | #2493 open |
| PR-2494 | In progress | #2494 open (ready) |
| PR-2495 | In progress | #2495 open |
| PR-2496 | In progress | #2496 open |
| PR-2497 | In progress | #2497 open |
| PR-2498 | In progress | #2498 open |
| PR-2499 | In progress | #2499 open |
| PR-2500 | In progress | #2500 open |
| PR-2501 | In progress | #2501 open |
| PR-2502 | In progress | #2502 open |
| PR-2503 | In progress | #2503 open |
| PR-2504 | In progress | #2504 open |
| PR-2505 | In progress | #2505 open (ready) |
| PR-2506 | In progress | #2506 open (ready) |
| PR-2507 | In progress | #2507 open |
| PR-2508 | In progress | #2508 open |
| PR-2509 | In progress | #2509 open (ready) |
| PR-2510 | In progress | #2510 open (ready) |
| PR-2511 | In progress | #2511 open (ready) |
| PR-2512 | In progress | #2512 open (ready) |
| PR-2513 | In progress | #2513 open (ready) |
| PR-2514 | In progress | #2514 open (ready) |
| PR-2515 | In progress | #2515 open (ready) |
| PR-2516 | In progress | #2516 open (ready) |
| PR-2517 | In progress | #2517 open (ready) |
| PR-2518 | In progress | #2518 open |
| PR-2519 | In progress | #2519 open (ready) |
| PR-2520 | In progress | #2520 open |
| PR-2521 | Done | #2521 merged (09288265e8) |
| PR-2522 | In progress | #2522 open (ready) |
| PR-2523 | In progress | #2523 open (ready) |
| PR-2524 | In progress | #2524 open (ready) |
| PR-2525 | In progress | #2525 open |
| PR-2526 | In progress | #2526 open |
| PR-2527 | In progress | #2527 open (ready) |
| PR-2528 | In progress | #2528 open |
| PR-2529 | In progress | #2529 open (ready) |
| PR-2530 | In progress | #2530 open |
| PR-2531 | In progress | #2531 open |
| PR-2532 | In progress | #2532 open |
| PR-2533 | In progress | #2533 open |
| PR-2534 | In progress | #2534 open |
| PR-2535 | In progress | #2535 open |
| PR-2536 | In progress | #2536 open |
| PR-2537 | Done | #2537 |
| PR-2538 | In progress | #2538 open |
| PR-2539 | In progress | #2539 open |
| PR-2540 | Done | #2540 MERGED 12:56 (6d3298c5c9, git-verified) |
| PR-2541 | In progress | #2541 open |
| PR-2542 | In progress | #2542 open |
| PR-2543 | In progress | #2543 open |
| PR-2544 | In progress | #2544 (state unchecked) |
| PR-2545 | In progress | #2545 open |
| PR-2546 | In progress | #2546 open |
| PR-2547 | In progress | #2547 open |
| PR-2548 | Done | #2548 |
| PR-2549 | In progress | #2549 open |
| PR-2550 | In progress | #2550 open |
| PR-2551 | In progress | #2551 open |
| PR-2552 | In progress | #2552 open (ready) |
| PR-2553 | In progress | #2553 open (ready) |
| PR-2554 | In progress | #2554 open (ready) |
| PR-2555 | In progress | #2555 open (ready) |
| PR-2556 | In progress | #2556 open (ready) |
| PR-2557 | In progress | #2557 open |
| PR-2558 | In progress | #2558 open (ready) |
| PR-2559 | In progress | #2559 open |
| PR-2560 | In progress | #2560 open |
| PR-2561 | In progress | #2561 open |
| PR-2562 | In progress | #2562 open |
| PR-2563 | In progress | #2563 merged |
| PR-2564 | In progress | #2564 open |
| PR-2565 | In progress | #2565 open |
| PR-2566 | In progress | #2566 open |
| PR-2567 | In progress | #2567 open |
| PR-2568 | Done |  |
| PR-2569 | In progress | #2569 (state unchecked) |
| PR-2570 | In progress | #2570 open |
| PR-2571 | In progress | #2571 open |
| PR-2572 | In progress | #2572 open |
| PR-2573 | In progress | #2573, #3232 |
| PR-2574 | In progress | #2574 open |
| PR-2575 | In progress | #2575 open |
| PR-2576 | In progress | #2576 open |
| PR-2577 | In progress | #2577 closed |
| PR-2578 | In progress | #2578 open |
| PR-2579 | In progress | #2579 open |
| PR-2580 | In progress | #2580 open |
| PR-2581 | In progress | #2581 open |
| PR-2582 | In progress | #2582 open |
| PR-2583 | In progress | #2583 open |
| PR-2584 | In progress | #2584 open |
| PR-2585 | In progress | #2585 open |
| PR-2586 | In progress | #2586 closed, #1971 |
| PR-2587 | In progress | #2587 closed, #1973 |
| PR-2588 | In progress | #2588 open (stacked) |
| PR-2589 | In progress | #2589 open |
| PR-2590 | In progress | #2590 open |
| PR-2591 | In progress | #2591 closed, #1983 |
| PR-2592 | In progress | #2592 open (stacked) |
| PR-2593 | In progress | #2593 closed, #1999 |
| PR-2594 | In progress | #2594 open |
| PR-2595 | In progress | #2595 closed, #2031 |
| PR-2596 | In progress | #2596 open |
| PR-2597 | In progress | #2597 closed, #2033 |
| PR-2598 | In progress | #2598 open |
| PR-2599 | In progress | #2599 closed, #2039 |
| PR-2600 | In progress | #2600 open |
| PR-2601 | In progress | #2601 closed, #2041 |
| PR-2602 | In progress | #2602 open |
| PR-2603 | In progress | #2603 open |
| PR-2604 | In progress | #2604 open (ready) |
| PR-2605 | In progress | #2605 open (ready) |
| PR-2606 | In progress | #2606 open (ready) |
| PR-2607 | In progress | #2607 open |
| PR-2608 | In progress | #2608 open |
| PR-2609 | In progress | #2609 open |
| PR-2610 | In progress | #2610 open |
| PR-2611 | In progress | #2611 open |
| PR-2612 | In progress | #2612 open |
| PR-2613 | In progress | #2613 open |
| PR-2614 | In progress | #2614 open |
| PR-2615 | In progress | #2615 open |
| PR-2616 | In progress | #2616 open |
| PR-2617 | In progress | #2617 open |
| PR-2618 | In progress | #2618 open |
| PR-2619 | In progress | #2619 open |
| PR-2620 | In progress | #2620 open |
| PR-2621 | In progress | #2621 open |
| PR-2622 | In progress | #2622 open |
| PR-2623 | In progress | #2623 open |
| PR-2624 | In progress | #2624 open |
| PR-2625 | In progress | #2625 open |
| PR-2626 | In progress | #2626 open |
| PR-2627 | In progress | #2627 open |
| PR-2628 | In progress | #2628 open (ready) |
| PR-2629 | In progress | #2629 open |
| PR-2630 | In progress | #2630 open |
| PR-2631 | In progress | #2631 open |
| PR-2632 | In progress | #2632 open |
| PR-2633 | In progress | #2633 open |
| PR-2634 | In progress | #2634 open |
| PR-2635 | In progress | #2635 open |
| PR-2636 | In progress | #2636 open |
| PR-2637 | In progress | #2637 open |
| PR-2639 | In progress | #2639 open |
| PR-2640 | In progress | #2640 open |
| PR-2641 | In progress | #2641 open |
| PR-2642 | In progress | #2642 open |
| PR-2651 | In progress | #2651 open |
| PR-2652 | In progress | #2652 open |
| PR-2653 | In progress | #2653 open |
| PR-2654 | In progress | #2654 open |
| PR-2655 | In progress | #2655 open |
| PR-2656 | In progress | #2656 open |
| PR-2657 | In progress | #2657 open |
| PR-2658 | In progress | #2658 open |
| PR-2659 | In progress | #2659 open |
| PR-2660 | In progress | #2660 open |
| PR-2661 | In progress | #2661 open |
| PR-2662 | Done | #2662, #3206 |
| PR-2663 | In progress | #2663 open |
| PR-2664 | In progress | #2664 open |
| PR-2665 | In progress | #2665 open |
| PR-2666 | In progress | #2666, #3207 |
| PR-2667 | In progress | #2667 open |
| PR-2668 | In progress | #2668 open |
| PR-2669 | In progress | #2669 open |
| PR-2670 | In progress | #2670, #3208 |
| PR-2671 | In progress | #2671 open |
| PR-2672 | In progress | #2672 open |
| PR-2673 | In progress | #2673 open |
| PR-2674 | In progress | #2674 open |
| PR-2675 | In progress | #2675 open |
| PR-2676 | Done | #2676 merged (dc2ea543d6) |
| PR-2677 | In progress | #2677 open |
| PR-2678 | In progress | #2678 open |
| PR-2679 | In progress | #2679 open |
| PR-2680 | In progress | #2680 open |
| PR-2681 | In progress | #2681 open |
| PR-2682 | In progress | #2682 open |
| PR-2683 | In progress | #2683 open |
| PR-2684 | In progress | #2684 open |
| PR-2685 | In progress | #2685 open |
| PR-2686 | In progress | #2686 open |
| PR-2687 | In progress | #2687 open |
| PR-2688 | In progress | #2688 open |
| PR-2689 | In progress | #2689 (closed, Scope Center reopening) |
| PR-2690 | In progress | #2690 open |
| PR-2691 | In progress | #2691, #3210 |
| PR-2692 | In progress | #2692 open |
| PR-2693 | Done | #2693 squash-merged (f45e48e518) |
| PR-2694 | In progress | #2694 open |
| PR-2695 | In progress | #2695 open |
| PR-2696 | In progress | #2696 open |
| PR-2697 | In progress | #2697 open |
| PR-2698 | In progress | #2698, #3229 |
| PR-2699 | In progress | #2699 open |
| PR-2700 | In progress | #2700 open |
| PR-2701 | In progress | #2701 open |
| PR-2702 | In progress | #2702 open |
| PR-2703 | In progress | #2703 open |
| PR-2704 | In progress | #2704, #3230 |
| PR-2705 | In progress | #2705 open |
| PR-2706 | In progress | #2706, #3231 |
| PR-2707 | In progress | #2707 open |
| PR-2708 | In progress | #2708 open |
| PR-2709 | In progress | #2709 open |
| PR-2710 | In progress | #2710 open |
| PR-2711 | In progress | #2711 open |
| PR-2712 | In progress | #2712 open |
| PR-2713 | In progress | #2713 open |
| PR-2714 | In progress | #2714 open |
| PR-2715 | In progress | #2715 open |
| PR-2716 | In progress | #2716, #3233 |
| PR-2722 | In progress | #2722 open |
| PR-2723 | In progress | #2723 open |
| PR-2724 | In progress | #2724 open |
| PR-2725 | In progress | #2725 open |
| PR-2726 | In progress | #2726, #3236 |
| PR-2727 | In progress | #2727 open |
| PR-2728 | In progress | #2728 open |
| PR-2729 | In progress | #2729 open |
| PR-2730 | In progress | #2730 open |
| PR-2731 | In progress | #2731, #3237 |
| PR-2732 | In progress | #2732 open |
| PR-2733 | In progress | #3276 |
| PR-2734 | In progress | #2734 open |
| PR-2735 | Done | #2735 squash-merged (b2e473b416) |
| PR-2736 | In progress | #2736 open |
| PR-2737 | In progress | #2737 open |
| PR-2738 | In progress | #2738 open (ready), #3250 |
| PR-2742 | In progress | #2742 open (ready) |
| PR-2752 | In progress | #2752 open |
| PR-2753 | In progress | #2753 open |
| PR-2754 | In progress | #2754 closed |
| PR-2755 | In progress | #2755 open |
| PR-2756 | In progress | #2756 open |
| PR-2757 | In progress | #2757 open |
| PR-2758 | In progress | #2758 open |
| PR-2759 | In progress | #2759 open |
| PR-2760 | In progress | #2760 closed |
| PR-2761 | In progress | #2761 open |
| PR-2762 | In progress | #2762 open |
| PR-2763 | In progress | #2763 open |
| PR-2764 | In progress | #2764 open |
| PR-2765 | In progress | #2765 closed (duplicate of #2100) |
| PR-2766 | In progress | #2766, #3239 |
| PR-2767 | In progress | #2767 open |
| PR-2768 | In progress | #2768 open |
| PR-2769 | In progress | #2769 open, #3359 open (ready, restack of #1120) |
| PR-2770 | Done | #2770, #3225, #3337 |
| PR-2771 | In progress | #2771 open |
| PR-2772 | In progress | #2772 open |
| PR-2773 | In progress | #2773 open |
| PR-2774 | Done | #2774, #3223 |
| PR-2775 | In progress | #2775, #3240 |
| PR-2776 | In progress | #2776 open |
| PR-2777 | In progress | #2777 open |
| PR-2778 | In progress | #2778 open |
| PR-2779 | In progress | #2779 open |
| PR-2780 | In progress | #2780 open |
| PR-2781 | In progress | #2781 open |
| PR-2782 | In progress | #2782 open |
| PR-2783 | In progress | #2783 open |
| PR-2784 | In progress | #2784 open |
| PR-2785 | In progress | #2785 open |
| PR-2786 | In progress | #2786 open |
| PR-2787 | In progress | #2787 open |
| PR-2788 | In progress | #2788 open |
| PR-2789 | In progress | #2789 open |
| PR-2790 | In progress | #2790 open |
| PR-2791 | In progress | #2791 open |
| PR-2792 | In progress | #2792 open |
| PR-2793 | In progress | #2793 open |
| PR-2794 | In progress | #2794 open |
| PR-2795 | In progress | #2795 open |
| PR-2796 | In progress | #2796 open |
| PR-2797 | In progress | #2797 open |
| PR-2798 | In progress | #2798 open |
| PR-2799 | In progress | #1840 open (ready) |
| PR-2800 | In progress | #1406 open (ready), #3277 |
| PR-2801 | In progress | #2801 open (ready) |
| PR-2802 | Done | #2802 |
| PR-2803 | In progress | #2803 open (ready) |
| PR-2804 | In progress | #2804 open (ready) |
| PR-2805 | In progress | #2805 open (ready) |
| PR-2806 | In progress | #2806 open (ready) |
| PR-2807 | In progress | #2807 open (ready) |
| PR-2808 | Done | #2808 squash-merged (76549dc23a) |
| PR-2810 | Done | #2810 |
| PR-2811 | In progress | #2811 open |
| PR-2812 | In progress | #2812 open |
| PR-2813 | In progress | #2813 open |
| PR-2814 | In progress | #2814 open |
| PR-2817 | In progress | #2817 open |
| PR-2818 | Done | #2818 merged |
| PR-2819 | In progress | #2819 open |
| PR-2823 | In progress | #2823 open (ready) |
| PR-2829 | In progress | #2829 open (ready) |
| PR-2830 | In progress | #2830 open (ready) |
| PR-2831 | In progress | #2831 open (ready) |
| PR-2832 | In progress | #2832 open (ready) |
| PR-2833 | In progress | #2833 open (ready) |
| PR-2834 | In progress | #2834 open |
| PR-2835 | In progress | #2835 open (ready) |
| PR-2836 | In progress | #2836 open (ready) |
| PR-2837 | In progress | #2837 open (ready) |
| PR-2838 | Done | #2838 closed (draft); content on main per Package A (docs/repo-files-followup) |
| PR-2839 | Done | #2839 closed (draft); content on main per Package A (docs/repo-files-followup) |
| PR-2840 | Done | #2840 closed (draft); content on main per Package A (docs/repo-files-followup) |
| PR-2841 | Done | #2841 closed (draft); content on main per Package A (docs/repo-files-followup) |
| PR-2842 | Done | #2842 closed (draft); content on main per Package A (docs/repo-files-followup) |
| PR-2843 | Done | #2843 closed (draft); content on main per Package A (docs/repo-files-followup) |
| PR-2844 | Done | #2844 closed (draft); content on main per Package A (docs/repo-files-followup) |
| PR-2845 | Done | #2845 closed (draft); content on main per Package A (docs/repo-files-followup) |
| PR-2846 | In progress | #2846 closed (draft); content on main per Package A (docs/repo-files-followup), #3243 |
| PR-2847 | Done | #2847 closed (draft); content on main per Package A (docs/repo-files-followup) |
| PR-2848 | In progress | #2848 open (ready) |
| PR-2849 | In progress | #2849 open |
| PR-2850 | In progress | #2850 open (ready), #3241 |
| PR-2851 | In progress | #2851 open (ready), #3242 |
| PR-2852 | In progress | #2852 open (ready), #3253 |
| PR-2853 | In progress | #2853 open (ready) |
| PR-2854 | In progress | #2854 open (ready), #3254 |
| PR-2855 | In progress | #2855 open (ready) |
| PR-2856 | In progress | #2856 open (ready), #3256 |
| PR-2857 | In progress | #2857 open (ready) |
| PR-2858 | In progress | #2858 open (ready), #3259 |
| PR-2859 | In progress | #2859 open (ready) |
| PR-2860 | In progress | #2860 open (ready) |
| PR-2861 | In progress | #2861 open (ready), #3260 |
| PR-2862 | In progress | #2862 open (ready), #3261 |
| PR-2863 | In progress | #2863 open (ready), #3262 |
| PR-2864 | In progress | #2864 open (ready), #3263 |
| PR-2865 | In progress | #2865 open (ready), #3264 |
| PR-2866 | In progress | #2866 open (ready) |
| PR-2867 | In progress | #2867 open (ready) |
| PR-2868 | In progress | #2868 open (ready), #3266 |
| PR-2869 | In progress | #2869 open (ready), #3267 |
| PR-2870 | In progress | #2870 open (ready), #3270 |
| PR-2871 | In progress | #2871 open (ready), #3271 |
| PR-2872 | In progress | #2872 open (ready), #3272 |
| PR-2873 | In progress | #2873 open (ready), #3273 |
| PR-2874 | In progress | #2874 open (ready), #3274 |
| PR-2875 | In progress | #2875 open (ready) |
| PR-2876 | In progress | #2876 open (ready), #3275 |
| PR-2877 | In progress | #2877 open (ready) |
| PR-2878 | In progress | #2878 open (ready) |
| PR-2879 | In progress | #2879 merged into stack (#2878 open, not main) |
| PR-2880 | In progress | #2880 open (ready) |
| PR-2881 | In progress | #2881 open (ready) |
| PR-2882 | In progress | #2882 open (ready) |
| PR-2883 | In progress | #2883 open (ready) |
| PR-2884 | Done | #2884 merged |
| PR-2885 | Done | #2885 merged |
| PR-2886 | In progress | #2886 |
| PR-2887 | In progress | #2887 |
| PR-2888 | In progress | #2888 |
| PR-2889 | Done |  |
| PR-2890 | In progress | #2890 |
| PR-2891 | In progress | #2891 open |
| PR-2892 | In progress | #2892 |
| PR-2893 | In progress | #2893 open |
| PR-2894 | In progress | #2894 |
| PR-2895 | In progress | #2895 |
| PR-2896 | Done |  |
| PR-2897 | Done | #2897 |
| PR-2898 | Done | #2898 merged |
| PR-2899 | In progress | #2899 open (ready) |
| PR-2900 | Done | #2900 MERGED 13:28 (74030a3faf, git-verified) |
| PR-2901 | Done | #2901 merged |
| PR-2902 | Done | #2902 merged |
| PR-2903 | In progress | #2903 open |
| PR-2904 | In progress | #2904 open (ready) |
| PR-2905 | In progress | #2905 |
| PR-2906 | Done | #2906 merged |
| PR-2907 | In progress | #2907 open (ready) |
| PR-2908 | In progress | #2908 open (ready) |
| PR-2909 | In progress | #2909 open (ready) |
| PR-2910 | Done | #2910 open (ready) |
| PR-2911 | In progress | #2911 open |
| PR-2912 | Done | #2912 merged |
| PR-2913 | In progress | #2913 open (draft) |
| PR-2914 | In progress | #2914 open (ready) |
| PR-2915 | In progress | #2915 open (ready), #3341 open (combined API+Web carrier) |
| PR-2916 | In progress | #2916 open (ready), #3341 open (combined API+Web carrier) |
| PR-2917 | Done | #2917 merged |
| PR-2918 | In progress | #2918 closed (carried by #2936 merged) |
| PR-2919 | In progress | #2919 closed (carried by #2936 merged) |
| PR-2920 | In progress | #2920 closed (carried by #2936 merged) |
| PR-2922 | In progress | #2922 open (ready) |
| PR-2923 | In progress | #2923 open (ready) |
| PR-2924 | In progress | #2924 open (ready) |
| PR-2925 | Done | #2925 merged |
| PR-2926 | In progress | #2926 open (ready) |
| PR-2927 | In progress | #2927 closed; #2886 open (different implementation: NewMovementDialog, not the page); #3357 merged |
| PR-2928 | In progress | #2928 open (ready) |
| PR-2929 | In progress | #2929 open (ready) |
| PR-2930 | In progress | #2930 open (ready) |
| PR-2931 | In progress | #2931 open (ready); carrier #2892 |
| PR-2932 | In progress | #2932 open (ready) |
| PR-2933 | In progress | #2933 open (draft) |
| PR-2934 | Done |  |
| PR-2935 | In progress | #2935 open (draft) |
| PR-2936 | Done | #2936 merged |
| PR-2937 | In progress | #2937 draft |
| PR-2938 | In progress | #2938 draft |
| PR-2939 | In progress | #2939 open |
| PR-2940 | In progress | #2940 open |
| PR-2941 | Done |  |
| PR-2946 | Done | #2946 merged |
| PR-2947 | Done | #2947 merged |
| PR-2948 | In progress | #2948 draft |
| PR-2949 | In progress | #2949 open |
| PR-2950 | In progress | #2950 |
| PR-2952 | In progress | #2952 open |
| PR-2953 | In progress | #2953 open |
| PR-2954 | In progress | #2954 open |
| PR-2955 | In progress | #2955 open |
| PR-2957 | Done | #2957 open |
| PR-2958 | In progress | #2958 draft, #3251 |
| PR-2959 | Done | #2959 open |
| PR-2960 | Done | #2960 MERGED (56d9543404, git-verified) |
| PR-2961 | In progress | #2961 open |
| PR-2962 | In progress | #2962 open |
| PR-2963 | Done | #2963 closed; carried by #2980 merged |
| PR-2964 | In progress | #2964 open |
| PR-2965 | In progress | #2965 open |
| PR-2966 | In progress | #2966 open |
| PR-2967 | In progress | #2967 open |
| PR-2968 | In progress | #2968 open |
| PR-2969 | Done | #2969 merged |
| PR-2970 | In progress | #2970 open |
| PR-2971 | In progress | #2971 open |
| PR-2972 | In progress | #2972 closed unmerged, #3356 open (ready) |
| PR-2973 | In progress | #2973 closed; carried by #3004 (open) |
| PR-2974 | Done | #2974 MERGED (5868e67a03, git-verified) |
| PR-2975 | In progress | #2975 open |
| PR-2976 | In progress | #2976 open |
| PR-2977 | In progress | #2977 open |
| PR-2978 | In progress | #2978 open |
| PR-2979 | In progress | #2979 open |
| PR-2980 | Done | #2980 merged |
| PR-2981 | In progress | #2981 closed; carried by #2984 (open) |
| PR-2982 | In progress | #2982 open |
| PR-2983 | In progress | #2983 open |
| PR-2984 | In progress | #2984 open |
| PR-2985 | In progress | #2985 open |
| PR-2986 | In progress | #2986 open |
| PR-2987 | In progress | #2987 open |
| PR-2988 | In progress | #2988 open |
| PR-2989 | In progress | #2989 open |
| PR-2990 | Done | #2974 |
| PR-2991 | In progress | #2991 open |
| PR-2992 | In progress | #2992 open |
| PR-2993 | In progress | #2993 open |
| PR-2994 | In progress | #2994 open |
| PR-2995 | In progress | #2995 open |
| PR-2996 | In progress | #2996 open |
| PR-2997 | In progress | #2997 open |
| PR-2998 | Superseded | #2998 open |
| PR-2999 | In progress | #2999 open |
| PR-3000 | In progress | #3000 closed; carried by #3005 and #3002 (open); #3358 open (ready, restack of #3000) |
| PR-3001 | In progress | #3001 open |
| PR-3002 | In progress | #3002 open |
| PR-3003 | In progress | #3003 open |
| PR-3004 | In progress | #3004 open |
| PR-3005 | In progress | #3005 open |
| PR-3006 | In progress | #3006 open |
| PR-3007 | In progress | #3007 |
| PR-3008 | In progress | #3008 |
| PR-3009 | In progress | #3009 |
| PR-3010 | In progress | #3010 |
| PR-3011 | In progress | #3011 |
| PR-3012 | In progress | #3012 |
| PR-3013 | In progress | #3013 open |
| PR-3014 | In progress | #3014 |
| PR-3015 | In progress | #3015 |
| PR-3016 | In progress | #3016 |
| PR-3017 | In progress | #3017 |
| PR-3018 | In progress | #3018 |
| PR-3019 | In progress | #3019 open |
| PR-3020 | Done | #3020 |
| PR-3021 | In progress | #3021 |
| PR-3022 | In progress | #3022 |
| PR-3023 | In progress | #3023 |
| PR-3024 | In progress | #3024 |
| PR-3025 | In progress | #3025 |
| PR-3026 | In progress | #3026 |
| PR-3027 | In progress | #3027 |
| PR-3028 | In progress | #3028 |
| PR-3029 | In progress | #3029 |
| PR-3030 | In progress | #3030 |
| PR-3031 | In progress | #3031 |
| PR-3032 | In progress | #3032 |
| PR-3033 | In progress | #3033 |
| PR-3034 | In progress | #3034 |
| PR-3035 | In progress | #3035 |
| PR-3036 | In progress | #3036 |
| PR-3037 | In progress | #3037 |
| PR-3038 | In progress | #3038 |
| PR-3039 | In progress | #3039 |
| PR-3040 | Done | #3040 |
| PR-3041 | In progress | #3041 |
| PR-3042 | In progress | #3042 |
| PR-3043 | In progress | #3043 |
| PR-3044 | In progress | #3044 |
| PR-3045 | In progress | #3045 |
| PR-3046 | In progress | #3046 |
| PR-3047 | In progress | #3047 |
| PR-3048 | In progress | #3048 |
| PR-3049 | In progress | #3049 |
| PR-3050 | In progress | #3050 |
| PR-3051 | In progress | #3051 |
| PR-3052 | In progress | #3052 |
| PR-3053 | In progress | #3053 |
| PR-3054 | In progress | #3054 |
| PR-3055 | In progress | #3055 |
| PR-3056 | In progress | #3056 |
| PR-3057 | In progress | #3057 |
| PR-3058 | In progress | #3058 |
| PR-3059 | In progress | #3059 |
| PR-3060 | In progress | #3060 |
| PR-3061 | In progress | #3061 |
| PR-3062 | In progress | #3062 |
| PR-3063 | In progress | #3063 |
| PR-3064 | In progress | #3064 |
| PR-3065 | In progress | #3065 |
| PR-3066 | In progress | #3066 |
| PR-3067 | In progress | #3067 |
| PR-3068 | In progress | #3068 |
| PR-3069 | In progress | #3069 |
| PR-3070 | In progress | #3070 |
| PR-3071 | In progress | #3071 |
| PR-3072 | In progress | #3072 |
| PR-3073 | In progress | #3073 |
| PR-3074 | In progress | #3074 |
| PR-3076 | In progress | #3076 |
| PR-3077 | In progress | #3077 |
| PR-3078 | In progress | #3078 |
| PR-3079 | In progress | #3079 |
| PR-3080 | In progress | #3080 |
| PR-3081 | In progress | #3081 |
| PR-3082 | In progress | #3082 |
| PR-3083 | In progress | #3083 |
| PR-3085 | In progress | #3085 |
| PR-3086 | In progress | #3086 |
| PR-3087 | In progress | #3087 |
| PR-3088 | In progress | #3088 |
| PR-3089 | In progress | #3089 |
| PR-3090 | In progress | #3090 |
| PR-3091 | In progress | #3091 |
| PR-3092 | In progress | #3092 |
| PR-3093 | In progress | #3093 |
| PR-3094 | In progress | #3094 |
| PR-3095 | In progress | #3095 |
| PR-3096 | In progress | #3096 |
| PR-3097 | In progress | #3097 |
| PR-3098 | In progress | #3098 |
| PR-3099 | In progress | #3099 |
| PR-3100 | In progress | #3100 |
| PR-3101 | In progress | #3101 |
| PR-3102 | In progress | #3102 |
| PR-3103 | In progress | #3103 |
| PR-3104 | In progress | #3104 |
| PR-3105 | In progress | #3105 |
| PR-3106 | In progress | #3106 |
| PR-3107 | In progress | #3107 |
| PR-3108 | In progress | #3108 |
| PR-3109 | In progress | #3109 |
| PR-3110 | In progress | #3110 |
| PR-3111 | In progress | #3111 |
| PR-3112 | In progress | #3112 |
| PR-3113 | In progress | #3346 open (ready), #3113, #3219 |
| PR-3114 | In progress | #3114 |
| PR-3115 | In progress | #3115 |
| PR-3116 | In progress | #3116 |
| PR-3117 | In progress | #3117 |
| PR-3118 | In progress | #3118 |
| PR-3119 | In progress | #3119 |
| PR-3120 | In progress | #3120, #3220, #3221, #3224, #3226, #3228 |
| PR-3121 | In progress | #3121 |
| PR-3122 | In progress | #3122 |
| PR-3123 | In progress | #3123 |
| PR-3124 | In progress | #3124 |
| PR-3125 | In progress | #3125 |
| PR-3126 | In progress | #3126 |
| PR-3127 | In progress | #3127 |
| PR-3128 | In progress | #3128 |
| PR-3129 | In progress | #3129 |
| PR-3130 | In progress | #3130 |
| PR-3131 | In progress | #3131 |
| PR-3132 | In progress | #3132 |
| PR-3133 | In progress | #3133 |
| PR-3134 | In progress | #3134 merged, #3218 open |
| PR-3135 | In progress | #3135 |
| PR-3136 | In progress | #3136 |
| PR-3137 | In progress | #3137 |
| PR-3138 | In progress | #3138 |
| PR-3139 | In progress | #3139 |
| PR-3140 | In progress | #3140, #3216 |
| PR-3141 | In progress | #3141 |
| PR-3142 | In progress | #3142, #2300 |
| PR-3143 | In progress | #3143 |
| PR-3144 | In progress | #3144 |
| PR-3145 | In progress | #3145 |
| PR-3146 | In progress | #3146 |
| PR-3147 | In progress | #3147 |
| PR-3148 | In progress | #3148 |
| PR-3149 | In progress | #3149 |
| PR-3150 | In progress | #3150 |
| PR-3151 | In progress | #3151 |
| PR-3152 | In progress | #3152 |
| PR-3153 | In progress | #3153 |
| PR-3154 | In progress | #3154 |
| PR-3155 | In progress | #3155 |
| PR-3156 | In progress | #3156 |
| PR-3157 | In progress | #3157 |
| PR-3158 | In progress | #3158 |
| PR-3159 | In progress | #3159 |
| PR-3160 | In progress | #3160 |
| PR-3161 | In progress | #3161 |
| PR-3162 | In progress | #3162 |
| PR-3163 | In progress | #3163 |
| PR-3164 | In progress | #3164 |
| PR-3165 | In progress | #3165 |
| PR-3166 | In progress | #3166 |
| PR-3167 | In progress | #3167 |
| PR-3168 | In progress | #3168 |
| PR-3169 | In progress | #3169 |
| PR-3170 | In progress | #3170 |
| PR-3171 | In progress | #3171 |
| PR-3172 | In progress | #3172 |
| PR-3173 | In progress | #3173 |
| PR-3174 | In progress | #3174 |
| PR-3175 | In progress | #3175 |
| PR-3176 | In progress | #3176 |
| PR-3177 | In progress | #3177 |
| PR-3178 | In progress | #3178 |
| PR-3179 | In progress | #3179 |
| PR-3180 | In progress | #3180 |
| PR-3181 | In progress | #3181 |
| PR-3182 | In progress | #3182 |
| PR-3183 | In progress | #3183 |
| PR-3184 | In progress | #3184 |
| PR-3185 | In progress | #3185 |
| PR-3186 | In progress | #3186 |
| PR-3187 | In progress | #3187 |
| PR-3188 | In progress | #3188 |
| PR-3189 | In progress | #3189 |
| PR-3190 | In progress | #3190 |
| PR-3191 | In progress | #3191 |
| PR-3193 | Superseded | #3193 |
| PR-3195 | In progress | #3195 |
| PR-3204 | In progress | #3204 |
| PR-3253 | Superseded | #3253 open (rebuild of #2852) |
| PR-3254 | Superseded | #3254 open (rebuild of #2854) |
| PR-3256 | Superseded | #3256 open (rebuild of #2856) |
| PR-3259 | Superseded | #3259 open (rebuild of #2858) |
| PR-3260 | Superseded | #3260 open (rebuild of #2861) |
| PR-3261 | Superseded | #3261 open (rebuild of #2862) |
| PR-3262 | Superseded | #3262 open (rebuild of #2863) |
| PR-3263 | Superseded | #3263 open (rebuild of #2864) |
| PR-3264 | Superseded | #3264 open (rebuild of #2865) |
| PR-3266 | Superseded | #3266 open (rebuild of #2868) |
| PR-3267 | Superseded | #3267 open (rebuild of #2869) |
| PR-3270 | Superseded | #3270 open (rebuild of #2870) |
| PR-3271 | Superseded | #3271 open (rebuild of #2871) |
| PR-3272 | Superseded | #3272 open (rebuild of #2872) |
| PR-3273 | Superseded | #3273 open (rebuild of #2873) |
| PR-3274 | Superseded | #3274 open (rebuild of #2874) |
| PR-3275 | Superseded | #3275 open (rebuild of #2876) |
| PR-3276 | Superseded | #3276 open (rebuild of #2733) |
| PR-3277 | Superseded | #3277 open (rebuild of #2800) |
| PR-3278 | In progress | #3278 |
| PR-3283 | In progress | #3283 |
| PR-3285 | In progress | #3285 |
| PR-3286 | In progress | #3286 |
| PR-3287 | In progress | #3287 |
| PR-3294 | In progress | #3294 |
| PR-3297 | Done | #3297 merged |
| PR-3298 | In progress | #3298 |
| PR-3306 | Done | #3306 |
| PR-3307 | In progress | #3307 |
| PR-3308 | In progress | #3308 |
| PR-3309 | In progress | #3309 |
| PR-3310 | In progress | #3310 |
| PR-3311 | In progress | #3311 |
| PR-3312 | In progress | #3312 |
| PR-3313 | In progress | #3313, #3354 open (sibling siteCreation flake fix) |
| PR-3314 | In progress | #3314 |
| PR-3315 | In progress | #3315 |
| PR-3316 | In progress | #3316 |
| PR-3319 | In progress | #3319 |
| PR-3330 | In progress | #3330 |
| PR-3342 | Done | #3342 |
| PR-3361 | In progress | #3361 |
| PR-353 | In progress | #353 closed |
| PR-373 | Done | #373 merged |
| PR-392 | Done | #392 merged |
| PR-395 | Done | #395 merged |
| PR-421 | In progress | #421 closed |
| PR-430 | In progress | #430 closed |
| PR-529 | In progress | #529 closed |
| PR-532 | In progress | #532 closed |
| PR-584 | In progress | #584 open |
| PR-596 | In progress | #596 open |
| PR-611 | Done |  |
| PR-664 | In progress | #664 closed |
| PR-707 | In progress | #707 open (ready) |
| PR-873 | In progress | #873 open (ready) |
| PR-877 | In progress | #877 open (ready) |
| PRES-1 | In progress | #876 open, #1439 merged, #1440 open, #1441 open, #1442 open, #1482 open, #1767 open |
| PRES-2 | In progress | #1439 merged, #1442 open, #1482 open |
| PRESERVATION-BRANCHES | In progress | #3279, #3280, #3281, #3282, #3288, #3289, #3290, #3291, #3292, #3293, #3295, #3296, #3299, #3300, #3301, #3302, #3303, #3304, #3305 |
| PRINT-LAYOUTS | In progress | #2485 open |
| PROCUREMENT-INVOICE-NO-LINKFILL | In progress | #2640 open |
| PRROW-2717 | In progress | #2717 open, #3234 |
| PRROW-2718 | In progress | #2718 open |
| PRROW-2719 | In progress | #2719 open |
| PRROW-2720 | In progress | #2720 open, #3235 |
| PRROW-2721 | In progress | #2721 open |
| PRROW-2739 | Done | #2739 merged |
| PRROW-2740 | In progress | #2740 open, #3238 |
| PRROW-2741 | In progress | #2741 open |
| PRROW-2743 | In progress | #2743 open |
| PRROW-2744 | In progress | #2744 open |
| PRROW-2745 | In progress | #2745 open |
| PRROW-2746 | In progress | #2746 open |
| PRROW-2747 | In progress | #2747 open |
| PRROW-2748 | In progress | #2748 open |
| PRROW-2749 | In progress | #2749 open |
| PRROW-2750 | In progress | #2750 open |
| PW-1 | In progress | #1581 open, #1587 open, #1597 open |
| PX-07 | In progress | #2882 open (ready) |
| Q-01 | In progress | #1090 open, #1645 open |
| Q-02 | In progress | #1928 open |
| Q-04 | In progress | #3007 |
| R-02 | In progress | #1684 open, #1687 open, #1688 open, #1689 open, #1690 open, #1697 open |
| R-03 | In progress | #1684 open, #1687 open, #1688 open, #1689 open, #1690 open, #1694 open, #1696 open |
| R-04 | In progress | #1994 open, #1871 open |
| R-05 | In progress | #1994 open |
| R-07 | In progress | #1994 open |
| R-09 | In progress | #1994 open |
| R-1 | In progress | #1969 open |
| R-10 | In progress | #1994 open |
| R-11 | In progress | #1874 open (ready), #1927 open (ready) |
| R-12 | In progress | #1977 open |
| R-2 | In progress | #3321 open |
| R-3 | In progress | #970 open (ready) |
| R-32 | In progress | #1994 open, #1840 open |
| R-4 | In progress | #2384 open (ready) |
| R-5 | In progress | #1025 open (ready) |
| R-6 | In progress | #1906 open (ready) |
| R-7 | In progress | #1626 |
| R-8 | In progress | #1084 open (ready) |
| R-9 | In progress | #2828 open (ready) |
| R11-1 | In progress | #1426 open |
| R11-2 | In progress | #2776 #2777-#2796 open |
| R11-3 | In progress | #1947 open |
| R11-4 | In progress | #1482 |
| R11-5 | In progress | #1512 open |
| R11-6 | In progress | #1500 #1821 open |
| R2-1 | In progress | #1014 open |
| R2-10 | In progress | #876 open, #944 closed, #954 closed, #1767 open |
| R2-11 | In progress | #1009 open, #1011 merged, #1034 open |
| R2-12 | In progress | #852 closed, #876 open, #1112 closed, #1767 open, #1840 open |
| R2-13 | In progress | #1729 carrier; #1776 open pending containment, #3352 open (restack of #947) |
| R2-14 | In progress | #939 open, #1020 open |
| R2-15 | In progress | #1081 open, #1819 open |
| R2-2 | In progress | #950 open |
| R2-3 | In progress | #440 closed, #945 open, #957 open |
| R2-4 | In progress | #946 open, #1008 open (built, unmerged) |
| R2-5 | In progress | #876 open, #948 closed, #958 closed, #960 closed, #962 open, #1557 open, #1767 open |
| R2-6 | In progress | #1022 open |
| R2-7 | In progress | #1018 open |
| R2-8 | In progress | #1025 open, #1103 open |
| R2-9 | In progress | #942 open |
| R3-1 | In progress | #882 open, #1516 open, #1837 open, #1839 open |
| R3-10 | In progress | #1001 open |
| R3-11 | In progress | #939 open |
| R3-12 | In progress | #1009 open, #1170 open |
| R3-13 | In progress | #1017 open, #1847 open, #1848 open, #1856 open |
| R3-13A | In progress | #2624 open |
| R3-14 | In progress | #1160 open |
| R3-14A | In progress | #2583 open |
| R3-14B | In progress | #2583 open |
| R3-15 | In progress | #1108 open, #1829 open |
| R3-16 | In progress | #876 open, #1232 open, #1767 open |
| R3-17 | Done | #1026 merged |
| R3-18 | In progress | #1028 merged, #1388 open, #1389 open |
| R3-18-MERGE-HELD | In progress | #2353 open |
| R3-19 | In progress | #1035 open |
| R3-1A | In progress | #2603 open |
| R3-2 | In progress | #897 open |
| R3-20 | In progress | #1256 open |
| R3-21 | Done | #1151 merged |
| R3-21A | In progress | #2592 open |
| R3-22 | In progress | #876 open, #983 open, #1005 open, #1767 open |
| R3-23 | Done | #1032 merged |
| R3-24 | In progress | #876 open, #986 closed, #995 open, #1720 open, #1737 open, #1767 open |
| R3-25 | In progress | #1012 open |
| R3-26 | In progress | #876 open, #878 closed, #961 open, #1767 open, #1769 open |
| R3-27 | In progress | #778 closed, #876 open, #1209 open, #1703 open, #1709 open, #1767 open |
| R3-27A | In progress | #2612 open |
| R3-28 | In progress | #1158 open |
| R3-29 | In progress | #1010 open |
| R3-2A | In progress | #2614 open |
| R3-3 | In progress | #900 open |
| R3-30 | In progress | #876 open, #984 open, #994 open, #1767 open, #1771 open |
| R3-31 | In progress | #1011 merged, #1031 open |
| R3-32 | In progress | #876 open, #965 open, #1104 merged, #1767 open, #1805 MERGED 12:46 (6a015a433f). Auditor 12:49 per main relay: stays جاري (partial, carriers #876 #965 #1767 open) |
| R3-33 | In progress | #880 merged, #1520 open |
| R3-34 | In progress | #1169 open |
| R3-35 | In progress | #932 open |
| R3-36 | In progress | #1189 open, #1190 open, #1191 open |
| R3-37 | In progress | #1190 open, #1406 open |
| R3-38 | In progress | #1121 open |
| R3-39 | In progress | #1189 open (ready) |
| R3-3A | In progress | #2588 open |
| R3-3B | In progress | #2618 open |
| R3-4 | In progress | #1013 open |
| R3-40 | In progress | #1188 open, #1407 closed, #1409 merged into a branch, not main, #1428 open |
| R3-40-FR12 | In progress | #2357 |
| R3-5 | In progress | #1129 open, #1145 open |
| R3-5A | In progress | #2607 open |
| R3-6 | Done | #1805 merged (6a015a433f git-verified ancestor of main), #1003 closed superseded by #1805 |
| R3-7 | In progress | #1127 open |
| R3-8 | In progress | #1111 open |
| R3-8A | In progress | #2585 open |
| R3-9 | In progress | #876 open, #1123 closed, #1150 open, #1767 open, #1800 open, #1801 open, #1802 open, #1997 open |
| R3-9F | In progress | #876 open, #1165 open, #1174 open, #1715 open, #1767 open, #1800 open, #1801 open, #1802 open |
| R3-9R | In progress | #1174 open, #1175 open, #1800 open |
| R3-A | In progress | #1978 open |
| R3-B | In progress | #1969 |
| R3-C | In progress | #1979 open |
| R9-BUILD-1423 | In progress | #1423 open (ready) |
| R9-BUILD-1838 | In progress | #1838 |
| REBUILD-778 | In progress | #778 closed, #1577 open, #1681 open, #1703 open, #1772 open, #3353 open (restack of #778, L3+L1) |
| REBUILD-803 | In progress | #803 closed, #1577 open, #1703 open, #1732 open, #1772 open, #2772 open |
| REBUILD-BRN-15B-PR-WEB | In progress | #2645 open (ready); web slice already on main |
| REBUILD-FR2-AR-GUIDE | In progress | #1720 open, #1723 open, #1767 open, #1771 open, #1814 open, #1816 open |
| REBUILD-P-1514-1517-AGG-FACETS-MENUS | In progress | #1843 |
| REBUILD-P-1863-1865-1866-SERVER | In progress | #1668 open (ready), #1678 open (ready) |
| REBUILD-PR-2310-SAVED-VIEWS | In progress | #2819 |
| REC-4-8-PR-L1 | In progress | #3026, #3028, #3029, #3033, #3036, #3037, #3038 |
| REC-4-8-PR-L2 | In progress | #3308 |
| REC-4-8-PR-L3 | In progress | #2954, #3309 |
| REC-FIBER-CABLE-TYPE | In progress | #3027 |
| REC-FIBER-FIBER-COUNT | In progress | #3027 |
| REC-FIBER-FIBER-MODE | In progress | #3027 |
| REC-FIBER-FIBER-STATUS-CATALOGUE | In progress | #3027 |
| REC-FIBER-OLT-PORT | In progress | #3027 |
| REC-FIBER-OTDR-LOSS-DB | In progress | #3027 |
| REC-FIBER-P0 | In progress | #3027 |
| REC-FIBER-ROUTE-LENGTH-KM | In progress | #3027 |
| REC-FIBER-SERVICE-COST | In progress | #3027 |
| REC-FIBER-SERVICE-ORDER-REF | In progress | #3027 |
| REC-FIBER-SPLITTER-REF | In progress | #3027 |
| REC-FIBER-TEST-EVIDENCE-FILE | In progress | #3027 |
| REC-FIBER-TEST-REPORT-REF | In progress | #3027 |
| REC-GRID-APPLICATION-NO | In progress | #3026 |
| REC-GRID-CAPACITY-KVA | In progress | #3026 |
| REC-GRID-CAPACITY-KW | In progress | #3026 |
| REC-GRID-CONNECTION-FEE | In progress | #3026 |
| REC-GRID-CONTRACTOR-LINK | In progress | #3026 |
| REC-GRID-DEPOSIT | In progress | #3026 |
| REC-GRID-EVIDENCE-FILE | In progress | #3026 |
| REC-GRID-GECOL-STATUS | In progress | #3026 |
| REC-GRID-METER-READING-START | In progress | #3026 |
| REC-GRID-METER-TARIFF | In progress | #3026 |
| REC-GRID-METER-TYPE | In progress | #3026 |
| REC-GRID-P0 | In progress | #3026 |
| REC-GRID-PAYMENT-REF | In progress | #3026 |
| REC-GRID-PHASE-TYPE | In progress | #3026 |
| REC-GRID-QUOTE-REF | In progress | #3026 |
| REC-GRID-UTILITY-ACCOUNT-NO | In progress | #3026 |
| REC-GRID-VOLTAGE-LEVEL | In progress | #3026 |
| REC-P1-3028-CURRENCY | In progress | #3028 |
| REC-P1-3028-EXPECTED-DELIVERY-DATE | In progress | #3028 |
| REC-P1-3028-PAYMENT-TERMS | In progress | #3028 |
| REC-P1-3028-PO-FILE | In progress | #3028 |
| REC-P1-3028-PR-VALUE | In progress | #3028 |
| REC-P1-3028-SUPPLIER-PARTY | In progress | #3028 |
| REC-P1-3028-VAT-AMOUNT | In progress | #3028 |
| REC-P1-3029-ADDRESS | In progress | #3029 |
| REC-P1-3029-BANK-ACCOUNT-NO | In progress | #3029 |
| REC-P1-3029-BANK-NAME | In progress | #3029 |
| REC-P1-3029-CONTACT-EMAIL | In progress | #3029 |
| REC-P1-3029-CONTACT-PHONE | In progress | #3029 |
| REC-P1-3029-CONTRACT-CURRENCY | In progress | #3029 |
| REC-P1-3029-CONTRACT-VALUE | In progress | #3029 |
| REC-P1-3030-FEE-RECEIPT-REF | In progress | #3030 |
| REC-P1-3030-ISSUING-AUTHORITY | In progress | #3030 |
| REC-P1-3030-NA-APPROVED-BY-USER | In progress | #3030 |
| REC-P1-3030-PERMIT-FEE | In progress | #3030 |
| REC-P1-3030-PERMIT-FILE | In progress | #3030 |
| REC-P1-3030-RENEWAL-OF | In progress | #3030 |
| REC-P1-3030-RENEWAL-REMINDER-DATE | In progress | #3030 |
| REC-P1-3031-ISSUES-ESCALATED-TO | In progress | #3031 |
| REC-P1-3031-ISSUES-ESCALATION-DATE | In progress | #3031 |
| REC-P1-3031-ISSUES-EVIDENCE-FILE | In progress | #3031 |
| REC-P1-3031-ISSUES-IMPACT | In progress | #3031 |
| REC-P1-3031-ISSUES-PRIORITY | In progress | #3031 |
| REC-P1-3031-QUALITY-EVIDENCE-FILE | In progress | #3031 |
| REC-P1-3031-QUALITY-INSPECTOR | In progress | #3031 |
| REC-P1-3031-QUALITY-REINSPECTION-DATE | In progress | #3031 |
| REC-P1-3031-QUALITY-REWORK-COST | In progress | #3031 |
| REC-P1-3032-CHANGE-CHANGE-FILE | In progress | #3032 |
| REC-P1-3032-CHANGE-CLOSURE-DATE | In progress | #3032 |
| REC-P1-3032-CHANGE-COST-IMPACT | In progress | #3032 |
| REC-P1-3032-CHANGE-IMPLEMENTATION-DATE | In progress | #3032 |
| REC-P1-3032-CHANGE-IMPLEMENTER | In progress | #3032 |
| REC-P1-3032-CHANGE-REQUESTER | In progress | #3032 |
| REC-P1-3032-CHANGE-RISK-IMPACT | In progress | #3032 |
| REC-P1-3032-CHANGE-ROLLBACK-PLAN | In progress | #3032 |
| REC-P1-3032-CHANGE-SCHEDULE-IMPACT-DAYS | In progress | #3032 |
| REC-P1-3032-CHANGE-SCOPE-IMPACT | In progress | #3032 |
| REC-P1-3032-CHANGE-VERIFICATION-DATE | In progress | #3032 |
| REC-P1-3032-RISKS-CONTINGENCY-COST | In progress | #3032 |
| REC-P1-3032-RISKS-CONTINGENCY-TIME-DAYS | In progress | #3032 |
| REC-P1-3032-RISKS-MATERIALIZED-RECORD | In progress | #3032 |
| REC-P1-3032-RISKS-RESIDUAL-IMPACT | In progress | #3032 |
| REC-P1-3032-RISKS-RESIDUAL-PROBABILITY | In progress | #3032 |
| REC-P1-3032-RISKS-RESIDUAL-SCORE | In progress | #3032 |
| REC-P1-3033-CURRENCY | In progress | #3033 |
| REC-P1-3033-DELIVERY-NOTE-FILE | In progress | #3033 |
| REC-P1-3033-RECEIVER | In progress | #3033 |
| REC-P1-3033-STORE-LOCATION | In progress | #3033 |
| REC-P1-3033-STOREKEEPER | In progress | #3033 |
| REC-P1-3033-SUPPLIER-PARTY | In progress | #3033 |
| REC-P1-3033-TOTAL-VALUE | In progress | #3033 |
| REC-P1-3034-DELIVERABLES-ACCEPTOR | In progress | #3034 |
| REC-P1-3034-DELIVERABLES-REVIEWER | In progress | #3034 |
| REC-P1-3034-DELIVERABLES-REVISION-NO | In progress | #3034 |
| REC-P1-3034-DELIVERABLES-SUBMITTER | In progress | #3034 |
| REC-P1-3034-HANDOVER-ACCEPTANCE-CONDITIONS | In progress | #3034 |
| REC-P1-3034-HANDOVER-ACCEPTANCE-EXCEPTIONS | In progress | #3034 |
| REC-P1-3034-HANDOVER-HOTO-PACKAGE-FILE | In progress | #3034 |
| REC-P1-3034-HANDOVER-OM-ACCEPTED-BY-USER | In progress | #3034 |
| REC-P1-3034-HANDOVER-OPEN-SNAGS-COUNT | In progress | #3034 |
| REC-P1-3034-HANDOVER-RECEIVING-PARTY | In progress | #3034 |
| REC-P1-3035-AS-BUILT-CHECKER | In progress | #3035 |
| REC-P1-3035-AS-BUILT-DRAWINGS-FILE | In progress | #3035 |
| REC-P1-3035-AS-BUILT-INSTALLER | In progress | #3035 |
| REC-P1-3035-AS-BUILT-PIM | In progress | #3035 |
| REC-P1-3035-AS-BUILT-REVISION-DATE | In progress | #3035 |
| REC-P1-3035-AS-BUILT-REVISION-NO | In progress | #3035 |
| REC-P1-3035-AS-BUILT-TESTER | In progress | #3035 |
| REC-P1-3035-AS-BUILT-THROUGHPUT-MBPS | In progress | #3035 |
| REC-P1-3035-AS-BUILT-VSWR | In progress | #3035 |
| REC-P1-3035-MEETINGS-CHAIR | In progress | #3035 |
| REC-P1-3035-MEETINGS-DISTRIBUTION-LIST | In progress | #3035 |
| REC-P1-3035-MEETINGS-DURATION-MINUTES | In progress | #3035 |
| REC-P1-3035-MEETINGS-END-TIME | In progress | #3035 |
| REC-P1-3035-MEETINGS-START-TIME | In progress | #3035 |
| REC-P1-3035-MEETINGS-VENUE | In progress | #3035 |
| REC-P1-3036-ACQUISITION-ACCESS-ROAD | In progress | #3036 |
| REC-P1-3036-ACQUISITION-CONTRACT-FILE | In progress | #3036 |
| REC-P1-3036-ACQUISITION-DEPOSIT | In progress | #3036 |
| REC-P1-3036-ACQUISITION-LEASE-TERM-MONTHS | In progress | #3036 |
| REC-P1-3036-ACQUISITION-PAYMENT-FREQUENCY | In progress | #3036 |
| REC-P1-3036-ACQUISITION-PLOT-AREA-SQM | In progress | #3036 |
| REC-P1-3036-ACQUISITION-POWER-AVAILABLE | In progress | #3036 |
| REC-P1-3036-ACQUISITION-RENT-AMOUNT | In progress | #3036 |
| REC-P1-3036-ACQUISITION-RENT-CURRENCY | In progress | #3036 |
| REC-P1-3036-RF-DESIGN-ANTENNA-GAIN | In progress | #3036 |
| REC-P1-3036-RF-DESIGN-ANTENNA-MODEL | In progress | #3036 |
| REC-P1-3036-RF-DESIGN-ANTENNA-VENDOR | In progress | #3036 |
| REC-P1-3036-RF-DESIGN-CHANNEL | In progress | #3036 |
| REC-P1-3036-RF-DESIGN-EIRP-DBM | In progress | #3036 |
| REC-P1-3036-RF-DESIGN-FREQUENCY-BAND | In progress | #3036 |
| REC-P1-3036-RF-DESIGN-LINK-BUDGET-FILE | In progress | #3036 |
| REC-P1-3036-RF-DESIGN-TSSR-FILE | In progress | #3036 |
| REC-P1-3037-DISMANTLE-DISMANTLE-COST | In progress | #3037 |
| REC-P1-3037-DISMANTLE-DISPOSAL-METHOD | In progress | #3037 |
| REC-P1-3037-DISMANTLE-RECOVERED-MATERIALS | In progress | #3037 |
| REC-P1-3037-DISMANTLE-RESTORATION-VERIFIED | In progress | #3037 |
| REC-P1-3037-DISMANTLE-RFD-FILE | In progress | #3037 |
| REC-P1-3037-INCIDENTS-ACTION-DUE-DATE | In progress | #3037 |
| REC-P1-3037-INCIDENTS-ACTION-OWNER | In progress | #3037 |
| REC-P1-3037-INCIDENTS-AUTHORITY-REF | In progress | #3037 |
| REC-P1-3037-INCIDENTS-EVIDENCE-FILE | In progress | #3037 |
| REC-P1-3037-INCIDENTS-INJURED-NAMES | In progress | #3037 |
| REC-P1-3037-INCIDENTS-LOCATION-DETAIL | In progress | #3037 |
| REC-P1-3037-INCIDENTS-REPORTER | In progress | #3037 |
| REC-P1-3037-INCIDENTS-WITNESS | In progress | #3037 |
| REC-P1-3037-LESSONS-LEARNED-ACTION-DUE-DATE | In progress | #3037 |
| REC-P1-3037-LESSONS-LEARNED-APPLIED-TO-SITES | In progress | #3037 |
| REC-P1-3037-LESSONS-LEARNED-EFFECTIVENESS-CHECKED | In progress | #3037 |
| REC-P1-3037-LESSONS-LEARNED-EVIDENCE-FILE | In progress | #3037 |
| REC-P1-3037-LESSONS-LEARNED-LESSON-OWNER | In progress | #3037 |
| REC-P1-3038-CONTRACT-BOQ-CURRENCY | In progress | #3038 |
| REC-P1-3038-CONTRACT-BOQ-EFFECTIVE-DATE | In progress | #3038 |
| REC-P1-3038-CONTRACT-BOQ-LINE-STATUS | In progress | #3038 |
| REC-P1-3038-CONTRACT-BOQ-LINE-TOTAL | In progress | #3038 |
| REC-P1-3038-CONTRACT-BOQ-MEASURED-QTY | In progress | #3038 |
| REC-P1-3038-CONTRACT-BOQ-REVISION-NO | In progress | #3038 |
| REC-P1-3038-INVOICES-APPROVAL-DATE | In progress | #3038 |
| REC-P1-3038-INVOICES-APPROVER | In progress | #3038 |
| REC-P1-3038-INVOICES-CURRENCY | In progress | #3038 |
| REC-P1-3038-INVOICES-PAID-AMOUNT | In progress | #3038 |
| REC-P1-3038-INVOICES-PAYMENT-METHOD | In progress | #3038 |
| REC-P1-3038-INVOICES-VAT-AMOUNT | In progress | #3038 |
| REC-P1-3038-INVOICES-VAT-RATE | In progress | #3038 |
| REC-P1-3038-TOOLS-EQUIPMENT-CERTIFICATE-FILE | In progress | #3038 |
| REC-P1-3038-TOOLS-EQUIPMENT-LOCATION | In progress | #3038 |
| REC-P1-3038-TOOLS-EQUIPMENT-MAINTENANCE-HISTORY | In progress | #3038 |
| REC-P1-3038-TOOLS-EQUIPMENT-PURCHASE-DATE | In progress | #3038 |
| REC-P1-3038-TOOLS-EQUIPMENT-PURCHASE-PRICE | In progress | #3038 |
| REC-P1-3038-TOOLS-EQUIPMENT-SUPPLIER | In progress | #3038 |
| REC-P1-3038-TOOLS-EQUIPMENT-WARRANTY-EXPIRY | In progress | #3038 |
| REC-P1-3038-WARRANTY-DLP-CLAIM-AMOUNT | In progress | #3038 |
| REC-P1-3038-WARRANTY-DLP-CLAIM-CURRENCY | In progress | #3038 |
| REC-P1-3038-WARRANTY-DLP-DLP-END-DATE | In progress | #3038 |
| REC-P1-3038-WARRANTY-DLP-DLP-START-DATE | In progress | #3038 |
| REC-P1-3038-WARRANTY-DLP-REMINDER-DATE | In progress | #3038 |
| REC-P1-3038-WARRANTY-DLP-RETENTION-AMOUNT | In progress | #3038 |
| REC-P1-3038-WARRANTY-DLP-RETENTION-RELEASE-DATE | In progress | #3038 |
| REC-P1-3039-CAR-DISPATCHER-BOOKING-APPROVER | In progress | #3039 |
| REC-P1-3039-CAR-DISPATCHER-CANCELLATION-DATE | In progress | #3039 |
| REC-P1-3039-CAR-DISPATCHER-CANCELLATION-REASON | In progress | #3039 |
| REC-P1-3039-CAR-DISPATCHER-DRIVER-LICENCE-EXPIRY | In progress | #3039 |
| REC-P1-3039-CAR-DISPATCHER-DRIVER-LICENCE-NO | In progress | #3039 |
| REC-P1-3039-CAR-DISPATCHER-FUEL-LITERS | In progress | #3039 |
| REC-P1-3039-CAR-DISPATCHER-ODOMETER-END | In progress | #3039 |
| REC-P1-3039-CAR-DISPATCHER-ODOMETER-START | In progress | #3039 |
| REC-P1-3039-CAR-DISPATCHER-SEATS | In progress | #3039 |
| REC-P1-3039-CAR-DISPATCHER-TRIP-COST | In progress | #3039 |
| REC-P1-3039-FINANCIAL-ADVANCES-APPROVAL-DATE | In progress | #3039 |
| REC-P1-3039-FINANCIAL-ADVANCES-APPROVER | In progress | #3039 |
| REC-P1-3039-FINANCIAL-ADVANCES-BUDGET-REF | In progress | #3039 |
| REC-P1-3039-FINANCIAL-ADVANCES-RECEIPT-VERIFIED | In progress | #3039 |
| REC-P1-3039-FINANCIAL-ADVANCES-SETTLEMENT-DATE | In progress | #3039 |
| REC-P1-3039-FINANCIAL-ADVANCES-WRITE-OFF | In progress | #3039 |
| REC-REGISTERS-4-8-FIELDS | In progress | #3026, #3027, #3028, #3029, #3030, #3031, #3032, #3033, #3034, #3035, #3036, #3037, #3038, #3039 |
| REG-BAR | In progress | #1760 open, #1762 open, #2390 open |
| REG-CARD | In progress | #2390 open, #2395 open |
| REG-COLUMNS-EDITORS | In progress | #2626 open |
| REG-EDITORS-5 | In progress | #2631 open |
| REG-LINK-CATALOGUE-FIELDS | In progress | #2415 open |
| REG-LOOKUP-SEARCH | In progress | #2023 open (ready), #2246 open |
| REG-NEW-IMPACT | In progress | #2020 open (ready) |
| REG-NEW-TRIG-CHAIN | In progress | #2694 open (ready) |
| REG-NEW-TRIG-CHAIN-REQUIRE-UPLOAD | In progress | #2025 open, #2375 open |
| REG-NEW-TRIG-Q7 | In progress | #2024 |
| REG-NEW-TRIG-STATE | In progress | #2025 open |
| REG-PROP-10 | In progress | #2238 open (ready) |
| REG-PROP-2 | In progress | #2507 open (ready), #2023 open |
| REG-PROP-3 | In progress | #2015 open |
| REG-PROP-4 | In progress | #2017 open |
| REG-PROP-5 | In progress | #2237 open (ready) |
| REG-PROP-6 | In progress | #2249 open (ready) |
| REG-PROP-7 | In progress | #2255 open (ready) |
| REG-PROP-8 | In progress | #2694 open |
| REG-PROP-9 | In progress | #2016 |
| REL-1120-REGISTER-ENTRY | In progress | #2769 open |
| REN-1 | In progress | #624 merged, #1585 open, #1592 open, #1627 open, #1661 open |
| REN-1a | In progress | #1610 open, #1633 open |
| REN-1b | In progress | #1580 open, #1615 open, #1649 open |
| REN-1c | In progress | #1585 open, #1592 open, #1643 open, #1653 open |
| REN-1d | In progress | #1585 open, #1592 open, #1656 open |
| REN-1e | In progress | #1604 open |
| REN-1g | In progress | #1617 open, #1634 open |
| REN-1i | In progress | #1613 open, #1640 open |
| REN-R1 | In progress | #624 merged, #1585 open, #1592 open |
| REN-R13 | In progress | #1581 open |
| REN-R14 | In progress | #1581 open |
| REN-R2 | In progress | #624 merged, #1585 merged, #1592 open (ready) |
| REN-R3 | In progress | #1605 open, #1631 open |
| REN-R4 | In progress | #1537 merged, #1604 open, #1632 open |
| REN-R5 | In progress | #624 merged, #1585 merged, #1592 open (ready), #1864 open (ready) |
| REN-S1 | In progress | #1604 open, #1632 open |
| REN-S2 | In progress | #1604 open, #1632 open |
| REN-S3 | In progress | #1604 open, #1632 open |
| REPAIR-MIRROR-1 | In progress | #2232 open (ready) |
| REPORTS-STATES-TOKENS | In progress | #2619 open |
| RESTACK-44 | Done | #2540 MERGED 12:56 (6d3298c5c9, git-verified) |
| RESTACK-MAIN-63 | In progress | #2427 open |
| RESTORE-1821 | In progress | #1821 open |
| RET-TEST-FIX-1811 | In progress | #1811 #2000 #2001 open |
| REVIEW-JSON-DUP | In progress | #2532 #920 #2645 #1949 #2567 #2557 #1120 closed |
| REVIEW-LEFT-1 | In progress | #650 closed, #2086 open |
| REVIEW-LEFT-12 | In progress | #251 closed, #2091 open |
| REVIEW-LEFT-13 | In progress | #2768 open |
| REVIEW-LEFT-14 | Done | #529 closed unmerged, contained on main (auditor) |
| REVIEW-LEFT-15 | Done | #532 closed unmerged, contained on main (auditor) |
| REVIEW-LEFT-16 | In progress | #541 closed, #2088 open |
| REVIEW-LEFT-17 | In progress | #543 closed, #2093 open |
| REVIEW-LEFT-18 | Done | #2087, #1665 |
| REVIEW-LEFT-19 | In progress | #440 closed, #2100 open |
| REVIEW-LEFT-2 | In progress | #655 closed, #2086 open |
| REVIEW-LEFT-20 | Done | #584 closed unmerged, contained on main (auditor) |
| REVIEW-LEFT-21 | Done | #596 closed unmerged, contained on main (auditor) |
| REVIEW-LEFT-23 | In progress | #421 open (ready) |
| REVIEW-LEFT-23D | In progress | #3333 open |
| REVIEW-LEFT-3 | In progress | #659 closed, #2086 open |
| REVIEW-LEFT-4 | In progress | #664 open, #2086 open |
| REVIEW-LEFT-5 | In progress | #677 closed, #2086 open |
| REVIEW-LEFT-6 | In progress | #837 closed, #2086 open |
| REVIEW-LEFT-7 | In progress | #484 closed, #2086 open |
| REVIEW-LEFT-8 | In progress | #534 closed, #2086 open |
| REVIEW-ZERO-MISSING-170 | Closed carried, awaiting merge | open carriers pending merge |
| RN-1 | In progress | #933 merged, #1148 open |
| RPT-1 | Done |  |
| RPT-10 | Done |  |
| RPT-11 | Done |  |
| RPT-12 | Done |  |
| RPT-13 | Done |  |
| RPT-14 | Done |  |
| RPT-15 | Done |  |
| RPT-16 | In progress | #1840 open (ready) |
| RPT-2 | In progress | #1970 open (ready) |
| RPT-4 | Done |  |
| RPT-5 | Done |  |
| RPT-7 | Done |  |
| RPT-8 | Done |  |
| RPT-9 | Done |  |
| RTL-MIRROR | In progress | #2413 open |
| RULE-1 | Done |  |
| RULE-1-NO-IDLE | Done |  |
| rule-10 | Done |  |
| rule-11 | Done |  |
| rule-12 | Done |  |
| RULE-2 | Done |  |
| RULE-2-NO-PARTIAL-PR | Done |  |
| rule-3 | Done |  |
| rule-4 | Done |  |
| rule-5 | Done |  |
| rule-6 | Done |  |
| rule-7 | Done |  |
| rule-8 | Done |  |
| rule-9 | Done |  |
| RV-1 | In progress | #925 open |
| RULE-PR-TITLES-ENGLISH | Done |  |
| S-1 | In progress | #1348 open, #1356 open, #1879 open |
| S-10 | Done | #867 merged |
| S-11 | In progress | #868 open, #1705 open, #3362 open (ready, glob override carrier) |
| S-12 | In progress | #869 open (ready) |
| S-13 | Done | #660 merged, #870 merged |
| S-13c | In progress | #870 merged, #1704 open |
| S-2 | In progress | #860 closed, #1355 open, #1889 merged |
| S-3 | Done | #862 merged |
| S-4 | In progress | #863 merged, #876 open, #1060 open, #1542 merged, #1543 open, #1714 open, #1767 open |
| S-5 | In progress | #864 merged, #1768 open, #2092 open |
| S-6 | Done | #865 merged |
| S-7 | Done | #819 merged, #866 merged |
| S-8 | In progress | #857 open |
| S-9 | In progress | #858 open |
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
| s13k | In progress | #668 merged, #671 merged, #1817 open |
| s13l | Done | #675 merged |
| s13m | Done | #684 merged, #686 merged |
| s13n | Done | #1995 merged |
| s13o | Done | #689 merged |
| s13p | Done | #792 merged |
| s13q | In progress | #577 merged, #797 open |
| SC-09 | In progress | #2880 open (ready) |
| SC-1 | In progress | #1628 open, #1629 open, #1635 open |
| SC-13 | In progress | #2879 merged into stack (#2878 open, not main) |
| SC-2 | In progress | #1628 open, #1629 open, #1635 open |
| SC-21 | In progress | #2881 open (ready) |
| SC-26 | In progress | #2883 open (ready) |
| SC-27 | In progress | #2883 open (ready) |
| SEC-1 | Done | #1434 merged, #1435 merged, #1399 mis-cite (superseded) |
| SEC-2 | In progress | #2351 (commit 0c4400da5); #421 cite superseded |
| SEC-2369-INSTALLER-MFA | In progress | #2369 |
| SEC-3 | Done | check only, no PR (0 open secret-scanning alerts, per main 9:56) |
| SEC-4 | In progress | #1578 open |
| SEC-OWASP | Plan |  |
| SEC-LOCKOUT-LIMITS-SETTINGS | In progress | #2613 open |
| SET-DEEP-1 | In progress | #2608, #2482 |
| SET-DEEP-10 | In progress | #2236 open (ready) |
| SET-DEEP-11 | In progress | #2983 open |
| SET-DEEP-12 | In progress | #2027 open (ready) |
| SET-DEEP-12A | In progress | #2029 open #2279 open |
| SET-DEEP-12A-LIT-1 | In progress | #2330 open (ready) |
| SET-DEEP-12A-LIT-2 | In progress | #2330 open (ready) |
| SET-DEEP-13 | In progress | #2031 open |
| SET-DEEP-14 | In progress | #943 open (ready) |
| SET-DEEP-15 | In progress | #891 open (ready) |
| SET-DEEP-16 | Done | on main: 22858df326, 85e794d8f1, 34a923242c |
| SET-DEEP-17 | In progress | #2225 |
| SET-DEEP-18 | In progress | #2217 open (ready) |
| SET-DEEP-19 | In progress | #1384 open (ready) |
| SET-DEEP-19-S0 | In progress | #1384 open |
| SET-DEEP-19-S1 | In progress | #2028 open |
| SET-DEEP-19-S2A | In progress | #2035 open |
| SET-DEEP-19-S2B | In progress | #2046 open |
| SET-DEEP-19-S2C | In progress | #2061 open |
| SET-DEEP-19-S3 | In progress | #2055 open |
| SET-DEEP-2 | Done | #772 merged |
| SET-DEEP-20 | In progress | #2116 open (ready) |
| SET-DEEP-21 | In progress | #2213 open (ready), #2823 |
| SET-DEEP-22 | In progress | #2069 open (ready) |
| SET-DEEP-23 | In progress | #2036 open (ready) |
| SET-DEEP-24 | In progress | #1020 open (ready) |
| SET-DEEP-25 | In progress | #2043 open (ready) |
| SET-DEEP-25-FLAG-EDIT-HELD | In progress | #2043 open (ready) |
| SET-DEEP-26 | In progress | #2041 open (ready) |
| SET-DEEP-27 | In progress | #2036 open (ready) |
| SET-DEEP-28 | In progress | #891 open (ready) |
| SET-DEEP-3 | In progress | #2020 open (ready), migration 2771 on main |
| SET-DEEP-4 | In progress | #2243 open (ready) |
| SET-DEEP-5 | In progress | #2233 open (ready) |
| SET-DEEP-6 | In progress | #2029 open |
| SET-DEEP-7 | In progress | #2235 open (ready) |
| SET-DEEP-8 | In progress | #2816 open (ready) |
| SET-DEEP-9 | In progress | #2229 open (ready) |
| SET-GAP-A | Done | #2421 merged |
| SET-GAP-B | In progress | #2425 open |
| SET-GAP-C | In progress | #2429 open |
| SET-GAP-D | In progress | #2430 open |
| SET-GAP-E | In progress | #2431 open |
| SET-GAP-F | In progress | #2442 open |
| SET-GAP-G | In progress | #2727 open |
| SET-KEYS-5 | In progress | #2432 open |
| SET-PROP-1 | In progress | #2373 open (ready) |
| SET-PROP-10 | In progress | #891 open (ready), #2815 open (ready) |
| SET-PROP-11 | In progress | #2225 open (ready) |
| SET-PROP-12 | In progress | #2217 open (ready) |
| SET-PROP-13 | In progress | #2431 (mig 2792) |
| SET-PROP-14 | In progress | #2213 open (ready), #2823 |
| SET-PROP-2 | In progress | #2022 open (ready) |
| SET-PROP-3 | In progress | #2020 open (ready) |
| SET-PROP-4 | In progress | #2020 open (ready) |
| SET-PROP-5 | In progress | #2027 open (ready) |
| SET-PROP-6 | In progress | #891 open (ready), #2686 open |
| SET-PROP-7 | In progress | #2225 open (ready) |
| SET-PROP-8 | In progress | #2213 open (ready), #2823 |
| SET-PROP-9 | In progress | #891 open (ready) |
| SITE-LIST-LIMITS-SETTINGS | In progress | #2621 open |
| SL-1 | In progress | #895 open, #1023 open |
| SL-10 | In progress | #946 open, #1008 open (built, unmerged) |
| SL-11 | In progress | #1224 open, #1296 open, #1297 open, #1299 open, #1322 open, #1323 open, #1324 open, #1783 open, #1285 open, #1287 open, #1253 open, #1269 open, #1273 open, #1274 open, #1276 open, #1278 open, #1281 open, #1288 open, #1290 open, #1291 open, #1292 open, #1293 open, #1294 open, #1295 open, #1298 open, #1738 open, #1742 open, #1743 open, #1744 open, #1746 open, #1887 open |
| SL-12 | In progress | #959 open |
| SL-2 | In progress | #887 open |
| SL-2-CALENDAR | In progress | #2458 open |
| SL-2-CATCHUP | In progress | #887 open (ready), #2752 open (ready) |
| SL-2-DOCLIB | In progress | #2458 open |
| SL-2-PORT | In progress | #2386 open, #2392 open |
| SL-2-WEIGHTSETS | In progress | #2458 open |
| SL-3 | In progress | #1237 open |
| SL-4 | In progress | #891 open |
| SL-5 | In progress | #1729 carrier; #1776 open pending containment, #3352 open (restack of #947) |
| SL-6 | In progress | #889 open |
| SL-7 | In progress | #903 open |
| SL-8 | In progress | #896 open |
| SL-9 | In progress | #894 open |
| SPECGAP-2018 | Done | #2018 |
| SPECGAP-2050 | In progress | #2050 |
| SPECGAP-2088 | In progress | #2088 |
| SPECGAP-2090 | In progress | #2090 |
| SPECGAP-2092 | In progress | #1768 |
| SPECGAP-2100 | In progress | #2100 |
| SPECGAP-2112 | In progress | #2112 |
| SPECGAP-2113 | In progress | #2113 |
| STAFF-CHECK-GENERICISATION | In progress | #2379 |
| SUP-1 | Done | #851 merged |
| SUP-10 | Done | #785 merged, #851 merged |
| SUP-11 | Done | #914 merged into stack base, content on main (evolved) |
| SUP-12 | Done | #915 merged into stack base, content on main (evolved) |
| SUP-13 | Done | #916 merged into stack base, content on main (evolved) |
| SUP-14 | Done | #918 merged into stack base, content on main (evolved) |
| SUP-15 | Done | #1259 merged |
| SUP-16 | In progress | #922 open (ready) |
| SUP-17 | In progress | #925 open, #926 open |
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
| SUP-29 | In progress | #1327 open |
| SUP-3 | Done | #879 merged |
| SUP-30 | In progress | #1328 open |
| SUP-31 | In progress | #1329 open |
| SUP-32 | In progress | #1330 open |
| SUP-33 | In progress | #1339 open |
| SUP-34 | In progress | #1341 open |
| SUP-35 | In progress | #1331 open, #1336 open |
| SUP-36 | In progress | #1342 open |
| SUP-37 | Done | #1344 merged |
| SUP-38 | In progress | #1346 open |
| SUP-39 | Done | #1347 merged |
| SUP-4 | Done | #899 merged |
| SUP-40 | In progress | #854 closed, #1348 open, #1879 open |
| SUP-41 | Done | #1349 merged |
| SUP-42 | Done | #1350 merged |
| SUP-43 | Done | #1351 merged |
| SUP-44 | In progress | #1352 open |
| SUP-45 | In progress | #860 closed, #1355 open |
| SUP-46 | Done | #862 merged, #1357 open |
| SUP-47 | In progress | #1353 open |
| SUP-48 | In progress | #1353 open, #1354 open |
| SUP-49 | In progress | #1356 open |
| SUP-5 | Done |  |
| SUP-50 | Done | #652 merged, #1358 merged |
| SUP-51 | In progress | #860 closed, #1355 open, #1365 open, #1823 open |
| SUP-52 | Done | #1376 merged |
| SUP-53 | In progress | #1387 open |
| SUP-54 | In progress | #1384 open |
| SUP-55 | Done | #1397 merged |
| SUP-56 | Done | #1398 merged |
| SUP-57 | Done | #1254 merged, #1398 merged, #1400 merged, #850 mis-cite (superseded) |
| SUP-58 | Done | #1403 merged |
| SUP-59 | Done | #1411 merged |
| SUP-6 | Done | #748 merged |
| SUP-60 | Done | #1414 merged |
| SUP-61 | Done | #1401 merged |
| SUP-62 | Done | #1413 merged |
| SUP-63 | In progress | #1458 open |
| SUP-64 | In progress | #1526 merged, #1902 open |
| SUP-65 | In progress | #1445 closed, #1446 closed |
| SUP-66 | Done | #1513 merged |
| SUP-67 | In progress | #1357 open, #1543 open |
| SUP-68 | Done | #1642 merged |
| SUP-69 | Done | #1537 merged |
| SUP-7 | Done | #818 merged |
| SUP-70 | In progress | #1580 open |
| SUP-71 | Done | #1659 merged |
| SUP-72 | In progress | #876 open, #881 open, #1767 open |
| SUP-73 | In progress | #876 open, #935 closed, #1767 open |
| SUP-74 | In progress | #876 open, #878 closed, #1718 closed, #1767 open |
| SUP-75 | In progress | #876 open, #986 closed, #1720 open, #1737 open, #1767 open |
| SUP-76 | In progress | #876 open, #985 open, #1723 open, #1767 open |
| SUP-77 | In progress | #876 open, #995 open, #1720 open, #1737 open, #1767 open |
| SUP-78 | In progress | #854 closed, #1348 open |
| SUP-79 | In progress | #251 closed, #1833 open |
| SUP-8 | Done | #736 merged |
| SUP-80 | In progress | #353 closed (contained), #2717 open |
| SUP-81 | In progress | #484 closed, #1838 open, #1987 open |
| SUP-82 | In progress | #541 closed, #1836 open |
| SUP-83 | In progress | #543 closed, #1835 open |
| SUP-84 | In progress | #664 open (ready) |
| SUP-85 | In progress | #1411 merged, #1908 open, #3192 |
| SUP-86 | In progress | #1906 open, #2600 open |
| SUP-87 | In progress | #1571 closed, #1607 open |
| SUP-88 | In progress | #1950 open (ready) |
| SUP-89 | In progress | #1975 open, #1976 open |
| SUP-9 | Done | #737 merged |
| T-3 | In progress | #2954 open |
| TB-1 | Done | #1449 merged |
| TEMPLATE-GEN-AUDIT | In progress | #2411 open |
| TESTS-ERRPATHS | In progress | #2414 #2416 #2417 open |
| TOUCH-TARGETS | In progress | #2410 open |
| TRG-DESIGN | In progress | #2172 open (ready) |
| TRG-F1 | In progress | #2939 open |
| TRG-F10 | Superseded | #2985 open |
| TRG-F11 | In progress | #2982 open |
| TRG-F12 | In progress | #2986 open |
| TRG-F13 | In progress | #2966 open |
| TRG-F2 | In progress | #2939 open |
| TRG-F3 | In progress | #2979 open |
| TRG-F4 | In progress | #2985 open |
| TRG-F5 | In progress | #2939 open |
| TRG-F6 | In progress | #2981 closed; carried by #2984 (open) |
| TRG-F7 | In progress | #2985 open |
| TRG-F8 | In progress | #2986 open |
| TRG-F9 | In progress | #2986 open |
| TRG-PROP-1 | In progress | #2737 open (ready) |
| TRG-PROP-10 | In progress | #2231 open (ready) |
| TRG-PROP-2 | In progress | #2694 open (ready) |
| TRG-PROP-3 | In progress | #2226 open (ready) |
| TRG-PROP-4 | In progress | #2711 open (ready) |
| TRG-PROP-5 | In progress | #2748 open (ready) |
| TRG-PROP-6 | In progress | #2725 open (ready) |
| TRG-PROP-7 | In progress | #2249 open (ready) |
| TRG-PROP-8 | In progress | #2067 open (ready) |
| TRG-PROP-9 | In progress | #2753 open (ready), #2065 |
| TRUNCATED-FLAG-RMA-SUPPLIERS | In progress | #2639 open |
| U-01 | In progress | #2054 open |
| U-02 | In progress | #2105 open |
| U-03 | In progress | #2026 open, #2030 open |
| U-04 | In progress | #2097 open |
| U-05 | In progress | #2032 open |
| U-06 | In progress | #2037 open |
| U-07 | In progress | #2145 open (ready) |
| U-08 | In progress | #2078 open |
| U-09 | In progress | #2989 open; #3344 open (ready) |
| U-10 | In progress | #2060 open |
| U-11 | In progress | #2073 open |
| U-12 | In progress | #2049 open |
| U-13 | In progress | #2280 open (ready) |
| U-14 | In progress | #2038 open |
| U-15 | In progress | #3085 open |
| U-16 | In progress | #2053 open |
| U-17 | In progress | #2991 open |
| U-18 | In progress | #2151 open (ready), ON HOLD FOR MERGE |
| U-19 | In progress | #2034 open |
| U-20 | In progress | #2281 open #2291 open #2295 open #2297 open |
| U-21 | In progress | #2050 open, #2044 open |
| U-22 | In progress | #2042 open, #2082 open, #2106 open |
| U-22-S1 | In progress | #2082 open (ready) |
| U-22-S2 | In progress | #2082 open |
| U-22-S3 | In progress | #2082 open |
| U-22-S4 | In progress | #2106 open |
| U-22-S5 | In progress | #2106 open |
| U-23 | In progress | #2040 open |
| U-24 | In progress | #2280 open (ready) |
| U-25 | In progress | #2036 open |
| U-26 | In progress | #2033 open |
| U-27 | In progress | #2289, #2294, #2849 open |
| U18-1 | In progress | #2140 |
| U18-2 | In progress | #2140, #2151 |
| U18-3 | In progress | #2140 |
| U18-4 | In progress | #2140, #2151 |
| U18-5 | In progress | #2151 |
| U18-6 | In progress | #3298 |
| UI-1 | In progress | #783 |
| UI-2 | In progress | #875 open |
| USERS-GROUPS-STATES | In progress | #2625 open |
| UX-1 | In progress | #895 open, #943 open |
| UX-10 | In progress | #1390 closed, #1391 closed, #1392 closed, #1395 open, #1678 open |
| UX-11 | In progress | #1904 open, #1673 open, #1668 open (superseded by #1673, kept open until main OKs, no closure) |
| UX-12 | In progress | #1863 closed, #1904 open, #1674 open (near-duplicate of #1863, main is deciding) |
| UX-13 | In progress | #1385 open, #1369 open, #1371 open, #1372 open, #1374 open, #1377 open |
| UX-14 | In progress | #3347 open (ready), #1899 open, #1905 open |
| UX-2 | In progress | #909 merged, #940 open |
| UX-3 | In progress | #1211 merged, #1227 open |
| UX-4 | In progress | #1155 open, #1896 open |
| UX-5 | In progress | #912 open |
| UX-6 | In progress | #876 open, #1118 open, #1767 open, #1007 open, #1824 open |
| UX-7 | In progress | #1125 open |
| UX-8 | In progress | #905 open |
| UX-9 | In progress | #876 open, #1359 open, #1360 open, #1361 open, #1362 closed, #1368 closed, #1390 closed, #1391 closed, #1392 closed, #1393 closed, #1394 closed, #1395 open, #1767 open, #1904 open |
| V-1 | In progress | #1152 open, #1157 open, #1522 open |
| V-2 | In progress | #908 open (ready) |
| V-3 | In progress | #907 open, #1880 open, #1888 open, #1890 open |
| V-4 | In progress | #905 open |
| V-5 | In progress | #1024 open |
| V-6 | In progress | #951 open |
| VIS-1 | In progress | #1588 open |
| WF-SITE-LOCKS-ERROR | In progress | #2648 open |
| WH-1 | In progress | #1539 open |
| WH-10 | In progress | #1552 open (ready), #1565 open (ready), #1579 open (ready), #1586 merged, #1591 open (ready), #1594 open (ready), #1600 open (ready), #1601 open (ready), #1606 open (ready), #1612 merged, #1636 open (ready), #1637 open (ready), #1638 open (ready), #1639 open (ready), #1646 open (ready), #1652 open (ready) |
| WH-11 | Done | #1586 merged |
| WH-12 | In progress | #624 merged, #1619 open |
| WH-13 | In progress | #1582 open |
| WH-14 | Done | #1583 merged |
| WH-15 | In progress | #1581 open |
| WH-16 | In progress | #1541 merged, #1595 open |
| WH-17 | In progress | #1536 |
| WH-18 | In progress | #1551 open, #1630 open, #1644 open |
| WH-19 | In progress | #1551 open, #1644 open |
| WH-2 | In progress | #1589 open |
| WH-20 | In progress | #1551 open |
| WH-21 | In progress | #1551 open, #1593 open, #1644 open |
| WH-22 | In progress | #1552 open, #1591 open, #1626 open |
| WH-23 | In progress | #1614 open (ready) |
| WH-24 | In progress | #967 open, #1623 open, #1624 open, #1641 open, #1660 open |
| WH-25 | In progress | #1584 merged, #1596 open |
| WH-26 | In progress | #1545 open, #1590 open, #1599 open, #1910 open, #1911 open |
| WH-27 | In progress | #1576 open |
| WH-28 | In progress | #1559 open, #1567 open, #1575 open, #1603 open, #1621 open |
| WH-29 | In progress | #1553 open (ready), #1571 closed, #1607 open (ready), #1609 open (ready), #1654 open (ready), #1658 open (ready) #2825 open (ready) head 27fb5dd73b |
| WH-3 | In progress | #1558 open, #1574 open |
| WH-30 | In progress | #1566 open, #1568 open, #1570 open, #1572 MERGED f0d4f6a8f8, #1573 open |
| WH-31 | In progress | #1969 open |
| WH-32 | In progress | #1980 open |
| WH-4 | In progress | #1552 open, #1591 open, #1600 open, #1650 open |
| WH-5 | In progress | #1602 merged, #1647 open, #1651 open, #1655 open, #1657 open, #1857 open, #1869 open, #1873 open, #1875 open, #1877 open |
| WH-6 | Done | #1542 merged |
| WH-7 | In progress | #1569 merged, #1579 open |
| WH-8 | In progress | #1565 open; #3343 open draft |
| WH-9 | In progress | #1565 open; #3343 open draft |
| WH-ASN | In progress | #1963 open |
| WH-B1 | In progress | #1951 open |
| WH-B2 | In progress | #1959 open |
| WH-BIN | In progress | #1964 open |
| WH-CC | In progress | #1967 open |
| WH-DR | In progress | #1966 open |
| WH-GS1 | In progress | #1968 open |
| WH-I1 | In progress | #1953 open |
| WH-I2 | In progress | #1955 open |
| WH-LC | In progress | #1962 open |
| WH-LOADMORE | In progress | #2446 open |
| WH-MF | In progress | #1960 open |
| WH-P1 | In progress | #1952 open |
| WH-P2 | In progress | #1956 open |
| WH-Q | In progress | #1961 open |
| X-11 | Done | #651 merged |
| X-13 | In progress | #1084 open |
| XL-1 | In progress | #1443 open, #1444 closed, #1695 open |
| XL-2 | In progress | #1443 open, #1444 closed, #1448 closed, #1695 open |
| XL-3 | In progress | #1443 open, #1448 closed, #1453 closed, #1695 open |
| XL-4 | In progress | #1443 open, #1444 closed, #1466 closed, #1467 closed, #1474 closed, #1477 closed, #1699 open, #1700 open |
| XL-5 | In progress | #1443 open, #1466 closed, #1467 closed, #1474 closed, #1477 closed, #1695 open, #1699 open, #1700 open |
| XL-6 | In progress | #876 open, #1484 open, #1489 open, #1492 open, #1514 closed, #1516 open, #1519 open, #1767 open |
| XL-6c | In progress | #1519 open |
| XL-6e | In progress | #1622 |
| XL-7 | In progress | #876 open, #1477 closed, #1515 merged, #1517 closed, #1521 open, #1523 open, #1767 open |
| XL-8 | In progress | #1443 open, #1453 closed, #1695 open |
