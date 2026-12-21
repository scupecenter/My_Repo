# PMI/PRINCE2 communications & engagement (topic 11, migration 12112)

Consumer of the one centralized notifications unit and the merged
Connect/Ask surfaces. Engagement quadrants mirror portfolio-insight
(10947); stakeholders arrive by reference from their owning register — no
parallel stakeholder store. Cadence per quadrant, acknowledgement for
manage-closely, fatigue cap, escalation only after SLA as a new root
event, and PLC dedupe (one message per recipient + root event + channel +
template) so a redelivered checkpoint/exception never messages twice.
Exception messages require a decision reference. Planning is dry;
dispatch sends in-app through NotificationCenterService.emit (policy,
quiet hours and personal layers govern), other channels stay with their
existing transports. Settings `notifications.pmi_communications`, off by
default: `GET/PUT /settings/pmi-communications`,
`POST /notifications/pmi-communications/plan|dispatch`.

## Project-initiation Communications/Stakeholder plan (2026-12-14)

`initiation-communications.rules.ts` (same notifications home, consumer
of the one centralized unit, no parallel stakeholder store or second
sender): completeness verdict for the communications plan on the
initiation card — plan owner, stakeholders by reference from their
owning register each with an owner, engagement quadrants from the
existing `engagementQuadrant`, channels each enabled in the stored
`notifications.pmi_communications` settings, manage-closely
acknowledgement required in settings, declared initiation events
(submitted/approved/rejected, gate decision, checkpoint, exception,
decision, engagement review). Mandatory vs optional is settings-driven
(`plan_required`, `min_stakeholders`, owner/ack switches; unknown keys
refuse). Relations are by reference: initiation card, project, PLC
stage/gate; the verdict projects one PMO/Dashboard row (quadrants,
cadence, escalation SLA, quiet hours, fatigue cap) and deterministic
triggers with audit events. Permissions:
`notifications.initiation.view/edit/review/approve`, settings under
`admin.settings`.

AI draft for the plan or a stakeholder-notification record: target
place/ref, values, attributes, relations, owner, dates, dependencies,
evidence, per-field sources (or labelled inference) and a diff;
deterministic idempotency key; review/approve re-check current
permission, AI can never decide, approver differs from proposer, stale
base version refuses, no official plan/commitment/sending before
approval (`assertInitiationCommunicationsDraftApproved`), undo returns
the revert patch with its audit event. `planInitiationDispatch`
refuses an unapproved draft outright, then delegates to the one PMI
planner (dedupe/cadence/fatigue/ack/escalation) — it never sends. AI
drafts are off by default.
