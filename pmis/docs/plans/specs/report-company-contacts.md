# Spec: reports to company contacts (m166)

Contract 0.15.1113, migration 1113.

## Decisions
- Text summary by mail (no PDF, no attachment): the mail door carries subject and body only.
- Generic by report code, `company_score` wired first. The weekly pack is not wired because it is project-wide.
- Rights: Contractors module view and edit, or System Admin. Preview shows the exact text and the addresses; sending needs an explicit confirm. The switch is off by default and is a guarded setting.
- Recipients are only the active contacts of that company with an email. No typed addresses.
- The mail policy stays the second lock: the kind always counts as external.

## Parked
- PDF attachment (needs the mail door to carry a file).
- Weekly pack exposure to external contacts.
