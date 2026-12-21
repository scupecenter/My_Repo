# Construction pack: delay recovery, claims, EOT, HSE, final account and handover

Migration 9927 on the contract lifecycle carrier, settings `construction.pack`, off by default.
Admin only chooses, activates and adds data; writes need admin.settings edit, a reason, and are audited;
admins are notified through the central notification engine when `notify_admins` is on. Reads
(`GET /construction/settings`, `GET /construction`, `GET /construction/deadlines`) need the
`contract_lifecycle` view grant in the API and again in SQL, and every record is filtered in SQL
(`construction_pack_scope_visible`) to the caller's view regions and project memberships through its
contract, project and site references; a record whose reference does not resolve into that scope is
visible only to a System Admin, and a record may only be written into a scope the caller holds.

- **Delay recovery** (`construction_delay_recovery`): delay and recovered days, cause
  (employer/contractor/neutral/force majeure/concurrent), recovery plan, owner, due date, status.
- **Claims** (`construction_claims`): time/cost/disruption/acceleration, event and notice dates, the
  notice deadline derived from `claim_notice_days`, amount and days claimed and awarded, status flow.
- **Extension of time** (`construction_eot_notices`): event date, notice deadline from
  `eot_notice_days`, response deadline from `eot_response_days`, days requested and granted, revised
  completion date, status flow.
- **HSE safety** (`construction_hse_events`): near miss to fatality kinds, lost days, man-hours,
  root cause, corrective action, owner and due date; LTIFR against `hse_ltifr_target`.
- **Final account and handover** (`construction_final_accounts`): original, variations, claims,
  deductions, retention released and previously paid with the balance due; completion, final-account
  due date from `final_account_days`, handover and defects-end dates, and the handover checklist
  (required before agreement while `require_handover_checklist` is on).
- `construction_deadlines_json()` reports overdue EOT/claim notices and responses, recovery and HSE
  actions, final accounts due, and LTIFR. Titles are bilingual (English and Arabic). While off, every
  function answers `not_found`.
