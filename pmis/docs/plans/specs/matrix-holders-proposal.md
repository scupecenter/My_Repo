# AUTO-MATRIX-HOLDERS-8REG: matrix holders per register (proposal only)

Status: PROPOSAL for Ahmed's decision. Nothing is seeded. Holders are authority (who enters, reviews and approves a record), and matrix cells have no disabled flag, so a seed would be live. This document changes no data.

## Holders in force (migration 0020, Q85), by role code, editable in the Matrix screen
Level 1 = Entry, 2 = Review, 3 = Approve. Global cells, rule any_one.

| Register | L1 Entry | L2 Review | L3 Approve |
|---|---|---|---|
| contractors | PROJ_SUPPORT | CW_TL | PM |
| rf_design, acquisition | RF_ENG, MW_ENG, ACQ_TEAM | RFD_ACQ_TL | RFD_ACQ_TL |
| warehouse | INV_SUP | PROJ_SUPPORT | PM |
| quality | SITE_ENG_CW, SITE_ENG_TE | CW_TL, TE_TL | PM |
| issues | SITE_ENG_CW, SITE_ENG_TE, PROJ_SUPPORT | CW_TL, TE_TL | PM |
| risks | PROJ_SUPPORT | CW_TL, TE_TL, RFD_ACQ_TL | PM |
| change_control | PROJ_SUPPORT | CW_TL, TE_TL | PM |
| readiness_handover | SITE_ENG_TE, HOTO_ENG | TE_TL | PM |
| as_built | SITE_ENG_CW, SITE_ENG_TE | CW_TL, TE_TL | PM |
| meetings, deliverables | PROJ_SUPPORT | CW_TL, TE_TL | PM |
| dismantle | SITE_ENG_CW, SITE_ENG_TE | CW_TL, TE_TL | PM |

0020 skips a register whose definition is enabled when it runs (the 0019 registers were left to Q90). A cell that already exists is never overwritten.

## Gaps (from 0019, which seeded level 1 only)
| Register | L1 Entry now | L2 Review now | L3 Approve now |
|---|---|---|---|
| procurement | PROC_TEAM | empty | empty |
| gecol | GECOL_TEAM | empty | empty |
| hlc | HLC_TEAM | empty | empty |
| permits_hse | none (no owner in the owner's answers) | none | none |

Empty review and approve cells send the level to the System Admins' inbox (B10), so nothing is stuck, but no business holder reviews or approves.

## Proposal (not applied)
Follow the 0020 pattern: review = the Team Lead of the stream, approve = PM.
| Register | L1 | L2 | L3 | Open question |
|---|---|---|---|---|
| procurement | PROC_TEAM (as is) | CW_TL, TE_TL | PM | Does Procurement review per scope (CW to CW_TL, TE to TE_TL) rather than both? |
| gecol | GECOL_TEAM (as is) | TE_TL | PM | Is TE_TL the right reviewer for power requests? |
| hlc | HLC_TEAM (as is) | TE_TL | PM | Same question for fiber requests. |
| permits_hse | CW_TL, TE_TL? | none or a safety role | PM | Who owns permits? The owner's answers name no team. |

## How to apply after the decision
Edit the cells in Settings > Matrix (reason and audit already exist), or ask for a seed migration that inserts only missing cells by role code with the 0020 guard (never overwrites). Either path is a permission change and needs Ahmed's yes first.
