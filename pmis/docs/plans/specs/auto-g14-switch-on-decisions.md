# AUTO-G14: switch-on decisions for the automation seeds that ship OFF

Status (checked against main 2026-12-09): 0 of 4 points executed, 4 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- 4380 link rule defaults (carrier #2075, open): switch the two fill rows on after the carrier merges; nothing on main yet.
- 4116 register chain rules (carrier #2694, open): the engine is not on main; the owner picks which rules to create first.
- 2920 unified numbering (carrier #1932, open): the service is not on main; the owner agrees the site and record code patterns before the switch.
- 8011 link trigger seeds (carrier #2939, open): the decided OFF seed lives only on the open PR; after the merge an admin enables one kind at a time.

| Seed | Carrier | What ships | Default today | What switching on does | Recommendation |
|---|---|---|---|---|---|
| 4380 link rule defaults | #2075 | Two link-fill rows (HLC approval date to procurement, the utility company installation finish to procurement actual end) and the matching link-trigger rows | All rows inactive | An approved record copies a date into the EMPTY field of the record it links to while that record is still in entry (fills), or proposes the copy into an approved target (triggers). Nothing is overwritten. | Switch on the two fills first (they only fill empty fields). Keep the triggers off until the fills ran for a week. |
| 4116 register chain rules | #2694 | The engine (`register_chain_rules`, `register_chain_log`). No rule is seeded. | Engine present, every new rule inactive | Final approval of a record opens ONE draft (state entry) in another register, prefilled from the approved record. One draft per source record and rule. A failing rule never blocks the approval. | Nothing to switch yet: it needs rules. Propose three: NCR closed to readiness, acceptance approved to handover, receipt posted to invoice match. Owner picks which to create. |
| 2920 unified numbering | #1932 (stacked #1934) | One numbering service for document, record and site codes | `numbering.module` is `{"enabled": false}` | Site IDs and record codes are minted by the service instead of typed. While off, every path behaves as before and the new doors answer `numbering_off`. | Switch on only after the numbering patterns for sites and records are agreed (a typed Site ID stays possible). Decide the patterns first, then the switch. |
| 8011 link trigger seeds | #2939 | 16 seed alert rules, one per kind, and the change-time link trigger | DECIDED (2026-12-05): the 16 rules are seeded OFF (`enabled false`, audience: System Admin only) | Once an admin enables a rule in Settings, it notifies System Admins when a link, SLA, stuck-site or similar condition fires. No record is written. | Applied on #2939: the seed ships OFF. Remaining switch-on: an admin enables each kind in Settings after reviewing its params, one kind at a time. |

Open points for the owner, one by one:

1. 4380: switch the two link fills on after merge? (recommend yes, fills only)
2. 4116: which chain rules to create first? (recommend the three named above, each created inactive, then switched on one at a time)
3. 2920: which patterns for site and record codes? (needed before the switch)
4. 8011: DECIDED - the 16 alert rules seed OFF (applied on #2939). The open action is operational, after merge: which kinds does an admin enable first? (recommend one kind at a time, starting with link_orphans)

Not done here, by design: no activation, no seed edit, no new permission key, no grant change.
