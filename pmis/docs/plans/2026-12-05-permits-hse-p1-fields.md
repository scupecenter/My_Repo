# Permits & HSE P1 fields — records review 2026-12-05

Source: the registers best-practice review of 2026-12-05 (section 1.3, permits_hse). Migration 4136, mirror `db/sql/4136_permits_hse_p1_fields.sql`. Additive: no table, no contract path, no permission, role or grant change; nothing already recorded changes.

- **The permit itself** (section Permit): `permit_file` (file), `issuing_authority`, `permit_fee`, `fee_receipt_ref`.
- **Renewal** (section Validity): `renewal_of` (text + `register_links` self-link, same site, labels `permit_type`/`status`, enforce false) and `renewal_reminder_date`.
- **N/A approver as a user** (section N/A): `na_approved_by_user` (user). The legacy free-text `na_approved_by` stays untouched.

Already fixed: the PTW checks (`jsa_tra`, `toolbox_talk`, `work_at_height`, `lifting_plan`, `loto`, `rescue_plan`) are the Settings list EHSCheck since 056 — the review's "free text" note predates that link.

## EHS / Permit to Work completion (ISDP-06, same migration 4136)

`permits_hse` and its `toolbox_talk` check already existed; only the missing named pieces were added:

- **Registers** `permit_to_work` (tower climb, electrical, work at height, lifting, confined space, hot work,
  excavation; relations to site permit, task, work order, team, certificate, PPE issue; toolbox topic/date/
  presenter/attendees; hazards and controls; crew members and a named executor), `ehs_certificates` (holder,
  type, expiry, document, team) and `ppe_issues` (type, serial, issued to, inspection due, condition, team).
  Site-scoped, two levels, Matrix L1 site engineers / L2 team leads, templates, nav, data-reset parts,
  export parts.
- **Settings**: lists PTWWorkType, PTWHazardLevel, PTWStatus, CertificateType, PPEType, PPECondition and the
  `ehs.ptw` setting (requester/approver and executor separation on, max validity 7 days, toolbox/PPE/
  certificates required, extension allowed up to 2 times).
- **Guards in the database**: approver is never the requester, creator, executor or supervisor; validity
  window sane and capped; JSA/TRA, toolbox and PPE Done before approval; tower/electrical/height also
  certificates, rescue plan or LOTO; a linked certificate must cover the whole window. The cycle is
  Requested -> Approved/Rejected -> Active -> Suspended/Closed/Expired (Suspended -> Active/Closed), a
  terminal permit never reopens, Active needs stop-work off and a live window (started date is stamped),
  suspension needs its reason, close-out names a closer other than the approver and confirms the area is
  restored, and an extension needs a reason and an approver other than requester/executor within the
  count and length settings (the extension count is stamped by the guard).
- **Automation/notices**: central `reg_notify` on submit (approver), approval/rejection/activation/
  suspension/close/expiry, extension and stop-work (requester + supervisor); expiry radar for certificates,
  PPE inspection and the permit.
- **Dashboard/report/AI draft**: `ehs_ptw_dashboard()` live counts and `ehs_ptw_ai_draft(record)` read-only draft
  summary (never approves). Generic register screens, offline entry, reports and Ask read the registers as-is.
- **Security**: no new table (register framework RLS/grants stand); new functions SECURITY DEFINER, PUBLIC revoked,
  read functions granted to pmis_app only. No permission is seeded.
