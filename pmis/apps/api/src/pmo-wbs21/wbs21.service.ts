import { Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { loadAiInterface } from '../ask/ai-interface';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { Ai48Store, ai48Module, rejectForgedScope, type Ai48Ctx } from '../ai-design48/persisted';
import {
  AI_DRAFT_SESSION_ITEM, AI_DRAFT_SESSION_KIND, advanceAiDraftSession,
  assertSessionVersion, generateAiDraftProposal, replayAiDraftSession,
  sessionRecordStatus, startAiDraftSession,
  type AiDraftSession, type AiDraftSessionAction,
} from './ai-draft-session';
import { WBS21_OPS, parseAiDraftBody, runWbs21 } from './wbs21.dispatch';
import type { AiDraftKind } from '../pmo-wbs/initiation-scope-ai-draft-rules';

export const WBS21_ITEMS = ["PLC-029", "PLC-030", "PLC-031", "PLC-032", "PLC-033", "PLC-034", "PLC-035", "PLC-036", "PLC-037", "PLC-038", "PLC-039", "PLC-040", "APPROVED38-26", "APPROVED38-27", "APPROVED38-28", "APPROVED38-29", "APPROVED38-30", "APPROVED38-31", "APPROVED38-32", "AI-09.02", "AI-09.04"] as const;
export const WBS21_SETTINGS_KEY = 'ai48.wbs21';
export const WBS21_DEFAULTS: Record<string, unknown> = { enabled: true, toleranceDays: 5, requireEvidenceOrReview: true, workflowAutoAllowlist: ['notify', 'create-task', 'set-field'], waveGateMinReadiness: 90, materialMinReadiness: 100, benchmarkMinSample: 3, whatIfEnabled: true, riskBands: { medium: 6, high: 12 }, ai: { retentionDays: 90, noTrainingOnCustomerData: true, sensitivity: 'internal', killSwitch: false, costLimitPerRun: 0 }, channels: { web: true, connect: true, mobile: true }, hierarchy: ['global', 'tenant', 'project', 'role', 'user'] };
export const WBS21_OUT_OF_SCOPE = ['baseline is never edited silently; an approved change only','no scenario promotion without can_approve','contractor 360 is aggregation only; no raw or personal data','what-if and risk drafts never edit the approved plan or apply without human approval','no false-precision risk number; a cited range with rationale','no automated workflow action outside the stored allowlist; every automated action is audited','a published workflow is immutable and running instances stay on their version'] as const;

const runBody = z.object({ op: z.string().trim().min(1).max(64), body: z.record(z.string(), z.unknown()).default({}) }).strict();
const settingsSave = z.object({ scope: z.enum(['global','tenant','project','role','user']), scopeId: z.string().max(128).default(''),
  value: z.record(z.string(), z.unknown()), reason: z.string().trim().min(3).max(1000) }).strict();
const settingsRollback = z.object({ scope: z.enum(['global','tenant','project','role','user']), scopeId: z.string().max(128).default(''),
  toVersion: z.number().int().min(1), reason: z.string().trim().min(3).max(1000) }).strict();
const recordSave = z.object({ item: z.string().min(3).max(16), kind: z.string().trim().min(1).max(64),
  id: z.string().uuid().optional(), title: z.string().max(300).default(''),
  payload: z.record(z.string(), z.unknown()).default({}),
  links: z.array(z.object({ type: z.string().min(1).max(64), id: z.string().min(1).max(128) }).strict()).max(50).default([]),
  project: z.string().trim().min(2).max(32).optional(), region: z.number().int().positive().optional(),
  status: z.string().max(32).default('open'), idempotencyKey: z.string().max(128).optional(),
  dueAt: z.string().datetime().optional() }).strict();
const transitionBody = z.object({ to: z.string().min(1).max(32), reason: z.string().trim().min(3).max(1000),
  patch: z.record(z.string(), z.unknown()).default({}) }).strict();

/**
 * Persisted wbs21 surface for AI-07.01, AI-07.04, AI-07.05, AI-14.06, MOB-13, SURF-10: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Wbs21Service implements OnModuleInit, OnModuleDestroy {
  private readonly store: Ai48Store;
  private timer: NodeJS.Timeout | undefined;
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {
    this.store = new Ai48Store(db, access);
  }
  onModuleInit(): void {
    if (process.env.AI48_TICK_DISABLED === '1' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => { void this.store.backgroundTick().catch(() => undefined); }, 5 * 60_000);
    this.timer.unref?.();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }

  private async ctx(auth: AuthContext): Promise<Ai48Ctx> {
    const ctx = await this.store.context(auth, [...WBS21_ITEMS]);
    // Draft approval powers live outside the wbs21 item modules:
    // resolve the caller's real approve grants so review/approve
    // steps check the grid, never a fabricated grant.
    for (const [module_, action] of [
      ['approvals', 'approve'], ['change_control', 'approve'],
      ['deliverables', 'approve'], ['workflow_versions', 'approve'],
      ['workflow_versions', 'edit'],
    ] as const) {
      const grant = `${module_}.${action}`;
      if (!ctx.grants.includes(grant) && await this.access.hasGrant(auth, module_, action)) {
        ctx.grants.push(grant);
      }
    }
    return ctx;
  }
  private item(item: string): string {
    if (!(WBS21_ITEMS as readonly string[]).includes(item)) {
      throw new ProblemException(422, 'validation_failed', { detail: `item ${item} is not part of the wbs21 surface` });
    }
    return item;
  }

  async surface(auth: AuthContext, project?: string) {
    const ctx = await this.ctx(auth);
    const resolved = await this.store.settings(WBS21_SETTINGS_KEY, project ?? null);
    const settings = await this.store.effectiveSettings(WBS21_SETTINGS_KEY, WBS21_DEFAULTS, project ?? null);
    return {
      group: 'wbs21', route: 'pmo-wbs/complete', settingsKey: WBS21_SETTINGS_KEY,
      items: WBS21_ITEMS.map((item) => ({ item, module: ai48Module(item),
        grants: ctx.grants.filter((x) => x.startsWith(`${ai48Module(item)}.`) || x.startsWith('ai.')) })),
      scope: { user_id: ctx.scope.user_id, roles: ctx.scope.roles, regions: ctx.scope.regions, is_admin: ctx.scope.is_admin },
      grants: ctx.grants, settings, settingsLayers: resolved.layers ?? [],
      settingsScopes: ['global', 'tenant', 'project', 'role', 'user'],
      operations: WBS21_OPS, outOfScope: WBS21_OUT_OF_SCOPE,
    };
  }

  async getSettings(auth: AuthContext, project?: string) {
    await this.ctx(auth);
    return { key: WBS21_SETTINGS_KEY,
      resolved: await this.store.settings(WBS21_SETTINGS_KEY, project ?? null),
      effective: await this.store.effectiveSettings(WBS21_SETTINGS_KEY, WBS21_DEFAULTS, project ?? null) };
  }
  async saveSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsSave, raw);
    return this.store.saveSettings(b.scope, b.scopeId, WBS21_SETTINGS_KEY, b.value, b.reason);
  }
  async rollbackSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsRollback, raw);
    return this.store.rollbackSettings(b.scope, b.scopeId, WBS21_SETTINGS_KEY, b.toVersion, b.reason);
  }
  async exportSettings(auth: AuthContext, project?: string) {
    const s = await this.getSettings(auth, project);
    return { exported_at: new Date().toISOString(), ...s };
  }

  async listRecords(auth: AuthContext, item: string, kind?: string, status?: string) {
    const ctx = await this.ctx(auth);
    this.store.require(ctx, this.item(item), 'view');
    return { items: await this.store.listRecords(item, kind ?? null, status ?? null) };
  }
  async createRecord(auth: AuthContext, raw: unknown) {
    const ctx = await this.ctx(auth);
    const b = parse(recordSave, raw);
    this.store.require(ctx, this.item(b.item), 'edit');
    return this.store.saveRecord({ item: b.item, kind: b.kind, id: b.id ?? null, title: b.title,
      payload: b.payload, links: b.links, project: b.project ?? null, region: b.region ?? null,
      status: b.status, idempotencyKey: b.idempotencyKey ?? null, dueAt: b.dueAt ?? null });
  }
  async transition(auth: AuthContext, id: string, raw: unknown) {
    await this.ctx(auth);
    const b = parse(transitionBody, raw);
    return this.store.transition(id, b.to, b.reason, b.patch);
  }
  async tick(auth: AuthContext) {
    const ctx = await this.ctx(auth);
    if (!ctx.scope.is_admin && !ctx.grants.includes('ai.edit')) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'You need edit on ai to run the trigger tick.' });
    }
    return this.store.tick();
  }

  async run(auth: AuthContext, raw: unknown) {
    const ctx = await this.ctx(auth);
    const b = parse(runBody, raw);
    rejectForgedScope(b.body);
    const settings = await this.store.effectiveSettings(WBS21_SETTINGS_KEY, WBS21_DEFAULTS,
      typeof b.body.project === 'string' ? b.body.project : null);
    try {
      if (b.op === 'ai-creation-draft') {
        return { op: b.op, result: await this.runAiDraftSession(auth, ctx, b.body, settings) };
      }
      return { op: b.op, result: await runWbs21(this.store, ctx, b.op, b.body, settings) };
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const message = e instanceof Error ? e.message : 'The request is not valid.';
      const status = /version conflict|idempotency key was already used/.test(message) ? 409 : 422;
      throw new ProblemException(status, status === 409 ? 'conflict' : 'validation_failed',
        { detail: message });
    }
  }

  /**
   * Persisted multi-step AI draft session (PLC-031): propose/generate
   * opens one ai48 record; every later step loads that record, checks
   * the version the caller read, applies one human step under the
   * caller's real grants and saves it back with links, audit events
   * (record save) and a step log. Generation runs only through the
   * one AiInterface; the AI never approves, sends or activates.
   */
  private async runAiDraftSession(
    _auth: AuthContext,
    ctx: Ai48Ctx,
    body: Record<string, unknown>,
    settings: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    this.store.require(ctx, AI_DRAFT_SESSION_ITEM, 'edit');
    const str = (k: string): string =>
      (typeof body[k] === 'string' ? (body[k] as string).trim() : '');
    const action = str('action') as AiDraftSessionAction;
    const idempotencyKey = str('idempotencyKey');
    if (!idempotencyKey) throw new Error('an idempotency key is required');
    const at = new Date().toISOString();
    const actor = ctx.scope.user_id;

    if (action === 'propose' || action === 'generate') {
      const participants = str('participants').split(',').map((x) => x.trim()).filter(Boolean);
      let session: AiDraftSession;
      if (action === 'generate') {
        const aiSettings = (settings.ai ?? {}) as Record<string, unknown>;
        if (settings.enabled === false || aiSettings.killSwitch === true) {
          throw new Error('live AI generation is off in the stored wbs21 settings');
        }
        const kv = (raw: string) => Object.fromEntries(raw.split(/\r?\n/)
          .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
          .filter(([k]) => k));
        const current = kv(str('current'));
        // The one AiInterface: the AI system's own switches, caps,
        // redaction and audit govern the call. The record reader is
        // caller-scoped through the ai48 doors (own/participant
        // records only); generation cites only supplied sources.
        const ai = await loadAiInterface(this.moduleRef, async () => {
          const records = await this.store.listRecords(AI_DRAFT_SESSION_ITEM, AI_DRAFT_SESSION_KIND, null, 20);
          return {
            records: records.map((r) => ({
              kind: 'ai-draft-session', id: r.id, display: r.title,
              fields: [{ code: 'status', value: r.status }],
            })),
            max_records: 20,
          };
        });
        const generated = await generateAiDraftProposal(ai, {
          kind: str('kind') as AiDraftKind,
          requestText: str('request'),
          projectCode: str('project'), phaseCode: str('phase'),
          wbsPackageCode: str('packageCode'), ownerId: str('owner') || actor,
          current,
          sources: str('sources').split(/\r?\n/).map((x) => x.trim()).filter(Boolean),
        });
        session = startAiDraftSession({
          proposal: generated.proposal, current, requestedBy: actor,
          idempotencyKey, participants, generatedByAi: true,
          aiRunId: generated.aiRunId, at,
        });
      } else {
        const { proposal, current } = parseAiDraftBody(body);
        session = startAiDraftSession({
          proposal, current, requestedBy: actor, idempotencyKey, participants, at,
        });
      }
      // Idempotent open: replay returns the stored session.
      const existing = (await this.store.listRecords(
        AI_DRAFT_SESSION_ITEM, AI_DRAFT_SESSION_KIND, null, 50))
        .find((r) => (r.payload.session as AiDraftSession | undefined)
          ?.draft.idempotencyKey === idempotencyKey);
      if (existing) {
        const replay = replayAiDraftSession(
          existing.payload.session as AiDraftSession, session);
        return this.sessionResult(existing.id, existing.version, replay.session, true);
      }
      const record = await this.saveSession(null, session, idempotencyKey);
      await this.notifyParticipants(record.id, session,
        `AI ${session.draft.proposal.kind} draft awaiting review`,
        session.draft.proposal.title);
      return this.sessionResult(record.id, record.version, session, false);
    }

    const sessionId = str('sessionId');
    if (!sessionId) throw new Error('steps after propose/generate need the draft sessionId');
    const record = await this.store.getRecord(sessionId);
    if (record.kind !== AI_DRAFT_SESSION_KIND || record.item_code !== AI_DRAFT_SESSION_ITEM) {
      throw new Error('that record is not an AI draft session');
    }
    const expected = typeof body.expectedVersion === 'number' && body.expectedVersion > 0
      ? body.expectedVersion : null;
    assertSessionVersion(record.version, expected);
    const stored = record.payload.session as AiDraftSession;
    const { session, replayed } = advanceAiDraftSession(stored, {
      action, actorId: actor, grants: ctx.grants, isAdmin: ctx.scope.is_admin,
      idempotencyKey, at,
      proposal: action === 'edit' ? parseAiDraftBody(body).proposal : undefined,
      current: action === 'edit' ? parseAiDraftBody(body).current : undefined,
      reason: str('reason') || undefined,
    });
    if (replayed) return this.sessionResult(record.id, record.version, session, true);
    const saved = await this.saveSession(record.id, session, null);
    if (session.draft.state === 'approved' || session.draft.state === 'rejected'
      || session.draft.state === 'published') {
      await this.notifyParticipants(saved.id, session,
        `AI ${session.draft.proposal.kind} draft ${session.draft.state}`,
        session.draft.proposal.title, [session.draft.requestedBy]);
    }
    return this.sessionResult(saved.id, saved.version, session, false);
  }

  private saveSession(id: string | null, session: AiDraftSession, idempotencyKey: string | null) {
    const p = session.draft.proposal;
    return this.store.saveRecord({
      item: AI_DRAFT_SESSION_ITEM, kind: AI_DRAFT_SESSION_KIND, id,
      title: `AI ${p.kind} draft: ${p.title}`,
      payload: { op: 'ai-creation-draft', session: session as unknown as Record<string, unknown> },
      links: [
        { type: 'project', id: p.placement.projectCode },
        { type: 'phase', id: p.placement.phaseCode },
        { type: 'wbs_package', id: p.placement.wbsPackageCode },
        ...p.relations.map((r) => ({ type: r.type, id: r.id })),
        ...p.dependencies.map((d) => ({ type: 'dependency', id: d })),
      ],
      status: sessionRecordStatus(session.draft.state),
      idempotencyKey,
      project: p.placement.projectCode,
    });
  }

  /** Review/decision notices through the existing ai48 outbox into
   * the unified notification centre; planning alone sends nothing. */
  private async notifyParticipants(
    recordId: string,
    session: AiDraftSession,
    title: string,
    bodyText: string,
    extra: string[] = [],
  ): Promise<void> {
    const recipients = [...new Set([...session.participants, ...extra])]
      .filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
    for (const recipient of recipients) {
      await this.store.notify(recordId, recipient, title, bodyText, '/pmo-wbs/complete')
        .catch(() => undefined);
    }
  }

  private sessionResult(
    recordId: string, version: number, session: AiDraftSession, replayed: boolean,
  ): Record<string, unknown> {
    return {
      decision: `ai-draft-${session.draft.state}`,
      ...session.draft,
      sessionId: recordId, recordId, version, replayed,
      participants: session.participants, steps: session.steps,
      generatedByAi: session.generatedByAi, aiRunId: session.aiRunId,
      item: AI_DRAFT_SESSION_ITEM,
      entersProjectOnlyOnApproval: true, parallelWorkflowEngine: false,
    };
  }
}
