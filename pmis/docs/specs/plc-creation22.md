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

## Project initiation and Steering Committee (INIT-01/07/08, migration 12083)

One creation card on the existing PLC creation screen carries identity,
Business Mandate, Business Case, Charter, actual-User assignments, Steering
Committee formation, tolerances, evidence and trace links to requirement,
acceptance, gate, closure and benefit. Business appoints one Executive; the
primary Sponsor is that Executive functionally, owns the Business Case, signs
the Charter, delegates the Project Manager and answers for benefits, gates and
escalation. Multiple Sponsors are allowed with exactly one primary, a deputy
and delegation. Roles are addable in settings; scope and actions are separate
and cannot exceed the role definition. The Board/Steering Committee is a
formed project body with Executive, Senior User and Senior Supplier interests,
chair, deputies, quorum, conflict recusal, veto, cadence, minutes, decisions,
links and follow-ups. PMO Controlling is the default and sits above the PM in
governance without daily command or bypassing Sponsor, Board or independent
acceptance; Directive is effective only after explicit Admin activation.
Project Tolerances bound the Board, Stage Tolerances bound the PM and Work
Package tolerances bound the team; Assurance is independent. No PMI/PRINCE2
compliance is claimed and no second methodology or engine is introduced.

Submission freezes the package and fingerprint. Approval is by the primary
Sponsor or the chair with a server-computed quorum, creates exactly one draft
project and project membership, forms the committee and leaves the package
approved-inactive; activation is a separate act. AI/Ask is visible on the
initiation card, committee and PMO dashboard for analysis and Drafts under the
caller's own permissions, membership and scope, with source, confidence,
Diff, Review/Approve of draft application, partial application and undo. AI
never approves, sends, activates or changes evidence. Migration 12083 adds
`plc22_initiation_packages`, assignments, committees, members, decisions and
AI drafts with forced RLS and definer doors only; notifications ride the
existing `plc22_outbox`, and the existing tick escalates overdue reviews.
