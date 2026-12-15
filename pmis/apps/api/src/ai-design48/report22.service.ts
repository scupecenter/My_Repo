import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { Ai48Store, rejectForgedScope } from './persisted';
import { REPORT22_OPS, runReport22 } from './report22.dispatch';

export const REPORT22_ITEMS = ['PLATREV-08','AI-11.02','AI-13.01','AI-13.02','AI-13.03','AI-13.06','AI-13.07','AI-13.08','AI-13.09','AI-13.10','ASK-01','ASK-02','ASK-03','ASK-04','ASK-05','ASK-06','ASK-07','ASK-08','ASK-09','ASK-10','ASK-11','ASK-12','INT-01','INT-02','INT-03','INT-04','INT-06','INT-07','INT-08'] as const;
export const REPORT22_SETTINGS_KEY = 'ai48.report22';
export const REPORT22_DEFAULTS: Record<string, unknown> = { enabled: true, staleSourceHours: 24, queryBudgetRows: 100000, limits: { maxRecordsPerOperation: 10000, maxRecordsPerDay: 100000, allowedFields: 'all permitted fields', forbiddenFields: [] }, officialTemplates: [] };
export const REPORT22_OUT_OF_SCOPE = ["report approval is never data approval: publish and approve_data are separate grants","a proposed data edit is only a diff awaiting approve_data; nothing edits source data silently or directly","a share recipient sees data under their own scope, never the sender scope","hypotheses and forecasts are labelled, never presented as facts or a single misleading number"] as const;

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
 * Persisted report22 surface for AI-03.01..16 and PLATREV-20/21/23/24/25/30: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Design48Report22Service implements OnModuleInit, OnModuleDestroy {
  private readonly store: Ai48Store;
  private timer: NodeJS.Timeout | undefined;
  constructor(private readonly door: DbDoorService, private readonly access: AccessService) {
    this.store = new Ai48Store(door.database(), access);
  }
  onModuleInit(): void {
    if (process.env.AI48_TICK_DISABLED === '1' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => { void this.store.backgroundTick().catch(() => undefined); }, 5 * 60_000);
    this.timer.unref?.();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }

  private ctx(auth: AuthContext) { return this.store.context(auth, [...REPORT22_ITEMS]); }
  private item(item: string): string {
    if (!(REPORT22_ITEMS as readonly string[]).includes(item)) {
      throw new ProblemException(422, 'validation_failed', { detail: `item ${item} is not part of the report22 surface` });
    }
    return item;
  }

  async surface(auth: AuthContext, project?: string) {
    const ctx = await this.ctx(auth);
    const resolved = await this.store.settings(REPORT22_SETTINGS_KEY, project ?? null);
    const settings = await this.store.effectiveSettings(REPORT22_SETTINGS_KEY, REPORT22_DEFAULTS, project ?? null);
    return {
      group: 'report22', route: 'ai/design48/report22', settingsKey: REPORT22_SETTINGS_KEY,
      items: REPORT22_ITEMS.map((item) => ({ item, module: this.store.moduleOf(item),
        grants: ctx.grants.filter((x) => x.startsWith(`${this.store.moduleOf(item)}.`) || x.startsWith('ai.')) })),
      scope: { user_id: ctx.scope.user_id, roles: ctx.scope.roles, regions: ctx.scope.regions, is_admin: ctx.scope.is_admin },
      grants: ctx.grants, settings, settingsLayers: resolved.layers ?? [],
      settingsScopes: ['global', 'tenant', 'project', 'role', 'user'],
      operations: REPORT22_OPS, outOfScope: REPORT22_OUT_OF_SCOPE,
    };
  }

  async getSettings(auth: AuthContext, project?: string) {
    await this.ctx(auth);
    return { key: REPORT22_SETTINGS_KEY,
      resolved: await this.store.settings(REPORT22_SETTINGS_KEY, project ?? null),
      effective: await this.store.effectiveSettings(REPORT22_SETTINGS_KEY, REPORT22_DEFAULTS, project ?? null) };
  }
  async saveSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsSave, raw);
    return this.store.saveSettings(b.scope, b.scopeId, REPORT22_SETTINGS_KEY, b.value, b.reason);
  }
  async rollbackSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsRollback, raw);
    return this.store.rollbackSettings(b.scope, b.scopeId, REPORT22_SETTINGS_KEY, b.toVersion, b.reason);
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
    const settings = await this.store.effectiveSettings(REPORT22_SETTINGS_KEY, REPORT22_DEFAULTS,
      typeof b.body.project === 'string' ? b.body.project : null);
    try {
      return { op: b.op, result: await runReport22(this.store, ctx, b.op, b.body, settings) };
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      throw new ProblemException(422, 'validation_failed', { detail: e instanceof Error ? e.message : 'The request is not valid.' });
    }
  }
}
