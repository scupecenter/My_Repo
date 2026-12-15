import { createHash } from 'node:crypto';
import type { AiInterface } from '../ask/ai-interface';
import { redactSensitive } from '../ask/ai-interface';
import {
  approveAiDraft, editAiDraft, proposeAiDraft, publishAiWorkflowDraft,
  rejectAiDraft, reviewAiDraft, undoAiDraftEdit,
  type AiCreationDraft, type AiDraftKind, type AiDraftProposal, type AiDraftRole,
} from '../pmo-wbs/initiation-scope-ai-draft-rules';

/**
 * Persisted multi-step AI draft sessions on carrier #3873.
 *
 * A session is one ai48 record (kind `ai-creation-draft-session`, item
 * PLC-031) whose payload carries the draft, the current-project values
 * the diff was computed against, the participants who may open and
 * advance it, and an append-only step log. Each request loads the
 * stored draft and applies exactly one human step (propose / generate /
 * edit / undo / review / approve / reject / publish) under the
 * signed-in user's own grants; nothing is reconstructed from a
 * client-supplied proposal except an explicit edit. Approval is the
 * only official entry, publishing a workflow draft stays a separate
 * step, and the AI itself never approves, sends or activates.
 *
 * Live generation goes through the one existing AiInterface
 * (`loadAiInterface` in ask/ai-interface.ts, feature `writing` ->
 * the AI system's `draft_text`): no parallel model door, provider,
 * key or switch is created here. While the AI system is absent or
 * off, generation refuses plainly and manual drafting still works.
 */
export const AI_DRAFT_SESSION_KIND = 'ai-creation-draft-session';
export const AI_DRAFT_SESSION_ITEM = 'PLC-031';

export type AiDraftSessionAction =
  | 'propose' | 'generate' | 'edit' | 'undo' | 'review' | 'approve' | 'reject' | 'publish';

export interface AiDraftSessionStep {
  action: AiDraftSessionAction;
  actorId: string;
  at: string;
  state: string;
  idempotencyKey: string;
}

export interface AiDraftSession {
  draft: AiCreationDraft;
  current: Record<string, string>;
  /** Users who may open/advance this session besides the owner:
   * the named reviewer and approver, fixed at proposal time. */
  participants: string[];
  steps: AiDraftSessionStep[];
  generatedByAi: boolean;
  aiRunId: string | null;
}

export const hashPayload = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** ai48 record status for a draft state (transition door vocabulary). */
export function sessionRecordStatus(state: string): string {
  switch (state) {
    case 'draft': return 'open';
    case 'in_review': return 'awaiting-approval';
    case 'approved': return 'approved';
    case 'rejected': return 'rejected';
    case 'published': return 'done';
    default: return 'open';
  }
}

function fail(message: string): never {
  throw new Error(`ai draft session: ${message}`);
}

/** Create a session from a manual proposal. The requester is the
 * signed-in user; participants are the named reviewer/approver. */
export function startAiDraftSession(input: {
  proposal: AiDraftProposal;
  current: Record<string, string>;
  requestedBy: string;
  idempotencyKey: string;
  participants?: string[];
  generatedByAi?: boolean;
  aiRunId?: string | null;
  at: string;
}): AiDraftSession {
  if (!input.idempotencyKey.trim()) fail('an idempotency key is required');
  const draft = proposeAiDraft({
    id: hashPayload(input.idempotencyKey).slice(0, 32),
    idempotencyKey: input.idempotencyKey,
    payloadHash: hashPayload(input.proposal),
    proposal: input.proposal,
    current: input.current,
    requestedBy: input.requestedBy,
    at: input.at,
  });
  const participants = [...new Set((input.participants ?? [])
    .map((p) => p.trim()).filter((p) => p && p !== input.requestedBy))];
  return {
    draft,
    current: input.current,
    participants,
    steps: [{
      action: input.generatedByAi ? 'generate' : 'propose',
      actorId: input.requestedBy, at: input.at,
      state: draft.state, idempotencyKey: input.idempotencyKey,
    }],
    generatedByAi: input.generatedByAi === true,
    aiRunId: input.aiRunId ?? null,
  };
}

/** Idempotent replay: the same key with the same proposal returns the
 * stored session; the same key with a different proposal conflicts. */
export function replayAiDraftSession(
  existing: AiDraftSession | null,
  candidate: AiDraftSession,
): { session: AiDraftSession; replayed: boolean } {
  if (!existing) return { session: candidate, replayed: false };
  if (existing.draft.idempotencyKey !== candidate.draft.idempotencyKey) {
    return { session: candidate, replayed: false };
  }
  if (existing.draft.payloadHash !== candidate.draft.payloadHash) {
    fail('idempotency key was already used with a different draft payload');
  }
  return { session: existing, replayed: true };
}

/** Optimistic concurrency: a step must name the record version it
 * read; a moved version is a conflict, never a silent overwrite. */
export function assertSessionVersion(recordVersion: number, expected: number | null): void {
  if (expected !== null && expected !== recordVersion) {
    fail(`session version conflict: read v${expected}, stored v${recordVersion}; reload and retry`);
  }
}

/**
 * Apply one human step to a stored session. The actor is the
 * signed-in user and grants are their real grants. The requester
 * never reviews, approves, rejects or publishes their own draft;
 * a repeated step with the same idempotency key replays without
 * applying twice. Edit is the only step that takes a new proposal.
 */
export function advanceAiDraftSession(
  session: AiDraftSession,
  input: {
    action: AiDraftSessionAction;
    actorId: string;
    grants: string[];
    isAdmin?: boolean;
    idempotencyKey: string;
    proposal?: AiDraftProposal;
    current?: Record<string, string>;
    reason?: string;
    at: string;
  },
): { session: AiDraftSession; replayed: boolean } {
  if (!input.idempotencyKey.trim()) fail('an idempotency key is required for every step');
  if (session.steps.some((s) => s.idempotencyKey === input.idempotencyKey
    && s.action === input.action)) {
    return { session, replayed: true };
  }
  const { draft } = session;
  const current = input.current ?? session.current;
  const actor = input.actorId;
  const ownRole: AiDraftRole = actor === draft.requestedBy ? 'requester' : 'reviewer';
  let next: AiCreationDraft;
  switch (input.action) {
    case 'edit': {
      if (!input.proposal) fail('editing a draft session needs the edited proposal');
      next = editAiDraft(draft, actor, ownRole, input.proposal, current, input.at);
      break;
    }
    case 'undo':
      next = undoAiDraftEdit(draft, actor, ownRole, current, input.at);
      break;
    case 'review':
    case 'approve':
    case 'reject':
    case 'publish': {
      if (actor === draft.requestedBy) {
        fail('the requester never reviews, approves, rejects or publishes their own AI draft');
      }
      if (session.participants.length && !session.participants.includes(actor)
        && !input.isAdmin) {
        fail('only the named reviewer or approver may advance this draft session');
      }
      if (input.action === 'review') {
        next = reviewAiDraft(draft, actor, 'reviewer', input.at);
      } else if (input.action === 'approve') {
        const reviewed = draft.state === 'draft'
          ? reviewAiDraft(draft, actor, 'reviewer', input.at) : draft;
        next = approveAiDraft(reviewed, actor, 'approver', input.grants, input.at);
      } else if (input.action === 'reject') {
        next = rejectAiDraft(draft, actor, 'approver', input.reason ?? '', input.at);
      } else {
        next = publishAiWorkflowDraft(draft, actor, 'publisher', input.grants, input.at);
      }
      break;
    }
    default:
      fail(`action ${input.action} does not advance an existing session`);
  }
  return {
    replayed: false,
    session: {
      ...session,
      draft: next,
      current,
      steps: [...session.steps, {
        action: input.action, actorId: actor, at: input.at,
        state: next.state, idempotencyKey: input.idempotencyKey,
      }],
    },
  };
}

/* ------------------------------------------------------------------ */
/* Live generation through the one AiInterface                         */
/* ------------------------------------------------------------------ */

export interface AiDraftGenerationInput {
  kind: AiDraftKind;
  requestText: string;
  projectCode: string;
  phaseCode: string;
  wbsPackageCode: string;
  ownerId: string;
  current: Record<string, string>;
  sources: string[];
}

const KINDS: AiDraftKind[] = ['task', 'milestone', 'workflow', 'wbs', 'sequence'];

/** The strict prompt: one JSON proposal, cited sources only, draft
 * only. Sensitive values are redacted before anything reaches a model. */
export function aiDraftGenerationPrompt(input: AiDraftGenerationInput): string {
  return redactSensitive([
    'You draft one project item for human review. You never approve, send, publish or activate anything.',
    `Kind: ${input.kind}. Placement: project ${input.projectCode}, phase ${input.phaseCode}, WBS package ${input.wbsPackageCode}. Owner: ${input.ownerId}.`,
    `User request: ${input.requestText}`,
    `Current project values: ${JSON.stringify(input.current)}`,
    `Sources you may cite (cite only these, verbatim): ${input.sources.join(' | ')}`,
    'Answer with ONLY one JSON object, no prose, with keys:',
    '{"title":string,"startDate":"YYYY-MM-DD","finishDate":"YYYY-MM-DD",',
    '"values":{string:string},"attributes":{string:string},',
    '"relations":[{"type":string,"id":string}],"assignees":[string],',
    '"dependencies":[string],"evidence":[string],"sources":[string]}',
    input.kind === 'wbs' ? 'A WBS draft must include a {"type":"parent","id":<parent package code>} relation.' : '',
    input.kind === 'milestone' ? 'A milestone is a point in time: startDate equals finishDate.' : '',
    input.kind === 'sequence' ? 'A sequence draft names the nodes it links in dependencies.' : '',
  ].filter(Boolean).join('\n'));
}

function strRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
    .map(([k, v]) => [k, String(v)]));
}
function strList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim())
    : [];
}

/** Parse and validate one model answer into a draft proposal. Sources
 * the user did not supply are dropped; a sourceless proposal is
 * refused by the draft rules, never guessed into existence. */
export function parseAiDraftGeneration(
  text: string,
  input: AiDraftGenerationInput,
): AiDraftProposal {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) fail('the AI answer carried no JSON proposal');
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    fail('the AI answer was not valid JSON');
  }
  const cited = strList(parsed.sources).filter((s) => input.sources.includes(s));
  const relations = Array.isArray(parsed.relations)
    ? parsed.relations.flatMap((r) => {
      if (!r || typeof r !== 'object') return [];
      const o = r as Record<string, unknown>;
      return typeof o.type === 'string' && typeof o.id === 'string'
        ? [{ type: o.type, id: o.id }] : [];
    })
    : [];
  return {
    kind: input.kind,
    requestText: input.requestText,
    title: typeof parsed.title === 'string' ? parsed.title : '',
    placement: {
      projectCode: input.projectCode,
      phaseCode: input.phaseCode,
      wbsPackageCode: input.wbsPackageCode,
    },
    values: strRecord(parsed.values),
    attributes: strRecord(parsed.attributes),
    relations,
    ownerId: input.ownerId,
    assignees: strList(parsed.assignees),
    startDate: typeof parsed.startDate === 'string' ? parsed.startDate : '',
    finishDate: typeof parsed.finishDate === 'string' ? parsed.finishDate : '',
    dependencies: strList(parsed.dependencies),
    evidence: strList(parsed.evidence),
    sources: cited,
  };
}

/**
 * Generate one draft proposal through the existing AiInterface.
 * `ai` is null while the AI system is absent or off: generation then
 * refuses plainly (manual drafting remains available). The result is
 * a proposal only — it enters a session as a draft for human
 * review/approve and commits, sends and activates nothing.
 */
export async function generateAiDraftProposal(
  ai: AiInterface | null,
  input: AiDraftGenerationInput,
): Promise<{ proposal: AiDraftProposal; aiRunId: string }> {
  if (!KINDS.includes(input.kind)) fail(`unknown AI draft kind ${String(input.kind)}`);
  if (!input.requestText.trim()) fail('the user request is required');
  if (!input.sources.length) fail('generation needs at least one source to cite');
  if (!ai) {
    fail('live AI generation is unavailable: the AI system is absent or off; draft manually instead');
  }
  const run = await ai.runFeature('writing', aiDraftGenerationPrompt(input));
  return { proposal: parseAiDraftGeneration(run.text, input), aiRunId: run.id };
}
