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
  hour; never past `max_submissions`. The token is 32 hex characters, only its SHA-256 hash
  is stored (`token_hash`), it is returned once at creation and never by the public read or the admin list.
- Review needs an entry holder of the register in the form's site region, or an admin.
  Accept is the only path that creates a record, and it goes through every register
  validation trigger.
- No trigger added; no grant, role or permission key changes. Reset: forms are
  configuration ('keep'), submissions are evidence ('log').

## Public page, endpoint and hardening (audit 2026-12-05)

- Switch: Settings key `public_forms.config` (OFF by default; guarded by 3 triggers; System Admin, reason, If-Match, audited). While off, `public_form_json` and `public_form_submit` answer "no such form". Limits are admin-set: per form per hour (20), pending cap per form (200), longest value (1000 chars), per address per hour (10), honeypot (on).
- Endpoint: `GET /public/forms/:token`, `POST /public/forms/:token/submit` (@Public, per-address rate limit, honeypot field `website`, 20000-byte body cap, flat values only). Public read never returns id, site or token. Page: `/forms/:token`. Admin: Settings, Registers, Public forms (switch, limits, forms, submission review).
- Submit takes an advisory lock per form before counting, so concurrent calls cannot pass the hourly limit; the count includes every status.
- A form needs a site on creation; accept is refused when the form has no site; accept runs `reg_clean_data` and is audited, as is reject.
- New objects: 1 setting key, 3 triggers, 6 functions; no new tables, roles or permission keys.
- Public answers carry `Cache-Control: no-store`, `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex, nofollow`; the page adds meta robots and referrer tags.
- Known limits: anyone holding a form's token can use up that form's hourly quota (the quota protects the register, not the form from its token holders; close or rotate the form to stop it). The per-address limit (default 10 per hour) is a Setting; people behind one shared address (NAT) share it, so raise it when a site does that.
