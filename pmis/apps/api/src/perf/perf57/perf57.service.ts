import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../../access/access.service';
import type { AuthContext } from '../../auth/auth.types';
import { ProblemException } from '../../common/problem';
import { parse } from '../../common/zod';
import { DbService } from '../../db/db.service';
import { Perf57Store, perf57Module, rejectForgedScope } from './persisted';
import { PERF57_OPS, runPerf57 } from './perf57.dispatch';

export const PERF57_ITEMS = ['PERF-05', 'PERF-07'] as const;
export const PERF57_SETTINGS_KEY = 'perf57.measure';
export const PERF57_DEFAULTS: Record<string, unknown> = { minProjects: 1000, minSites: 1000, minSamples: 30, regressionRatioPercent: 150, regressionMinDeltaMs: 100, bundleRegressionRatioPercent: 110, bundleMinDeltaKb: 50, alertChannels: ['in_app'], nplus1Threshold: 5, maxQueriesPerRequest: 100, maxDbMsPerRequest: 2000, budgetMode: 'warn', logSensitiveValues: false, retentionDays: 365 };
export const PERF57_OUT_OF_SCOPE = ['no general cache','no optimistic update','no AI streaming','no speculative index without proven slow-query evidence','sensitive parameter values are never logged or stored','budget enforcement only from stored settings after a measured baseline','a measurement below thousands-of-projects/sites scale never proves the large-data claim'] as const;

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
 * Persisted perf57 measurement surface (PERF-05/PERF-07) in its place beside
 * the api-perf settings: stored hierarchical settings, scoped measurement and
 * N+1 records with links/events/audit, notification outbox and a background
 * trigger tick. Permissions are the real grid (admin.settings); scope is
 * server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Perf57MeasureService implements OnModuleInit, OnModuleDestroy {
  private readonly store: Perf57Store;
  private timer: NodeJS.Timeout | undefined;
  constructor(private readonly db: DbService, private readonly access: AccessService) {
    this.store = new Perf57Store(db, access);
  }
  onModuleInit(): void {
    if (process.env.PERF57_TICK_DISABLED === '1' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => { void this.store.backgroundTick().catch(() => undefined); }, 5 * 60_000);
    this.timer.unref?.();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }

  private ctx(auth: AuthContext) { return this.store.context(auth, [...PERF57_ITEMS]); }
  private item(item: string): string {
    if (!(PERF57_ITEMS as readonly string[]).includes(item)) {
      throw new ProblemException(422, 'validation_failed', { detail: `item ${item} is not part of the perf57 measure surface` });
    }
    return item;
  }

  async surface(auth: AuthContext, project?: string) {
    const ctx = await this.ctx(auth);
    const resolved = await this.store.settings(PERF57_SETTINGS_KEY, project ?? null);
    const settings = await this.store.effectiveSettings(PERF57_SETTINGS_KEY, PERF57_DEFAULTS, project ?? null);
    return {
      group: 'perf57', route: 'pmo/settings/perf57', settingsKey: PERF57_SETTINGS_KEY,
      items: PERF57_ITEMS.map((item) => ({ item, module: perf57Module(item),
        grants: ctx.grants.filter((x) => x.startsWith(`${perf57Module(item)}.`)) })),
      scope: { user_id: ctx.scope.user_id, roles: ctx.scope.roles, regions: ctx.scope.regions, is_admin: ctx.scope.is_admin },
      grants: ctx.grants, settings, settingsLayers: resolved.layers ?? [],
      settingsScopes: ['global', 'tenant', 'project', 'role', 'user'],
      operations: PERF57_OPS, outOfScope: PERF57_OUT_OF_SCOPE,
    };
  }

  async getSettings(auth: AuthContext, project?: string) {
    await this.ctx(auth);
    return { key: PERF57_SETTINGS_KEY,
      resolved: await this.store.settings(PERF57_SETTINGS_KEY, project ?? null),
      effective: await this.store.effectiveSettings(PERF57_SETTINGS_KEY, PERF57_DEFAULTS, project ?? null) };
  }
  async saveSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsSave, raw);
    return this.store.saveSettings(b.scope, b.scopeId, PERF57_SETTINGS_KEY, b.value, b.reason);
  }
  async rollbackSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsRollback, raw);
    return this.store.rollbackSettings(b.scope, b.scopeId, PERF57_SETTINGS_KEY, b.toVersion, b.reason);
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
    if (!ctx.scope.is_admin && !ctx.grants.includes('admin.settings.edit')) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'You need edit on admin.settings to run the trigger tick.' });
    }
    return this.store.tick();
  }

  async run(auth: AuthContext, raw: unknown) {
    const ctx = await this.ctx(auth);
    const b = parse(runBody, raw);
    rejectForgedScope(b.body);
    const settings = await this.store.effectiveSettings(PERF57_SETTINGS_KEY, PERF57_DEFAULTS,
      typeof b.body.project === 'string' ? b.body.project : null);
    try {
      return { op: b.op, result: await runPerf57(this.store, ctx, b.op, b.body, settings) };
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      throw new ProblemException(422, 'validation_failed', { detail: e instanceof Error ? e.message : 'The request is not valid.' });
    }
  }
}
