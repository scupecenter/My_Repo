/**
 * Item 22: deterministic rule surface only — computes verdicts/drafts/proposals
 * from settings and caller-scoped records. Not an execution engine: every
 * AI-proposal write goes through ProposalExecutor (AiActionsExecutorService)
 * after human approval; can_execute stays false. Queue boundaries:
 * docs/spec/ai-deterministic-rules-and-queues.md.
 */
import { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { unifiedScheduler } from '../jobs/unified-scheduler';
import { z } from 'zod';
import { AccessService, type DbAction } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException, type ErrorCode } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { Ai48Store, claimBackgroundTick, rejectForgedScope, releaseBackgroundTick, type PersistedStoreConfig } from './persisted';
import { backgroundJobsAllowed } from '../common/process-gates';
import { AI_GOVERNANCE_LAYER } from './governance-layer';
import type { Ai48Ctx, Ai48Op } from './persisted';

/**
 * The one shared owner of the persisted ai-design48 surface behaviour
 * (jscpd TOOLS4-FIND-20261215-02 wave 1): stored hierarchical settings,
 * scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Each surface service keeps only its own
 * constants (items, settings key, defaults, operations, dispatch) and
 * extends this base; permissions are the real grid (module.action) and
 * scope is server-derived in the database doors. No body scope is trusted.
 */
export interface Design48SurfaceConfig {
  group: string;
  route: string;
  items: readonly string[];
  settingsKey: string;
  defaults: Record<string, unknown>;
  operations: Ai48Op[];
  outOfScope: readonly string[];
  run: (store: Ai48Store, ctx: Ai48Ctx, op: string, body: Record<string, unknown>, settings: Record<string, unknown>) => Promise<unknown>;
  /** Store doors/modules when they are not the ai48 ones (perf57). */
  storeConfig?: PersistedStoreConfig;
  /** Grant prefix always shown beside an item's own module; null for none. */
  grantPrefix?: string | null;
  tickGrant?: string;
  tickDetail?: string;
  /** Extra guard on settings save/rollback (engines-hub administer). */
  settingsGuard?: (ctx: Ai48Ctx, action: 'save' | 'roll back') => void;
  /** Label in the unknown-item error; defaults to the group. */
  surfaceLabel?: string;
  /** Longest item code the record door accepts (hub codes run longer). */
  itemMax?: number;
  /** Real grants resolved beside the item modules (wbs21 draft approval). */
  extraGrants?: readonly (readonly [string, DbAction])[];
  /** A store subclass with extra doors (plc22 initiation); default Ai48Store. */
  store?: Ai48Store;
  /** Background tick failure handler; default swallow (plc22 logs). */
  onTickError?: (error: unknown) => void;
  /** Extra surface payload beside the shared shape (plc22 initiation). */
  surfaceExtra?: (settings: Record<string, unknown>) => Record<string, unknown>;
  /** True when this surface is part of the deterministic governance-rules layer
   * (ai-design48/ai-governance52/ai-qal22, item 32): its surface payload then
   * carries the AI_GOVERNANCE_LAYER declaration — no model decided here, and
   * any model access goes through AiService only. */
  governanceLayer?: true;
  /** Guard on settings save with the parsed body (plc22 initiation policy). */
  settingsSaveGuard?: (ctx: Ai48Ctx, body: { scope: string; value: Record<string, unknown> }) => void;
}

const runBody = z.object({ op: z.string().trim().min(1).max(64), body: z.record(z.string(), z.unknown()).default({}) }).strict();
const settingsSave = z.object({ scope: z.enum(['global','tenant','project','role','user']), scopeId: z.string().max(128).default(''),
  value: z.record(z.string(), z.unknown()), reason: z.string().trim().min(3).max(1000) }).strict();
const settingsRollback = z.object({ scope: z.enum(['global','tenant','project','role','user']), scopeId: z.string().max(128).default(''),
  toVersion: z.number().int().min(1), reason: z.string().trim().min(3).max(1000) }).strict();
const recordSave = (itemMax: number) => z.object({ item: z.string().min(3).max(itemMax), kind: z.string().trim().min(1).max(64),
  id: z.string().uuid().optional(), title: z.string().max(300).default(''),
  payload: z.record(z.string(), z.unknown()).default({}),
  links: z.array(z.object({ type: z.string().min(1).max(64), id: z.string().min(1).max(128) }).strict()).max(50).default([]),
  project: z.string().trim().min(2).max(32).optional(), region: z.number().int().positive().optional(),
  status: z.string().max(32).default('open'), idempotencyKey: z.string().max(128).optional(),
  dueAt: z.string().datetime().optional() }).strict();
const transitionBody = z.object({ to: z.string().min(1).max(32), reason: z.string().trim().min(3).max(1000),
  patch: z.record(z.string(), z.unknown()).default({}) }).strict();

export abstract class Design48SurfaceService implements OnModuleInit, OnModuleDestroy {
  protected readonly store: Ai48Store;
  private tickCode: string | undefined;
  constructor(db: DbService, protected readonly access: AccessService, protected readonly cfg: Design48SurfaceConfig) {
    this.store = cfg.store ?? new Ai48Store(db, access, cfg.storeConfig);
  }
  onModuleInit(): void {
    // P02: one owner per distinct tick, under the same process gates as every other background loop.
    // The kill switch, dry-run and per-group tick disable are registry
    // settings read on every tick (engines.* switches, 9999999), not env flags.
    if (!backgroundJobsAllowed()) return;
    if (!claimBackgroundTick(`${this.store.tickKey()}:${this.cfg.group}`)) return;
    this.tickCode = 'ai48_' + `${this.store.tickKey()}_${this.cfg.group}`.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 54);
    unifiedScheduler.register(this.tickCode, 5 * 60_000, () =>
      this.store.backgroundTick(this.cfg.group).catch((error: unknown) => { this.cfg.onTickError?.(error); }));
  }
  onModuleDestroy(): void {
    if (this.tickCode) {
      unifiedScheduler.unregister(this.tickCode);
      releaseBackgroundTick(`${this.store.tickKey()}:${this.cfg.group}`);
    }
  }

  protected async ctx(auth: AuthContext): Promise<Ai48Ctx> {
    const ctx = await this.store.context(auth, [...this.cfg.items]);
    for (const [module_, action] of this.cfg.extraGrants ?? []) {
      const grant = `${module_}.${action}`;
      if (!ctx.grants.includes(grant) && await this.access.hasGrant(auth, module_, action)) {
        ctx.grants.push(grant);
      }
    }
    return ctx;
  }
  protected item(item: string): string {
    if (!(this.cfg.items as readonly string[]).includes(item)) {
      throw new ProblemException(422, 'validation_failed', { detail: `item ${item} is not part of the ${this.cfg.surfaceLabel ?? this.cfg.group} surface` });
    }
    return item;
  }

  async surface(auth: AuthContext, project?: string) {
    const ctx = await this.ctx(auth);
    const resolved = await this.store.settings(this.cfg.settingsKey, project ?? null);
    const settings = await this.store.effectiveSettings(this.cfg.settingsKey, this.cfg.defaults, project ?? null);
    return {
      group: this.cfg.group, route: this.cfg.route, settingsKey: this.cfg.settingsKey,
      items: this.cfg.items.map((item) => ({ item, module: this.store.moduleOf(item),
        grants: ctx.grants.filter((x) => x.startsWith(`${this.store.moduleOf(item)}.`)
          || (this.cfg.grantPrefix !== null && x.startsWith(`${this.cfg.grantPrefix ?? 'ai'}.`))) })),
      scope: { user_id: ctx.scope.user_id, roles: ctx.scope.roles, regions: ctx.scope.regions, is_admin: ctx.scope.is_admin },
      grants: ctx.grants, settings, settingsLayers: resolved.layers ?? [],
      settingsScopes: ['global', 'tenant', 'project', 'role', 'user'],
      operations: this.cfg.operations, outOfScope: this.cfg.outOfScope,
      ...(this.cfg.governanceLayer ? { decisionLayer: AI_GOVERNANCE_LAYER } : {}),
      ...(this.cfg.surfaceExtra ? this.cfg.surfaceExtra(settings) : {}),
    };
  }

  async getSettings(auth: AuthContext, project?: string) {
    await this.ctx(auth);
    return { key: this.cfg.settingsKey,
      resolved: await this.store.settings(this.cfg.settingsKey, project ?? null),
      effective: await this.store.effectiveSettings(this.cfg.settingsKey, this.cfg.defaults, project ?? null) };
  }
  async saveSettings(auth: AuthContext, raw: unknown) {
    const ctx = await this.ctx(auth);
    this.cfg.settingsGuard?.(ctx, 'save');
    const b = parse(settingsSave, raw);
    this.cfg.settingsSaveGuard?.(ctx, b);
    return this.store.saveSettings(b.scope, b.scopeId, this.cfg.settingsKey, b.value, b.reason);
  }
  async rollbackSettings(auth: AuthContext, raw: unknown) {
    const ctx = await this.ctx(auth);
    this.cfg.settingsGuard?.(ctx, 'roll back');
    const b = parse(settingsRollback, raw);
    return this.store.rollbackSettings(b.scope, b.scopeId, this.cfg.settingsKey, b.toVersion, b.reason);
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
    const b = parse(recordSave(this.cfg.itemMax ?? 16), raw);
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
    if (!ctx.scope.is_admin && !ctx.grants.includes(this.cfg.tickGrant ?? 'ai.edit')) {
      throw new ProblemException(403, 'action_forbidden', { detail: this.cfg.tickDetail ?? 'You need edit on ai to run the trigger tick.' });
    }
    return this.store.tick();
  }

  /** One operation dispatch; wbs21 intercepts its AI draft session here. */
  protected async dispatchOp(
    _auth: AuthContext, ctx: Ai48Ctx, op: string,
    body: Record<string, unknown>, settings: Record<string, unknown>,
  ): Promise<unknown> {
    return this.cfg.run(this.store, ctx, op, body, settings);
  }

  protected runError(message: string): { status: number; code: ErrorCode } {
    void message;
    return { status: 422, code: 'validation_failed' };
  }

  async run(auth: AuthContext, raw: unknown) {
    const ctx = await this.ctx(auth);
    const b = parse(runBody, raw);
    rejectForgedScope(b.body);
    const settings = await this.store.effectiveSettings(this.cfg.settingsKey, this.cfg.defaults,
      typeof b.body.project === 'string' ? b.body.project : null);
    try {
      return { op: b.op, result: await this.dispatchOp(auth, ctx, b.op, b.body, settings) };
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const message = e instanceof Error ? e.message : 'The request is not valid.';
      const { status, code } = this.runError(message);
      throw new ProblemException(status, code, { detail: message });
    }
  }
}
