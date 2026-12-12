# Advanced operations GAP2-06..09 (migration 9120)

Report 3 benchmark items B6-B9. One setting `advanced_ops`, every area off by
default, external notification switches off, nothing sent outside the system.
Settings > Workflow > Advanced operations (System Admin section), reason and
If-Match, audit `advanced_ops_update`. New tables have RLS enabled and forced
with a definer-only policy and no direct app grant; merging is reserved for
Ahmed under the auth/RLS gate. No new permission key: doors check existing
modules (settings, contractors, incidents) or named voter eligibility.

## B6 / GAP2-06 Approvals: N-of-M quorum, parallel branches, value-conditional
Existing: fixed two levels, `all_members` votes, decision log in open PR
#1948, approval limits in open PRs #1480/#979. Missing and built here:
`approval_quorum_policies` (area, register, branch, parallel group, quorum
N-of-M, reject threshold, value band and currency, eligible voters EN/AR
names) and append-only `approval_quorum_votes`.
`approval_quorum_evaluate` returns per-branch state; the overall state is
approved only when every applicable parallel branch reaches quorum, rejected
when any branch reaches its reject threshold, and `no_policy` when the value
falls outside every band. Routes: `POST /approval-quorum/policies`,
`/evaluate`, `/votes`.

## B7 / GAP2-07 Contractor/vendor SLA penalties, deductions, scorecards
Existing: contractor performance view, company score with monthly freeze,
penalty calculators in open PRs #593/#989 (computed on read, nothing stored).
Built here: `vendor_sla_rules` (per party or all parties, target, penalty per
unit, cap, currency, period), `vendor_sla_deductions` assessed automatically
(`late_tasks` counted from task instances; other metrics take a measured
value), proposed by default and approved automatically only when
`auto_deductions` is on, and `vendor_scorecards` periodic monthly/quarterly
snapshots with score, grade and metrics. Routes: `POST /vendor-sla/rules`,
`/assess`, `/scorecards/generate`, `GET /vendor-sla/scorecards`.

## B8 / GAP2-08 Document version compare/redlining, multi-reviewer stamps
Existing: file versions per slot, signed/stamped copy markers, extracted text
in `document_texts`, sign-off stamp in open PR #1536. Built here:
`document_version_reviews` (metadata diff, added/removed-word redlines from
the extracted text, same-slot flag) and `document_review_stamps`
(reviewed/approved/rejected/commented per reviewer and round, position,
uploader cannot approve-stamp their own file, minimum-reviewer state).
Routes: `POST /document-review/compare`, `/stamps`,
`GET /document-review/files/{file_id}/stamps`.

## B9 / GAP2-09 Incident investigation RCA, CAPA closure, safety indicators
Existing: incidents register (0183) with root-cause/corrective-action text,
HSE module in open PR #1946, NCR/CAPA register in open PRs #3099/#971.
Built here: `incident_investigations` linked to an incidents record (site and
region copied from the record; method five-whys/fishbone/fault-tree/timeline,
contributing factors, timeline, root cause) and `incident_capa_actions`
(corrective/preventive, owner, due date, effectiveness check, verification).
Closure refuses without a root cause, with open CAPA, or (while
`require_capa_verification` is on) without a verified CAPA; the lead cannot
verify their own closure. A trigger moves the investigation to
`ready_to_close` when every live CAPA is verified.
`incident_safety_indicators_json` reports incident counts by severity, open
and overdue investigations and CAPA, verified CAPA, average days to close and
repeat root-cause categories. Routes: `POST /incident-investigations`,
`/capa`, `/close`, `GET /incident-investigations/indicators`.

## Arabic summary
العمليات المتقدمة (9120): نصاب اعتماد N من M بفروع متوازية وشرط قيمة،
غرامات وخصومات اتفاقية مستوى خدمة المقاولين والمورّدين مع بطاقات أداء
دورية، مقارنة إصدارات المستندات والتخطيط الأحمر مع أختام مراجعين متعددين،
والتحقيق المنظم في الحوادث مع السبب الجذري وإغلاق الإجراءات التصحيحية
ومؤشرات السلامة. الكل معطّل افتراضيًا والإشعار الخارجي معطّل.

## Door checks (migration 9135)

- Vendor scorecards need the Contractors view right (a caller with none is refused).
- Quorum policy and vendor SLA rule changes are for a System Admin, or an admin whose settings (or contractors) edit right covers every region.
- Incident investigation save, CAPA save and close check the region of the incident record: a System Admin, or an admin whose incidents (or settings) edit right covers that region.
- A CAPA action of a closed investigation cannot be added or changed. No new table, no new permission key, no new grant.
# Advanced operations GAP2-06..09 (migration 9120)

Report 3 benchmark items B6-B9. One setting `advanced_ops`, every area off by
default, external notification switches off, nothing sent outside the system.
Settings > Workflow > Advanced operations (System Admin section), reason and
If-Match, audit `advanced_ops_update`. New tables have RLS enabled and forced
with a definer-only policy and no direct app grant; merging is reserved for
Ahmed under the auth/RLS gate. No new permission key: doors check existing
modules (settings, contractors, incidents) or named voter eligibility.

## B6 / GAP2-06 Approvals: N-of-M quorum, parallel branches, value-conditional
Existing: fixed two levels, `all_members` votes, decision log in open PR
#1948, approval limits in open PRs #1480/#979. Missing and built here:
`approval_quorum_policies` (area, register, branch, parallel group, quorum
N-of-M, reject threshold, value band and currency, eligible voters EN/AR
names) and append-only `approval_quorum_votes`.
`approval_quorum_evaluate` returns per-branch state; the overall state is
approved only when every applicable parallel branch reaches quorum, rejected
when any branch reaches its reject threshold, and `no_policy` when the value
falls outside every band. Routes: `POST /approval-quorum/policies`,
`/evaluate`, `/votes`.

## B7 / GAP2-07 Contractor/vendor SLA penalties, deductions, scorecards
Existing: contractor performance view, company score with monthly freeze,
penalty calculators in open PRs #593/#989 (computed on read, nothing stored).
Built here: `vendor_sla_rules` (per party or all parties, target, penalty per
unit, cap, currency, period), `vendor_sla_deductions` assessed automatically
(`late_tasks` counted from task instances; other metrics take a measured
value), proposed by default and approved automatically only when
`auto_deductions` is on, and `vendor_scorecards` periodic monthly/quarterly
snapshots with score, grade and metrics. Routes: `POST /vendor-sla/rules`,
`/assess`, `/scorecards/generate`, `GET /vendor-sla/scorecards`.

## B8 / GAP2-08 Document version compare/redlining, multi-reviewer stamps
Existing: file versions per slot, signed/stamped copy markers, extracted text
in `document_texts`, sign-off stamp in open PR #1536. Built here:
`document_version_reviews` (metadata diff, added/removed-word redlines from
the extracted text, same-slot flag) and `document_review_stamps`
(reviewed/approved/rejected/commented per reviewer and round, position,
uploader cannot approve-stamp their own file, minimum-reviewer state).
Routes: `POST /document-review/compare`, `/stamps`,
`GET /document-review/files/{file_id}/stamps`.

UI (stacked on this backend): a Review button on every document file of a
task or register-record slot while the `document_review` area is on; the
panel lists stamps with their state (pending/approved/rejected against
`min_reviewers`), adds a stamp per reviewer and round, and compares the
file against another version of the slot (metadata diff, same-slot flag,
added/removed-word redlines from the extracted text). The uploader is not
offered the approve stamp on their own file; the server still refuses it
(422). i18n EN+AR, mobile-wrap layout.

## B9 / GAP2-09 Incident investigation RCA, CAPA closure, safety indicators
Existing: incidents register (0183) with root-cause/corrective-action text,
HSE module in open PR #1946, NCR/CAPA register in open PRs #3099/#971.
Built here: `incident_investigations` linked to an incidents record (site and
region copied from the record; method five-whys/fishbone/fault-tree/timeline,
contributing factors, timeline, root cause) and `incident_capa_actions`
(corrective/preventive, owner, due date, effectiveness check, verification).
Closure refuses without a root cause, with open CAPA, or (while
`require_capa_verification` is on) without a verified CAPA; the lead cannot
verify their own closure. A trigger moves the investigation to
`ready_to_close` when every live CAPA is verified.
`incident_safety_indicators_json` reports incident counts by severity, open
and overdue investigations and CAPA, verified CAPA, average days to close and
repeat root-cause categories. Routes: `POST /incident-investigations`,
`/capa`, `/close`, `GET /incident-investigations/indicators`.

## Arabic summary
العمليات المتقدمة (9120): نصاب اعتماد N من M بفروع متوازية وشرط قيمة،
غرامات وخصومات اتفاقية مستوى خدمة المقاولين والمورّدين مع بطاقات أداء
دورية، مقارنة إصدارات المستندات والتخطيط الأحمر مع أختام مراجعين متعددين،
والتحقيق المنظم في الحوادث مع السبب الجذري وإغلاق الإجراءات التصحيحية
ومؤشرات السلامة. الكل معطّل افتراضيًا والإشعار الخارجي معطّل.

## Door checks (migration 9135)

- Vendor scorecards need the Contractors view right (a caller with none is refused).
- Quorum policy and vendor SLA rule changes are for a System Admin, or an admin whose settings (or contractors) edit right covers every region.
- Incident investigation save, CAPA save and close check the region of the incident record: a System Admin, or an admin whose incidents (or settings) edit right covers that region.
- A CAPA action of a closed investigation cannot be added or changed. No new table, no new permission key, no new grant.

## Closed investigation freeze (migration 9344)

- `incident_investigation_save` refuses an investigation that is already closed, and a trigger on `incident_investigations` refuses any change to a closed row. No new table, no new permission key, no new grant.

## Review hardening (migration 9420)

- `incident_capa_save` reads the investigation row `FOR UPDATE`, so a close that commits during a CAPA save cannot leave a CAPA on a closed investigation.
- `document_review_stamp` needs the `sites.documents` edit right on the file's slot region, in addition to the view right. A view-only user cannot stamp. System Admin and global editors are unchanged.
- `vendor_sla_assess` accepts client measured values only for the metrics of the party's active rules (the declared set), each a number from 0 to 1000000. An unknown metric, a non-object, a non-number or an out-of-range value is refused. `late_tasks` is still counted on the server and a sent value is ignored.
- Tighten only: no table, no grant, no permission key.
