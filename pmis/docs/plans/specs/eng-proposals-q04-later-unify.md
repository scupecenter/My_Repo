# ENG proposals list and the Q-04 later-unify list

Status: docs only. Read only. No code, no migration, no table, no permission or setting change. Rows ENG-PROPOSALS and Q-04; the list itself is proposed, not approved. Every engine named here lands off by default behind its own switch, and an engine that touches grants or permissions needs its own owner yes first.

## Problem

Two master rows track the same ground with no carrier: ENG-PROPOSALS (the list of proposed shared engines, marked not approved) and Q-04 (the later-unify list: holder/permission engines, approvals, notifications, schedulers, widget/KPI registry, comments, SLA calendars). The engines themselves are already in flight as separate PRs; what is missing is the one list that records them together, so the owner can see the whole set and say yes or no per engine.

## The Q-04 later-unify list and its carriers (live, 2026-12-05)

| Later-unify item | Engine | Carrier |
|---|---|---|
| Holder/permission engines | ENG-22 | #1940 open (audit + design) |
| Approvals | ENG-23 | #1948 open (audit #1935 closed) |
| Notifications | ENG-24 | #1943 open |
| Schedulers | ENG-25 | #1947 open |
| Widget/KPI registry | ENG-26 | #1942 open |
| Comments | ENG-27 | #1941 open (audit table in the PR) |
| SLA calendars | ENG-28 | #1983 open |

Every Q-04 item already has a carrier PR, each built switch-off by default.

## The wider ENG proposals list (live, 2026-12-05)

| Row | What it is | Carriers |
|---|---|---|
| ENG-1 | Document expiry notices | #624 merged; #1627, #1661 open |
| ENG-2 | Recycle bin for document files and merged sites | #1425 merged; #1531 open |
| ENG-3 | Comments in the global search | #1425 merged; #1554 open |
| ENG-4 | Daily-plan copy previous, recurring schedules, timer notices | #1425 merged; #1553 open |
| ENG-5 | QR labels for tools, equipment and warehouse items | #1530, #1564 open |
| ENG-6 | Warehouse notes through the Field offline queue | #1529 open; #1602 merged |
| ENG-7 | SLA block: not-started, missing attachment, per-register clocks | #1604 open |
| ENG-8 | More kinds in the personal calendar feed | #1528 merged |
| ENG-9 | Labels (9a) and shared record templates (9b) | #1544 merged; #1545 open |
| ENG-10 | Locks for sites and documents | #1552 open (with ENG-14) |
| ENG-11 | Site task Gantt with dependencies and critical path | #1532 spec, #1533 open |
| ENG-12 | Time tracking and timesheets | #1541 merged; #1168, #1595 open |
| ENG-13 | Parent progress roll-up | #1549 open |
| ENG-14 | OCR | #1552 open (with ENG-10) |
| ENG-15 | Electronic sign-off of documents | #1536 open (draft) |
| ENG-16 | Capacity planning by person in hours | #1550 open |
| ENG-17 | Register menu counters, new since last visit | #1538 open |
| ENG-18 | Animated numbers | #1540 open |
| ENG-19 | One RAG engine and one thresholds store | #1944 open |
| ENG-20 | Unified numbering service | #1932, #1934 open |
| ENG-21 | One shared EXIF reader for every photo path | #1939 open |
| ENG-22 | One holder and permission engine | #1940 open |
| ENG-23 | Approval engine | #1948 open |
| ENG-24 | One shared notification engine | #1943 open |
| ENG-25 | One shared scheduler engine | #1947 open |
| ENG-26 | Shared widget and KPI registry | #1942 open |
| ENG-27 | One shared comment engine | #1941 open |
| ENG-28 | One shared calendar engine (SLA calendars) | #1983 open |

## Decisions needed (owner)

1. The list itself is marked not approved: say yes or no per engine. Rows ENG-1 to ENG-28 each have their own carrier PR for review; nothing here asks for a batch approval.
2. Whether any proposed engine should be dropped from the list (its carrier PR then closes unmerged).

## Not done

No engine is built or changed by this PR. No approval is given or implied. The carrier PRs are unchanged.

## Tests

None: docs only. The check is the neutral-docs gate.
