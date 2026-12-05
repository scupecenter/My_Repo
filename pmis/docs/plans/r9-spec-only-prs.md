# R-9 spec-only PRs and their build carriers

Carrier for the 25 spec-only PRs (docs only). A spec-only PR leaves its row as not built until the build PR lands. List and mapping below are from the audit.

- #690 docs: P7(b) specs page and the review backlog plan [m007; not recorded]
- #1405 docs(K7b): design for the automatic month-end company score freeze (draft, no co [m159e, m167; 
- #1406 TA-5: cell history popover in tables (spec) [R3-37; UI features]
- #1415 docs(C-02): draft scope for cleanup, phases 2 and 3 (read-only inventory) [C-02; dropped-items]
- #1416 docs(C-04): draft scope for naming sweep and rename (read-only inventory) [C-04; dashboard buil
- #1417 docs(C-05): draft scope for tool-file move (read-only inventory) [C-05; not recorded]
- #1418 P-11: deploy-readiness docs sweep [P-11; Registers]
- #1423 L-A1 spec: related-records panel batch 2 - remaining placements (spec only) [L-A1; Pkg D]
- #1424 L-Tree spec: Library side-tree File Explorer view (spec only) [LI-EXPLORER; not recorded]
- #1439 Spec: Who is working (presence on registers) [PRES-1, PRES-2; UI features]
- #1454 N-063: notification delivery foundation, spec [N-063; second build]
- #1468 docs(m005): draft spec for upload policy valid_rows_only and row indicator [m005; Builder 3]
- #1469 docs(m177): draft spec for Report Center and PDF load test [m177; Builder 3]
- #1470 docs(FR-4): draft spec for the state model with a kind column in Lists [FR-4; Registers]
- #1475 docs(m166): draft spec for reports to company contacts [m166; Data entry]
- #1484 Spec: calculated columns, extending the existing computed columns (XL-6) [XL-6; Unified Layout]
- #1515 docs(registers): spec for row grouping with subtotals on the register grid (XL-7 [XL-7; Unified
- #1532 Spec: site task Gantt with dependencies and critical path (ENG-11) [ENG-11; Unified Layout]
- #1571 Spec: recurrence-of relation and meeting action carry-over (spec only) [WH-29; Data entry]
- #1587 Spec: Plan row to Work link (work type, tasks per row, carry-over) [PW-1; progress-calc]
- #1601 docs(spec): WH-10 missing surfaces (pick list, stores, vendor, reservation, fiel [WH-10; agent-
- #1614 WH-23: OCR follow-ups spec (spec only) [WH-23; Data entry]
- #1838 Docs: spec for registers widening by config (re-write of #484) [SUP-81; dropped-items]
- #1907 Spec: recurrence-of relation and carry-over of meeting actions [SUP-87; agent-01M8FCCJAEYBV0H1R
- #1947 feat(jobs): one shared scheduler engine (ENG-25), audit first [ENG-25; Pkg C]
Note: #1947 is titled "feat(jobs)" but the diff is docs-only - retitle or add code.

## Part 1: the 25 spec-only PRs - who builds each (R-11)
Build mapping verified three ways: master-list row PR refs, open-PR titles (GitHub API, full list), and closed-PR state checks via API.

| Spec PR | Row | Build carried by | Verdict |
|---|---|---|---|
| #690 | m007 (P7(b) specs page + backlog plan) | nothing to build - docs deliverable itself | COMPLETE as docs |
| #1405 | K7b | #1648 (K7b month-end score freeze build, open) | COVERED |
| #1406 | TA-5 / R3-37 | #1190 (cell history popover) + #1570 (warehouse grid) | COVERED |
| #1415 | C-02 | #1461 (C-02 phase 3, open) | COVERED |
| #1416 | C-04 | #1494, #1495 (1/3, 2/3 open) | COVERED |
| #1417 | C-05 | #1462, #1463, #1464 - ALL MERGED (API-verified) | BUILD DONE - close #1417 as landed |
| #1418 | P-11 deploy-readiness docs sweep | nothing to build - docs deliverable itself | COMPLETE as docs |
| #1423 | L-A1 related panel batch 2 | NONE | **UNOWNED BUILD** (owner Pkg D) |
| #1424 | LI-EXPLORER | #1431, #1432, #1437, #1438 (L-Tree batches) | COVERED |
| #1439 | PRES-1/2 | #1440, #1441, #1442, #1482 (field-level presence) | COVERED |
| #1454 | N-063 notification delivery | #1459/#1483/#1491 not open (merged/closed), #1512 open (quiet-time summary) | COVERED; verify foundation-vs-summary split with owner (second build) |
| #1468 | m005 | #1486 (upload policy valid_rows_only) | COVERED |
| #1469 | m177 | #1488 (report outputs + PDF queue test) | COVERED |
| #1470 | FR-4 state model kind column | FR-4 row PRs (Registers agent; #801 etc.) | COVERED |
| #1475 | m166 | #1500 + #1821 (m166 re-land) | COVERED |
| #1484 | XL-6 | #1489, #1492, #1514, #1516, #1519 | COVERED |
| #1515 | XL-7 | #1517, #1521, #1523 + rebuild #1843 | COVERED |
| #1532 | ENG-11 | #1533 (Gantt build) | COVERED |
| #1571 | WH-29 recurrence | #1607 (recurrence-of + carry-over) | COVERED - but DUPLICATE SPEC with #1907, one must close |
| #1587 | PW-1 | #1597 (Plan row to Work link) | COVERED |
| #1601 | WH-10 surfaces | #1565, #1579, #1586, #1591, #1552 | COVERED |
| #1614 | WH-23 OCR follow-ups | #819 (OCR behind admin switch) + #1552 (ENG-14) | COVERED |
| #1838 | SUP-81 registers widening | NONE (re-write of #484, closed unmerged) | **UNOWNED BUILD** (owner dropped-items) |
| #1907 | SUP-87 recurrence | #1607 (same feature as WH-29) | COVERED as build; DUPLICATE of #1571 - close one |
| #1947 | ENG-25 scheduler audit | NONE - audit-first by design (duplication audit ENG-25) | **UNOWNED BUILD** until the audit decision (owner Pkg C) |

Counts: 25 spec-only = 2 docs deliverables complete as-is, 1 build fully landed (#1417, close it), 19 covered by build PRs, 3 unowned builds (#1423 Pkg D, #1838 dropped-items, #1947 Pkg C by design), 1 duplicate-spec pair to resolve (#1571 vs #1907), 1 verify-split (#1454).
