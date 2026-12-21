import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../../access/access.service';
import type { AuthContext } from '../../auth/auth.types';
import { ProblemException } from '../../common/problem';
import { parse } from '../../common/zod';
import { DbService } from '../../db/db.service';
import { Plc22Store, rejectForgedScope } from './persisted';
import { Design48SurfaceService } from '../../ai-design48/surface.service';
import { PLC22_OPS, runPlc22 } from './creation22.dispatch';
import { INITIATION_ACTIONS, INITIATION_DEFAULTS, INITIATION_SCOPES, PMO_MODES,
  applyAiDraftChanges, initiationSettings, roleCatalogue, validateAiDraft,
  validateInitiationPackage, validateInitiationPolicy, type Json } from './initiation';
import { INITIATION_ENTRY_POINTS, INITIATION_FORM_ROUTE, INITIATION_ITEMS, INITIATION_LOCKED,
  INITIATION_OPS, INITIATION_REQUIREMENTS, INITIATION_ROLE_MATRIX,
  INITIATION_SETTINGS_DEFAULTS } from './project-initiation';

const PLC22_ITEMS = ["PLC-041", "PLC-042", "PLC-043", "PLC-044", "PLC-045", "PLC-046", "PLC-047", "PLC-048", "PLC-049", "PLC-050", "PLC-051", "PLC-052", "PLC-053", "PLC-054", "PLC-055", "PLC-056", "PLC-057", "PLC-058", "PLC-059", "PLC-060", "PLC-061", "PLC-062"] as const;
const PLC22_SETTINGS_KEY = 'plc22.creation';
const PLC22_DEFAULTS: Record<string, unknown> = { ...INITIATION_SETTINGS_DEFAULTS, autoApproveDefault: false, intakeGateMandatory: true, draftExcludedFromExecution: true, settingsLevels: ['system','organization','portfolio','project-type','project','stage','package','record-type'], lockedHigherCannotRelax: true, dangerousCapabilitiesDefaultOn: false, evidenceMaxAgeDays: 365, sensitiveMaskByDefault: true, initiation: INITIATION_DEFAULTS };
const PLC22_OUT_OF_SCOPE = ['acceptance of a request is never project approval or activation','the creator never approves their own submission and there is no default auto-approval','an approved but inactive project stays outside execution','history is never deleted on suspend, cancel or reopen','a locked higher setting is never relaxed from a lower level','no silent third choice and no retroactive effect on a material setting change','expired or stale evidence is never accepted','sensitive fields stay masked without classification permission on every surface','AI/Ask proposes an initiation draft only and never submits, approves or activates','Steering Committee decisions are taken on the existing gate/quorum engine, never a parallel calculator','Brief, Charter and PID are generated views over the frozen version, never edited in place','AI/Ask initiation help is analysis and Draft only: it never approves, sends, activates or changes evidence','PMO Directive needs explicit Admin activation and never bypasses Sponsor, Steering Committee or independent acceptance','silence or a missed deadline is never approval','committee minutes are a record, never a decision','steering votes are cast live by each voter or their limited deputy; nobody records votes for others','AI/Ask never votes, decides or records a steering decision'] as const;

const uuid = z.string().uuid();
const link = z.object({ kind: z.enum(['evidence', 'business_case', 'charter']),
  ref: uuid, ownerId: uuid.optional() }).strict();
const decisionLinks = z.array(link).min(3).max(100)
  .refine((links) => ['evidence', 'business_case', 'charter']
    .every((kind) => links.some((l) => l.kind === kind)),
    { message: 'decision links need evidence, business_case and charter records' });
const followUp = z.object({ title: z.string().trim().min(1).max(300), ownerId: uuid,
  dueAt: z.string().datetime(), link: z.string().max(300).optional() }).strict();
const decisionFollowUps = z.array(followUp).min(1).max(100);
const initiationSave = z.object({ id: uuid.optional(),
  payload: z.record(z.string(), z.unknown()), idempotencyKey: z.string().max(128).optional() }).strict();
const initiationDecide = z.object({ decision: z.enum(['approved','returned','rejected']),
  reason: z.string().trim().min(3).max(2000),
  links: decisionLinks, followUps: decisionFollowUps,
  // Every committee decision names an active quorum policy here or binds
  // the stored active default; the database door refuses neither.
  quorumPolicyId: uuid.optional(), quorumRound: z.number().int().min(1).optional(),
  idempotencyKey: z.string().max(128).optional() }).strict();
const steeringVote = z.object({
  kind: z.enum(['initiation_package','business_case','charter','stage_gate','exception','closure','benefits','steering']),
  subjectRef: z.string().trim().min(1).max(300), onBehalfOfUserId: uuid.optional(),
  vote: z.enum(['approve','reject','abstain','veto','recused']),
  reason: z.string().trim().max(2000).default(''), meetingId: uuid.optional(),
  // The live vote is registered under this policy (or the stored active
  // default) at cast time and evaluated live on the quorum engine.
  quorumPolicyId: uuid.optional(), quorumRound: z.number().int().min(1).optional() }).strict();
const steeringMeeting = z.object({ meetingId: uuid.optional(),
  title: z.string().trim().min(1).max(300), scheduledAt: z.string().datetime(),
  agenda: z.array(z.string().trim().min(1).max(500)).max(100).default([]),
  status: z.enum(['scheduled','held','cancelled']).default('scheduled'),
  minutes: z.string().max(20000).optional(),
  pack: z.record(z.string(), z.unknown()).default({}),
  attendance: z.array(z.object({ seatUserId: uuid, userId: uuid.optional(),
    present: z.boolean().default(false), conflictDeclared: z.boolean().default(false) }).strict()).max(200).default([]),
  idempotencyKey: z.string().max(128).optional() }).strict();
// A prior escalation record, read back verbatim for the decision pack:
// its escalating actor and time are the server-recorded ones.
const tolerancePack = z.object({ level: z.enum(['project','stage','work_package']),
  metric: z.enum(['costPct', 'scheduleDays', 'benefitShortfallPct']),
  forecast: z.number(), limit: z.number(), commitmentAt: z.string().datetime(),
  forecastRecordId: uuid,
  escalation: z.object({ byUserId: uuid, at: z.string().datetime(),
    reason: z.string().trim().min(3).max(2000) }).strict(),
}).strict();
// Recording a new escalation carries numbers and reason only: the actor
// and time are server-derived in the database door, never claimed here.
const escalationPack = z.object({ level: z.enum(['project','stage','work_package']),
  metric: z.enum(['costPct', 'scheduleDays', 'benefitShortfallPct']),
  forecast: z.number(), limit: z.number(), commitmentAt: z.string().datetime(),
  forecastRecordId: uuid,
  escalation: z.object({
    reason: z.string().trim().min(3).max(2000) }).strict(),
}).strict();
const exceptionEscalate = z.object({
  subjectRef: z.string().trim().min(1).max(300),
  pack: z.object({ tolerance: escalationPack }).strict(),
}).strict();
const steeringDecide = z.object({ kind: z.enum(['business_case','charter','stage_gate','exception','closure','benefits','steering']),
  subjectRef: z.string().trim().min(1).max(300),
  decision: z.enum(['approved','rejected','vetoed']), reason: z.string().trim().min(3).max(2000),
  links: decisionLinks,
  followUps: decisionFollowUps,
  pack: z.object({ version: z.number().int().min(1), fingerprint: z.string().trim().min(1).max(128),
    meetingId: uuid.optional(), gateDecisionId: uuid.optional(),
    quorumPolicyId: uuid.optional(), quorumRound: z.number().int().min(1).optional(),
    tolerance: tolerancePack.optional(),
  }).strict(),
  idempotencyKey: z.string().max(128).optional() }).strict()
  .refine((b) => b.kind !== 'stage_gate' || Boolean(b.pack.gateDecisionId),
    { message: 'stage_gate decision needs the live gateDecisionId' })
  .refine((b) => b.kind !== 'exception' || Boolean(b.pack.tolerance),
    { message: 'exception decision needs the tolerance pack with forecast record and escalation' });
const reasonBody = z.object({ reason: z.string().trim().min(3).max(2000) }).strict();
const relationLinkBody = z.object({
  projectId: uuid, kind: z.enum(['stage', 'wbs_package', 'milestone']),
  recordId: uuid, evidenceVersion: z.number().int().min(1).optional(),
  reason: z.string().trim().min(3).max(1000).optional(),
}).strict();
const gateDecisionBody = z.object({
  gate_key: z.string().trim().min(1).max(80),
  subject_kind: z.enum(['project', 'site']), subject_id: uuid,
  decision: z.enum(['go', 'kill', 'hold', 'recycle']),
  goal_id: uuid.nullable().optional(),
  note: z.string().trim().min(3).max(2000),
  evidence: z.record(z.string(), z.unknown()).optional(),
  amount: z.number().min(0).nullable().optional(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).nullable().optional(),
  delegation_role: z.enum(['project_manager', 'programme_manager', 'pmo', 'portfolio_board']).nullable().optional(),
}).strict();
const aiDraftSave = z.object({ baseVersion: z.number().int().min(1),
  changes: z.array(z.object({ path: z.string().trim().min(1).max(300), before: z.unknown().optional(),
    after: z.unknown().optional(), source: z.string().trim().max(1000).optional(),
    confidence: z.number().min(0).max(1).optional(), rationale: z.string().trim().max(2000).optional() }).strict()).min(1).max(200),
  idempotencyKey: z.string().max(128).optional() }).strict();
const aiDraftApply = z.object({ action: z.enum(['apply','reject','undo']),
  selectedPaths: z.array(z.string().trim().min(1).max(300)).max(200).optional() }).strict();

/**
 * Persisted plc-creation22 surface for PLC-041..PLC-062: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class PlcCreation22Service extends Design48SurfaceService {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      group: 'creation22', route: 'pmo/plc-creation', items: PLC22_ITEMS,
      settingsKey: PLC22_SETTINGS_KEY, defaults: PLC22_DEFAULTS,
      operations: [...PLC22_OPS, ...INITIATION_OPS], outOfScope: PLC22_OUT_OF_SCOPE,
      run: (store, ctx, op, body, settings) => runPlc22(store as Plc22Store, ctx, op, body, settings),
      store: new Plc22Store(db, access), grantPrefix: 'deliverables',
      tickGrant: 'deliverables.edit',
      tickDetail: 'You need edit on deliverables to run the trigger tick.',
      surfaceLabel: 'plc-creation22',
      tickDisabledEnv: 'PLC22_TICK_DISABLED',
      onTickError: (error) => {
        new Logger(PlcCreation22Service.name)
          .error('plc22 background tick failed', error instanceof Error ? error.stack : String(error));
      },
      surfaceExtra: (settings) => ({
        initiation: { items: INITIATION_ITEMS, formRoute: INITIATION_FORM_ROUTE,
          entryPoints: INITIATION_ENTRY_POINTS,
          requirements: INITIATION_REQUIREMENTS,
          roleMatrix: INITIATION_ROLE_MATRIX, locked: INITIATION_LOCKED,
          governanceSettings: initiationSettings(settings as Json),
          roles: roleCatalogue(initiationSettings(settings as Json)),
          actions: INITIATION_ACTIONS, scopes: INITIATION_SCOPES, pmoModes: PMO_MODES,
          aiDraftOnly: true },
      }),
      settingsSaveGuard: (ctx, b) => {
        if (b.value.initiation !== undefined && (b.scope === 'user' || b.scope === 'role')) {
          throw new ProblemException(403, 'action_forbidden',
            { detail: 'Initiation governance policy is stored policy, not a role or user preference; the role and user layers cannot carry or relax it.' });
        }
        if (b.value.initiation !== undefined
            && !ctx.scope.is_admin && !ctx.grants.includes('admin.settings.edit')) {
          throw new ProblemException(403, 'action_forbidden',
            { detail: 'Initiation governance policy (quorum, majority, veto, deputy, steering requirement, tolerances) needs explicit Admin settings permission.' });
        }
        const policyProblems = validateInitiationPolicy(b.value as Json);
        if (policyProblems.length) {
          throw new ProblemException(422, 'validation_failed',
            { detail: `Initiation policy refused: ${policyProblems.join('; ')}` });
        }
      },
    });
  }

  private get plc22(): Plc22Store { return this.store as Plc22Store; }

  private async initiationConfig(auth: AuthContext, project?: string) {
    await this.ctx(auth);
    const settings = await this.store.effectiveSettings(PLC22_SETTINGS_KEY, PLC22_DEFAULTS, project ?? null);
    return initiationSettings(settings as Json);
  }
  private checkedPayload(payload: Json, settings: Json) {
    rejectForgedScope(payload);
    const checked = validateInitiationPackage(payload, settings);
    return checked;
  }
  async initiationUsers(auth: AuthContext, q?: string) {
    await this.ctx(auth);
    return { items: await this.plc22.initiationUsers(q) };
  }
  async initiationList(auth: AuthContext, status?: string) {
    await this.ctx(auth);
    return { items: await this.plc22.initiationList(status) };
  }
  async initiationGet(auth: AuthContext, id: string) {
    await this.ctx(auth);
    return this.plc22.initiationGet(parse(uuid, id));
  }
  async initiationSave(auth: AuthContext, raw: unknown) {
    const b = parse(initiationSave, raw);
    const settings = await this.initiationConfig(auth,
      typeof (b.payload.identity as Json | undefined)?.code === 'string'
        ? String((b.payload.identity as Json).code) : undefined);
    const checked = this.checkedPayload(b.payload as Json, settings);
    const saved = await this.plc22.initiationSave(b.id ?? null, b.payload,
      checked.deficiencies, checked.fingerprint, b.idempotencyKey);
    return { ...saved, validation: checked };
  }
  async initiationSubmit(auth: AuthContext, id: string) {
    await this.ctx(auth);
    return this.plc22.initiationSubmit(parse(uuid, id));
  }
  async initiationDecide(auth: AuthContext, id: string, raw: unknown) {
    await this.ctx(auth);
    const b = parse(initiationDecide, raw);
    // Live votes are read in the database door; no votes travel in this body.
    return this.plc22.initiationDecide(id, b.decision, b.reason,
      b.links, b.followUps, b.idempotencyKey, b.quorumPolicyId, b.quorumRound);
  }
  async steeringVote(auth: AuthContext, id: string, raw: unknown) {
    await this.ctx(auth);
    const b = parse(steeringVote, raw);
    return this.plc22.steeringVote(parse(uuid, id), b.kind, b.subjectRef,
      b.onBehalfOfUserId ?? null, b.vote, b.reason, b.meetingId ?? null,
      b.quorumPolicyId ?? null, b.quorumRound ?? 1);
  }
  async steeringMeetingSave(auth: AuthContext, id: string, raw: unknown) {
    await this.ctx(auth);
    const b = parse(steeringMeeting, raw);
    const { meetingId, ...rest } = b;
    return this.plc22.steeringMeetingSave(parse(uuid, id), { ...rest, id: meetingId });
  }
  async initiationActivate(auth: AuthContext, id: string, raw: unknown) {
    await this.ctx(auth);
    const b = parse(reasonBody, raw);
    return this.plc22.initiationActivate(parse(uuid, id), b.reason);
  }
  async initiationExceptionEscalate(auth: AuthContext, id: string, raw: unknown) {
    await this.ctx(auth);
    const b = parse(exceptionEscalate, raw);
    // Records the escalation before commitment with the server-derived
    // actor and time; the database door matches limit/forecast against
    // package/policy and the live forecast owner record. Steering decide
    // re-reads this record from exception_escalations.
    return this.plc22.initiationExceptionEscalate(parse(uuid, id), b.subjectRef, b.pack);
  }
  async initiationSteeringDecide(auth: AuthContext, id: string, raw: unknown) {
    await this.ctx(auth);
    const b = parse(steeringDecide, raw);
    // The database door reads live votes, the live gate decision and the
    // live quorum-policy evaluation; this body carries only the pack.
    return this.plc22.initiationSteeringDecide(id, b.kind, b.subjectRef, b.decision,
      b.reason, b.links, b.followUps, b.pack, b.idempotencyKey);
  }
  async initiationAiDraftSave(auth: AuthContext, id: string, raw: unknown) {
    const b = parse(aiDraftSave, raw);
    const settings = await this.initiationConfig(auth);
    const checked = validateAiDraft({ changes: b.changes } as Json, settings);
    if (!checked.ok) {
      throw new ProblemException(422, 'validation_failed',
        { detail: `AI Draft refused: ${(checked.problems as string[]).join(', ')}` });
    }
    return this.plc22.initiationAiDraftSave(parse(uuid, id), b.changes, checked.diff,
      b.baseVersion, b.idempotencyKey);
  }
  async initiationAiDraftApply(auth: AuthContext, draftId: string, raw: unknown) {
    const b = parse(aiDraftApply, raw);
    const settings = await this.initiationConfig(auth);
    let payload: Json = {};
    if (b.action === 'apply') {
      // Partial application is built server-side from the draft's own paths
      // (optionally a reviewed subset); no client payload is trusted.
      const dash = await this.plc22.initiationDashboard();
      const pkg = (dash.packages ?? []).find((x) =>
        (x.ai_drafts ?? []).some((d) => d.id === draftId));
      const draft = pkg?.ai_drafts?.find((d) => d.id === draftId);
      if (!pkg || !draft) {
        throw new ProblemException(404, 'not_found', { detail: 'AI Draft not found in your scope.' });
      }
      payload = applyAiDraftChanges(pkg.payload as Json, draft.changes, b.selectedPaths);
    }
    const checked = b.action === 'apply' ? this.checkedPayload(payload, settings)
      : { deficiencies: [], fingerprint: '' };
    return this.plc22.initiationAiDraftApply(parse(uuid, draftId), payload,
      checked.deficiencies, checked.fingerprint, b.action);
  }
  async initiationDashboard(auth: AuthContext) {
    const ctx = await this.ctx(auth);
    const settings = await this.initiationConfig(auth);
    return { ...(await this.plc22.initiationDashboard()),
      current_user_id: ctx.scope.user_id, settings,
      roles: roleCatalogue(settings), aiDraftOnly: true };
  }
  async initiationDissolve(auth: AuthContext, id: string, raw: unknown) {
    await this.ctx(auth);
    const b = parse(reasonBody, raw);
    return this.plc22.initiationDissolve(parse(uuid, id), b.reason);
  }
  async projectRelationLink(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(relationLinkBody, raw);
    return this.plc22.projectRelationLink(b.projectId, b.kind, b.recordId,
      b.evidenceVersion, b.reason);
  }
  async gateDecisionRecord(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(gateDecisionBody, raw);
    return this.plc22.gateDecisionRecord(b as Record<string, unknown>);
  }
  async gateEventRedeliver(auth: AuthContext, id: string) {
    await this.ctx(auth);
    return this.plc22.gateEventRedeliver(parse(uuid, id));
  }

  async initiationTick(auth: AuthContext) {
    const ctx = await this.ctx(auth);
    if (!ctx.scope.is_admin && !ctx.grants.includes('deliverables.edit')) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'You need edit on deliverables to run the initiation tick.' });
    }
    return this.plc22.initiationTick();
  }

}
