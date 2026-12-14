# Qualification eligibility guard (#3868)

Critical skills (named in the stored allocation setting, guard off by
default) now require a competency valid through the allocation end at
request, commit and reassign; expired or missing qualifications are
refused with a named code. Eligibility verdict on the skills door,
rules module and tests; migration 9669 expanded in place.

Completed: guard keys on the allocation settings screen (EN/AR), skills
door `end_date`, pre-expiry warning and eligible alternatives (expired
holders never listed), contract and mocks in step; merged with current
main, conflicts resolved.

PMI-07 completion: warn-only setting, minimum level per skill, certificate/proof-required skills (no expiry never silently permanent), approved dated exemptions (Sponsor/Board, reason, audit, notification), live-register gap report with alternatives and renewal dates, pre-assignment warning on the allocation screen, DB guard and screen/unit tests in step.
