/**
 * Project Life Cycle (PLC) transition event contract — PLC-079/080/082/083/086/101.
 *
 * One confirmed event, emitted only AFTER the transition itself is saved, in the
 * SAME database transaction as that save, through the one existing intake door
 * `automation_emit_event(source, event, subject, dedupe)` (merged #3471,
 * migration 4297). No new queue, no new dedupe store, no external write in the
 * first release: the transactional outbox row exists if and only if the
 * transition commit exists.
 *
 * Guarantees this contract relies on (proven in automation-flows.test.ts and
 * re-proven for this subject shape in plc-event-contract.test.ts):
 * - occurrence_key is canonical and deterministic, so a redelivery of the same
 *   saved transition is a duplicate: no second decision, no second
 *   notification, no second audit row.
 * - a failing consumer flow never reverts the transition and never loses the
 *   decision: its fire claim is released, the outbox row stays pending with
 *   backoff, and a later drain delivers exactly once.
 * - simulation is a pure function over the candidate flows: it writes nothing.
 * - compensation is a NEW authorised decision that references the original;
 *   the original decision record is never deleted or rewritten.
 *
 * Scope guard: this first slice carries LOW-RISK stage transitions only. A
 * gate approval, a project activation, a commitment, or a safety decision is
 * refused here and stays on its own governed path.
 */

export const PLC_EVENT_SOURCE = 'pmo';
export const PLC_EVENT_NAME = 'plc_stage_transitioned';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAGE_CODE = /^[a-z][a-z0-9_]{1,60}$/;

/** Transition kinds that must never ride this low-risk event. */
export const PLC_REFUSED_KINDS = ['gate_approval', 'activation', 'commitment', 'safety'] as const;

export interface PlcTransitionInput {
  /** The saved project the transition belongs to. */
  projectId: string;
  /** The frozen life-cycle version the project copy was approved under. */
  lifecycleVersion: number;
  /** The one decision record saved with the transition. */
  decisionId: string;
  fromStage: string;
  toStage: string;
  actorId: string;
  reason: string;
  /** ISO instant the transition was saved. */
  occurredAt: string;
  /** Explicit in-app recipients; the subject carries them, never a broadcast. */
  recipientIds: string[];
  correlationId?: string;
  causationId?: string;
  /** Only 'low_risk_stage_transition' is accepted in this slice. */
  kind?: string;
}

export interface PlcTransitionEvent {
  source: typeof PLC_EVENT_SOURCE;
  event: typeof PLC_EVENT_NAME;
  /** Deterministic idempotency key: same saved transition, same key, always. */
  occurrenceKey: string;
  subject: Record<string, unknown>;
}

function fail(message: string): never {
  throw new Error(`plc event contract: ${message}`);
}

/**
 * Build the one confirmed PLC transition event. Pure: building the event
 * writes nothing; the caller emits it inside the transition's transaction.
 */
export function buildPlcTransitionEvent(input: PlcTransitionInput): PlcTransitionEvent {
  const kind = input.kind ?? 'low_risk_stage_transition';
  if (kind !== 'low_risk_stage_transition') {
    fail(`kind ${kind} is refused on the low-risk PLC event (gate approval, activation, commitment and safety keep their own governed paths)`);
  }
  if (!UUID.test(input.projectId)) fail('projectId is a project id');
  if (!UUID.test(input.decisionId)) fail('decisionId is a decision id');
  if (!UUID.test(input.actorId)) fail('actorId is a user id');
  if (!Number.isInteger(input.lifecycleVersion) || input.lifecycleVersion < 1) {
    fail('lifecycleVersion is a positive version number');
  }
  if (!STAGE_CODE.test(input.fromStage) || !STAGE_CODE.test(input.toStage)) {
    fail('fromStage and toStage are stage codes');
  }
  if (input.fromStage === input.toStage) fail('a transition moves between two different stages');
  if (!input.reason || input.reason.trim().length < 1 || input.reason.trim().length > 500) {
    fail('reason is 1 to 500 chars');
  }
  if (Number.isNaN(Date.parse(input.occurredAt))) fail('occurredAt is an ISO instant');
  const recipients = [...new Set(input.recipientIds)];
  if (recipients.length < 1 || recipients.some((id) => !UUID.test(id))) {
    fail('recipientIds names at least one explicit recipient');
  }
  const occurrenceKey =
    `plc:${input.projectId}:v${input.lifecycleVersion}:${input.decisionId}:stage_transitioned`;
  return {
    source: PLC_EVENT_SOURCE,
    event: PLC_EVENT_NAME,
    occurrenceKey,
    subject: {
      project_id: input.projectId,
      lifecycle_version: input.lifecycleVersion,
      decision_id: input.decisionId,
      from_stage: input.fromStage,
      to_stage: input.toStage,
      actor_id: input.actorId,
      reason: input.reason.trim(),
      occurred_at: input.occurredAt,
      recipient_ids: recipients,
      correlation_id: input.correlationId ?? occurrenceKey,
      causation_id: input.causationId ?? null,
      occurrence_key: occurrenceKey,
      label: `Project stage ${input.fromStage} to ${input.toStage}`,
      link: '/pmo',
    },
  };
}

export interface PlcFlowCandidate {
  code: string;
  enabled: boolean;
  trigger: { kind: string; source?: string; event?: string };
  actions: { type: string }[];
}

export interface PlcSimulation {
  dryRun: true;
  occurrenceKey: string;
  matchedFlows: { code: string; actionTypes: string[] }[];
  /** One notification per explicit recipient, however many flows match. */
  notificationRecipients: string[];
}

/**
 * Dry-run simulation (PLC-101): what WOULD fire for this event, computed
 * without writing anything — no outbox row, no fire claim, no notification,
 * no audit row. External actions are reported, never performed.
 */
export function simulatePlcTransitionEvent(
  event: PlcTransitionEvent,
  flows: PlcFlowCandidate[],
): PlcSimulation {
  const matched = flows.filter(
    (f) =>
      f.enabled &&
      f.trigger.kind === 'engine_event' &&
      f.trigger.source === event.source &&
      f.trigger.event === event.event,
  );
  const recipients = event.subject.recipient_ids as string[];
  const anyNotify = matched.some((f) => f.actions.some((a) => a.type === 'notify'));
  return {
    dryRun: true,
    occurrenceKey: event.occurrenceKey,
    matchedFlows: matched.map((f) => ({ code: f.code, actionTypes: f.actions.map((a) => a.type) })),
    notificationRecipients: anyNotify ? [...recipients] : [],
  };
}

export interface PlcCompensationInput {
  /** The original decision being compensated; it is kept, never deleted. */
  originalDecisionId: string;
  /** The new authorised decision that compensates it. */
  compensationDecisionId: string;
  authorisedBy: string;
  reason: string;
}

/**
 * Compensation (PLC-083) is a new authorised decision referencing the
 * original. There is deliberately no delete or rewrite path in this contract.
 */
export function buildPlcCompensation(input: PlcCompensationInput): Record<string, unknown> {
  if (!UUID.test(input.originalDecisionId)) fail('originalDecisionId is a decision id');
  if (!UUID.test(input.compensationDecisionId)) fail('compensationDecisionId is a decision id');
  if (input.originalDecisionId === input.compensationDecisionId) {
    fail('compensation is a new decision, not the original rewritten');
  }
  if (!UUID.test(input.authorisedBy)) fail('authorisedBy is a user id');
  if (!input.reason || input.reason.trim().length < 1) fail('compensation needs a reason');
  return {
    type: 'plc_compensation',
    original_decision_id: input.originalDecisionId,
    compensation_decision_id: input.compensationDecisionId,
    authorised_by: input.authorisedBy,
    reason: input.reason.trim(),
    deletes_original: false,
  };
}
