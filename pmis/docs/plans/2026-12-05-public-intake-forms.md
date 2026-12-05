# Public / external intake form (I-5) — plan

Date: 2026-12-05. Migration: 4243. Review: registers best-practice review §5.7 item 24 / §6.5 I-5.
Status: built (this PR: data + doors). The public web form page and the unauthenticated
API endpoint are a follow-up slice calling `public_form_json()` / `public_form_submit()`.

## Decision

Monday WorkForms / Airtable Forms: an admin defines a form over a register (which fields,
which required, which site the records land in, expiry, submission cap) and shares a link;
a stranger submits without an account. Nothing is written to a register on submit — the
submission waits as `pending` until an entry holder or an admin accepts it (accept inserts
an entry-state `register_records` row through the normal validation triggers, so a bad
submission can never land as a record) or rejects it with a note.

## Rules

- A form's fields are active, non-derived fields of the register, of a type a stranger may
  fill (text/number/date/list/yes_no). Derived/computed fields, user fields and
  external-team fields are not fillable from outside.
- Submit is unauthenticated (`public_form_submit` / `public_form_json` are SECURITY DEFINER
  doors with no actor): light validation only — keys on the form, required present,
  number/date/list/yes_no shapes. Anti-spam: at most 20 pending submissions per form per
  hour; never past `max_submissions`. The token is 32 hex characters and is never returned
  by the public read.
- Review needs an entry holder of the register in the form's site region, or an admin.
  Accept is the only path that creates a record, and it goes through every register
  validation trigger.
- No trigger added; no grant, role or permission key changes. Reset: forms are
  configuration ('keep'), submissions are evidence ('log').
