/**
 * Project initiation scope/requirements and AI-assisted creation drafts
 * — carrier #3873 (feat/pmo-06-wbs-scheduling).
 *
 * What already exists in this carrier and is NOT rebuilt here: the WBS
 * tree/packages with scope in/out (PLC-029/030), task context/fields
 * (PLC-031/032), Sequence links and publish checks (PLC-034/035),
 * baseline/forecast/actual with critical path and float (PLC-036),
 * governing-date impact (PLC-037) and the workflow draft/approve/
 * publish lifecycle (PLC-038..040) in plc-wbs-sequence-rules.ts, plus
 * the persisted wbs21 surface (records, links, events, audit,
 * idempotency keys, hierarchical settings) in pmo-wbs21.
 *
 * This slice adds the initiation layer on top of those engines:
 *  1. The initiation scope statement: statement, scope in, explicit
 *     exclusions, requirements traced to a WBS package with source
 *     and acceptance, assumptions and constraints, versioned, and
 *     approved only by someone other than its author.
 *  2. AI-assisted creation drafts for Task / Milestone / Workflow /
 *     WBS / Sequence: the user asks for a specific item, the AI proposal
 *     carries its chosen placement (project/phase/package), values,
 *     attributes, relations, owner, dates, dependencies, evidence
 *     and sources, with a field-level diff against the current
 *     project. A draft is reviewed and edited, then approved or
 *     rejected under a role/permission matrix. Only an approved
 *     draft becomes an official project entry; before approval there
 *     is no commitment, no sending and no activation. Every step is
 *     audited, creation is idempotent, and edits can be undone while
 *     the draft is still unapproved. A workflow draft keeps
 *     definition, approval and publishing as three separate steps on
 *     the existing workflow engine — no parallel engine.
 *
 * Pure module: it decides and builds records, it writes nothing.
 * Persistence, audit events and the notification outbox stay with
 * the existing wbs21/ai48 doors. No completion claim.
 */

function fail(message: string): never {
  throw new Error(`initiation scope/ai draft: ${message}`);
}
function req(value: string | null | undefined, label: string): string {
  if (!value || !value.trim()) fail(`${label} is required`);
  return value.trim();
}
function reqList(values: string[], label: string): string[] {
  const clean = values.map((v) => v.trim()).filter(Boolean);
  if (!clean.length) fail(`${label} needs at least one entry`);
  return clean;
}

/* ------------------------------------------------------------------ */
/* 1. Initiation scope statement + requirements traceability           */
/* ------------------------------------------------------------------ */

export interface InitiationRequirement {
  id: string;
  text: string;
  /** Where the requirement came from (charter, stakeholder, contract…). */
  source: string;
  /** How acceptance is proven for this requirement. */
  acceptance: string;
  /** The one WBS package that delivers it (same project). */
  wbsPackageCode: string;
  phaseCode: string;
}

export interface InitiationScopeStatement {
  projectCode: string;
  version: number;
  statement: string;
  scopeIn: string[];
  /** Explicit exclusions: named out-of-scope items, never implied. */
  exclusions: string[];
  requirements: InitiationRequirement[];
  assumptions: string[];
  constraints: string[];
  authorId: string;
  status: 'draft' | 'approved';
  approverId?: string;
}

export function assertInitiationScopeStatement(
  input: InitiationScopeStatement,
): InitiationScopeStatement {
  req(input.projectCode, 'project code');
  req(input.statement, 'scope statement');
  req(input.authorId, 'scope author');
  if (!Number.isInteger(input.version) || input.version < 1) {
    fail('scope statement version is a positive version number');
  }
  const scopeIn = reqList(input.scopeIn, 'scope in');
  const exclusions = reqList(input.exclusions, 'exclusions');
  const overlap = scopeIn.filter((x) =>
    exclusions.some((y) => y.toLowerCase() === x.toLowerCase()),
  );
  if (overlap.length) {
    fail(`scope in and exclusions overlap: ${overlap.join(', ')}`);
  }
  if (!input.requirements.length) {
    fail('the initiation scope carries at least one traced requirement');
  }
  const seen = new Set<string>();
  for (const r of input.requirements) {
    req(r.id, 'requirement id');
    if (seen.has(r.id)) fail(`duplicate requirement id ${r.id}`);
    seen.add(r.id);
    req(r.text, `requirement ${r.id} text`);
    req(r.source, `requirement ${r.id} source`);
    req(r.acceptance, `requirement ${r.id} acceptance`);
    req(r.wbsPackageCode, `requirement ${r.id} WBS package`);
    req(r.phaseCode, `requirement ${r.id} phase`);
  }
  reqList(input.assumptions, 'assumptions');
  reqList(input.constraints, 'constraints');
  if (input.status === 'approved') {
    const approver = req(input.approverId, 'scope approver');
    if (approver === input.authorId) {
      fail('the scope author never approves their own scope statement');
    }
  }
  return input;
}

/** Approving a scope statement freezes that version; a later change
 * is a new version (change control lives in #3915), never an edit. */
export function approveInitiationScope(
  input: InitiationScopeStatement,
  approverId: string,
): InitiationScopeStatement {
  assertInitiationScopeStatement({ ...input, status: 'draft' });
  if (input.status === 'approved') {
    fail(`scope statement v${input.version} is already approved and frozen`);
  }
  const approved: InitiationScopeStatement = {
    ...input, status: 'approved', approverId: req(approverId, 'scope approver'),
  };
  return assertInitiationScopeStatement(approved);
}

/* ------------------------------------------------------------------ */
/* 2. AI-assisted creation drafts                                      */
/* ------------------------------------------------------------------ */

export type AiDraftKind = 'task' | 'milestone' | 'workflow' | 'wbs' | 'sequence';
export type AiDraftState =
  | 'draft' | 'in_review' | 'approved' | 'rejected' | 'published';
export type AiDraftRole = 'requester' | 'reviewer' | 'approver' | 'publisher' | 'viewer';
export type AiDraftAction =
  | 'propose' | 'edit' | 'undo' | 'review' | 'approve' | 'reject' | 'publish';

/** Role/permission matrix: who may do what to an AI creation draft.
 * Approval and publishing are separate powers, and neither belongs
 * to the requester. */
export const AI_DRAFT_PERMISSION_MATRIX: Record<AiDraftRole, AiDraftAction[]> = {
  requester: ['propose', 'edit', 'undo'],
  reviewer: ['review', 'edit', 'undo'],
  approver: ['review', 'approve', 'reject'],
  publisher: ['publish'],
  viewer: [],
};

export function aiDraftRoleMay(role: AiDraftRole, action: AiDraftAction): boolean {
  return AI_DRAFT_PERMISSION_MATRIX[role].includes(action);
}

export interface AiDraftPlacement {
  projectCode: string;
  phaseCode: string;
  /** WBS package the item belongs to; a sequence draft links nodes
   * inside the same project instead of inventing a second tree. */
  wbsPackageCode: string;
}

export interface AiDraftProposal {
  kind: AiDraftKind;
  /** What the user asked for, verbatim. */
  requestText: string;
  title: string;
  placement: AiDraftPlacement;
  /** Chosen field values for the item. */
  values?: Record<string, string>;
  /** Chosen attributes for the item. */
  attributes: Record<string, string>;
  relations: Array<{ type: string; id: string }>;
  ownerId: string;
  assignees?: string[];
  startDate: string;
  finishDate: string;
  dependencies: string[];
  evidence: string[];
  /** Cited sources the proposal was derived from. */
  sources: string[];
}

export interface AiDraftFieldDiff {
  field: string;
  before: string | null;
  after: string;
}

export interface AiDraftAuditEvent {
  at: string;
  actorId: string;
  role: AiDraftRole;
  action: AiDraftAction | 'proposed';
  detail: string;
}

export interface AiCreationDraft {
  id: string;
  idempotencyKey: string;
  /** Hash of the proposal payload; same key + same hash replays,
   * same key + different hash conflicts. */
  payloadHash: string;
  proposal: AiDraftProposal;
  diff: AiDraftFieldDiff[];
  state: AiDraftState;
  requestedBy: string;
  /** Prior proposals, newest last, for undo before approval. */
  history: AiDraftProposal[];
  audit: AiDraftAuditEvent[];
  decidedBy?: string;
  decisionReason?: string;
  /** True only after approval: the item officially enters the project. */
  official: boolean;
  /** Always false before approval; the AI never commits, sends or
   * activates anything on its own. */
  committed: boolean;
  sent: boolean;
  activated: boolean;
}

function assertProposal(p: AiDraftProposal): void {
  if (!['task', 'milestone', 'workflow', 'wbs', 'sequence'].includes(p.kind)) {
    fail(`unknown AI draft kind ${String(p.kind)}`);
  }
  req(p.requestText, 'the user request');
  req(p.title, 'draft title');
  req(p.placement.projectCode, 'placement project');
  req(p.placement.phaseCode, 'placement phase');
  req(p.placement.wbsPackageCode, 'placement WBS package');
  req(p.ownerId, 'draft owner');
  req(p.startDate, 'draft start date');
  req(p.finishDate, 'draft finish date');
  if (p.finishDate < p.startDate) fail('draft finish is before its start');
  reqList(p.evidence, 'draft evidence');
  reqList(p.sources, 'draft sources');
  if (p.kind === 'sequence' && !p.dependencies.length) {
    fail('a sequence draft names the nodes it links as dependencies');
  }
  for (const r of p.relations) { req(r.type, 'draft relation type'); req(r.id, 'draft relation id'); }
  if (p.kind === 'wbs' && !p.relations.some((r) => r.type === 'parent')) {
    fail('a WBS draft names its parent package as a parent relation');
  }
  if (p.kind === 'milestone' && p.startDate !== p.finishDate) {
    fail('a milestone is a point in time: start and finish are the same date');
  }
}

/** Field-level diff of the proposal against the current project
 * values, so the reviewer sees exactly what approval would change. */
export function aiDraftDiff(
  proposal: AiDraftProposal,
  current: Record<string, string>,
): AiDraftFieldDiff[] {
  const after: Record<string, string> = {
    title: proposal.title,
    project: proposal.placement.projectCode,
    phase: proposal.placement.phaseCode,
    wbs_package: proposal.placement.wbsPackageCode,
    owner: proposal.ownerId,
    start: proposal.startDate,
    finish: proposal.finishDate,
    dependencies: proposal.dependencies.join(','),
    relations: proposal.relations.map((r) => `${r.type}:${r.id}`).join(','),
    assignees: (proposal.assignees ?? []).join(','),
    ...(proposal.values ?? {}),
    ...proposal.attributes,
  };
  return Object.entries(after)
    .filter(([field, value]) => (current[field] ?? null) !== value)
    .map(([field, value]) => ({ field, before: current[field] ?? null, after: value }));
}

export function proposeAiDraft(input: {
  id: string;
  idempotencyKey: string;
  payloadHash: string;
  proposal: AiDraftProposal;
  current: Record<string, string>;
  requestedBy: string;
  at: string;
}): AiCreationDraft {
  req(input.id, 'draft id');
  req(input.idempotencyKey, 'idempotency key');
  req(input.payloadHash, 'payload hash');
  req(input.requestedBy, 'draft requester');
  assertProposal(input.proposal);
  return {
    id: input.id,
    idempotencyKey: input.idempotencyKey,
    payloadHash: input.payloadHash,
    proposal: input.proposal,
    diff: aiDraftDiff(input.proposal, input.current),
    state: 'draft',
    requestedBy: input.requestedBy,
    history: [],
    audit: [{
      at: input.at, actorId: input.requestedBy, role: 'requester',
      action: 'proposed',
      detail: `AI ${input.proposal.kind} draft proposed from cited sources; nothing committed, sent or activated`,
    }],
    official: false, committed: false, sent: false, activated: false,
  };
}

/** Idempotent creation: replaying the same key with the same payload
 * returns the existing draft; the same key with a different payload
 * is a conflict, never a silent second draft. */
export function dedupeAiDraft(
  existing: AiCreationDraft | null,
  candidate: AiCreationDraft,
): { draft: AiCreationDraft; replayed: boolean } {
  if (!existing) return { draft: candidate, replayed: false };
  if (existing.idempotencyKey !== candidate.idempotencyKey) {
    return { draft: candidate, replayed: false };
  }
  if (existing.payloadHash !== candidate.payloadHash) {
    fail('idempotency key was already used with a different draft payload');
  }
  return { draft: existing, replayed: true };
}

function guard(
  draft: AiCreationDraft,
  actorId: string,
  role: AiDraftRole,
  action: AiDraftAction,
): void {
  req(actorId, 'actor');
  if (!aiDraftRoleMay(role, action)) {
    fail(`role ${role} may not ${action} an AI creation draft`);
  }
  if ((action === 'approve' || action === 'reject') && actorId === draft.requestedBy) {
    fail('the requester never approves or rejects their own AI draft');
  }
}

function withEvent(
  draft: AiCreationDraft,
  actorId: string,
  role: AiDraftRole,
  action: AiDraftAction,
  at: string,
  detail: string,
  patch: Partial<AiCreationDraft>,
): AiCreationDraft {
  return {
    ...draft, ...patch,
    audit: [...draft.audit, { at, actorId, role, action, detail }],
  };
}

export function editAiDraft(
  draft: AiCreationDraft,
  actorId: string,
  role: AiDraftRole,
  next: AiDraftProposal,
  current: Record<string, string>,
  at: string,
): AiCreationDraft {
  guard(draft, actorId, role, 'edit');
  if (draft.state !== 'draft' && draft.state !== 'in_review') {
    fail(`a ${draft.state} AI draft is no longer editable`);
  }
  assertProposal(next);
  if (next.kind !== draft.proposal.kind) {
    fail('editing a draft never changes its kind; propose a new draft instead');
  }
  return withEvent(draft, actorId, role, 'edit', at, 'draft edited before approval', {
    proposal: next,
    diff: aiDraftDiff(next, current),
    history: [...draft.history, draft.proposal],
  });
}

/** Undo the last pre-approval edit. After approval there is no undo:
 * changing an official entry is a change request (#3915). */
export function undoAiDraftEdit(
  draft: AiCreationDraft,
  actorId: string,
  role: AiDraftRole,
  current: Record<string, string>,
  at: string,
): AiCreationDraft {
  guard(draft, actorId, role, 'undo');
  if (draft.state !== 'draft' && draft.state !== 'in_review') {
    fail(`undo is available only before approval; this draft is ${draft.state}`);
  }
  const previous = draft.history[draft.history.length - 1];
  if (!previous) fail('nothing to undo on this draft');
  return withEvent(draft, actorId, role, 'undo', at, 'last draft edit undone', {
    proposal: previous,
    diff: aiDraftDiff(previous, current),
    history: draft.history.slice(0, -1),
  });
}

export function reviewAiDraft(
  draft: AiCreationDraft,
  actorId: string,
  role: AiDraftRole,
  at: string,
): AiCreationDraft {
  guard(draft, actorId, role, 'review');
  if (draft.state !== 'draft') fail(`only a draft enters review; this one is ${draft.state}`);
  return withEvent(draft, actorId, role, 'review', at,
    'draft opened for review with diff, preview and sources', { state: 'in_review' });
}

/** Approval is the single gate into the project: only now does the
 * item become official. Approval itself still sends and activates
 * nothing; a workflow draft additionally needs its separate publish
 * step on the existing workflow engine. */
export function approveAiDraft(
  draft: AiCreationDraft,
  actorId: string,
  role: AiDraftRole,
  grants: string[],
  at: string,
): AiCreationDraft {
  guard(draft, actorId, role, 'approve');
  if (draft.state !== 'in_review') {
    fail(`only an in-review draft can be approved; this one is ${draft.state}`);
  }
  const needed = draft.proposal.kind === 'workflow' ? 'workflow_versions.approve'
    : draft.proposal.kind === 'wbs' ? 'deliverables.approve' : 'approvals.approve';
  if (!grants.includes(needed) && !grants.includes('change_control.approve')) {
    fail(`approving an AI ${draft.proposal.kind} draft needs ${needed}`);
  }
  return withEvent(draft, actorId, role, 'approve', at,
    'approved by an authorized approver; the item now officially enters the project', {
      state: 'approved', official: true, decidedBy: actorId,
      committed: false, sent: false, activated: false,
    });
}

export function rejectAiDraft(
  draft: AiCreationDraft,
  actorId: string,
  role: AiDraftRole,
  reason: string,
  at: string,
): AiCreationDraft {
  guard(draft, actorId, role, 'reject');
  if (draft.state !== 'in_review' && draft.state !== 'draft') {
    fail(`a ${draft.state} AI draft cannot be rejected`);
  }
  return withEvent(draft, actorId, role, 'reject', at, 'draft rejected; nothing entered the project', {
    state: 'rejected', official: false, decidedBy: actorId,
    decisionReason: req(reason, 'rejection reason'),
  });
}

/** Workflow drafts only: definition (propose/edit), approval and
 * publishing stay three separate steps with separate powers, on the
 * existing workflow engine (PLC-038). Publishing is the first moment
 * anything may activate, and only for an approved workflow draft. */
export function publishAiWorkflowDraft(
  draft: AiCreationDraft,
  actorId: string,
  role: AiDraftRole,
  grants: string[],
  at: string,
): AiCreationDraft {
  guard(draft, actorId, role, 'publish');
  if (draft.proposal.kind !== 'workflow') {
    fail('only a workflow draft has a separate publish step');
  }
  if (draft.state !== 'approved') {
    fail(`a workflow draft publishes only after approval; this one is ${draft.state}`);
  }
  if (!grants.includes('workflow_versions.edit')) {
    fail('publishing a workflow draft needs workflow_versions.edit');
  }
  return withEvent(draft, actorId, role, 'publish', at,
    'approved workflow definition published on the existing workflow engine', {
      state: 'published', activated: true,
    });
}
