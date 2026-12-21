# Qualification eligibility guard, complete (PMI-07, #3868)

Stored allocation settings now carry the full guard, off by default:
mode off/warn/block (warn assigns with a named, audited warning;
block refuses), per-critical-skill minimum level, mandatory
certificate (exact code when named) with evidence and required
expiry, pre-expiry warning window, approved time-boxed waivers
(Sponsor/Board authority, reason, duration cap, never for oneself, revocable, audited) and
renewal notifications (one per state through the central unit). The
same verdict is enforced by the database doors at request, commit
and reassign and computed by one rules module for the skills door,
the live competence gap report (from the Competencies register and
open allocations) and the initiation assessment. Assignment and
settings screens show eligibility, near expiry, eligible
alternatives, gaps and waiver approval (EN/AR); contract, schema
and mocks in step; migration 9669 expanded in place with the waiver
table (RLS forced, definer doors only, data-reset covered).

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

PMI-07 audit completion: database guard and gap report enforce
require_evidence/require_expiry from the stored requirements and name
proof_missing/evidence_missing/expiry_missing; proof is the register
owner's certificate_no (8616), verified by DB tests seeding only owner
fields; waivers are critical-skill only, duration-capped by the stored
maximum, step-up on grant/revoke; clearing requirements on the settings
screen clears the derived maps.
