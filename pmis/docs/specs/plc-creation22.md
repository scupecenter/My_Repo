# PLC project creation and settings foundation (persisted)

PLC-041..PLC-062

Surface in its place: route `pmo/plc-creation` (web and mobile, one column on
narrow screens), API `pmo/plc-creation/*`. One project record and one creation
screen: an accepted request opens or resumes the same draft by idempotency
key and resubmission never duplicates. Creation steps are visible (identity,
lifecycle/template, scope/WBS, responsibilities, dates/budget when required,
review/submit); a draft in preparation is excluded server-side from the
project switcher, execution, indicators, global search and operational
reports. Fields are staged by type; manual creation never bypasses a
mandatory intake gate and acceptance is neither approval nor activation.
Submission freezes the record, PLC version, responsibility matrix, decision
path, pinned policy and a SHA-256 fingerprint; the creator cannot approve
and there is no default auto-approval. Approval and activation are separate;
an approved inactive project stays outside execution and activation needs an
owner/members/dates/budget-or-exemption readiness list. Project states
(draft, review, returned, approved-inactive, active, suspended, cancelled,
closed, benefits) move only by recorded decision and reason; suspend, cancel
and reopen carry task/gate/commitment/contract/resource impact and never
delete history.

Settings are stored and hierarchical over eight levels (system, organization,
portfolio, project-type, project, stage, package, record-type); the most
specific wins within higher locks. Every setting has a default, override,
higher lock, min/max, effective date, change owner, version and change
reason; the effective-setting view shows value, source, inheritance chain and
locks before and after approval and blocks on a precedence conflict. All
setting categories are configurable; a material change previews affected
projects and diffs and takes an explicit new-only or approved-migration
choice, never a silent third and never retroactive. An approved project is
unchanged by a later higher change without an approved migration, and a
stage/package never relaxes a locked higher constraint. Settings are
effective-dated and versioned: an old decision is judged by its pinned
policy while its current validity is checked separately. Defaults are safe,
closed and least-privilege; an admin chooses, activates and enters data with
no code and no dangerous capability is on by default. Fields per
stage/package/record-type carry type, unit, currency, mandatory rule,
condition, allowed values, limits, Arabic/English labels and sensitivity;
requirements are always/optional/conditional with a shown reason and
server+UI consistency checks. Evidence (document, photo, measurement,
minutes, signature, record link, declaration) carries owner, date, version,
verification and expiry; expired or stale evidence is not accepted. One
deficiency list covers fields, evidence, responsibilities, dependencies and
readiness with a direct link and closing owner per gap. Sensitive fields are
tagged and masked in UI, search, export, notification, AI and external
surfaces by permission and classification.

Stored hierarchical settings `plc22.creation` (global/tenant/project/role/user,
preview/save with reason/rollback/export/audit), scoped records with
links/events, notification outbox with DLQ, background trigger tick, real
permission-grid checks per item module with server-derived scope;
request-body scope/permissions are rejected. Migration 12082 (idempotent
core, RLS forced, doors only).
