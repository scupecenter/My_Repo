# Links and relations gap 14: more kinds in the personal calendar feed

Status: built in this PR (migration 4130, contract 0.15.4130). Builds on ENG-8 (1444).

## What it does
Five more optional kinds of dated lines in the personal calendar feed (ICS). Each is a switch in `ui.features` section `calendar_feed`, off by default, set in Settings > Screens > Interface (admin, reason, audit). Own rows only.

| Kind | Source | Date | Whose row |
| --- | --- | --- | --- |
| contract_end | Contractors register, company records | contract_end | created by the person |
| lease_end | Site Acquisition register | lease_expiry_date | created by the person |
| absence | absences table | from_date (last day in the description; ended more than 30 days ago left out) | the person's own absences |
| acceptance_test | GECOL register | aat_acceptance_date | created by the person |
| deliverable_due | Deliverables register | due_date, only while accepted_date is empty | created by the person |

Each line has the site code (empty for contract_end and absence), a fixed title and a short code. No link, no note text.

## Data
No table, column, grant or permission key. `ui_features_seed()`, `ui_features_validate(jsonb)` and `calendar_feed_events(text)` are patched in place and idempotently. Nothing changes until an admin turns a kind on and a person turns their own feed on.

## Not done on purpose
Lines for other people (a manager seeing the team) stay out: that needs its own visibility decision.
