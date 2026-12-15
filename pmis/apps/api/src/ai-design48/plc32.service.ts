import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { Ai48Store, ai48Module, rejectForgedScope } from './persisted';
import { PLC32_OPS, runPlc32 } from './plc32.dispatch';

export const PLC32_ITEMS = ["PLC-074", "PLC-075", "PLC-076", "PLC-077", "PLC-078", "PLC-079", "PLC-080", "PLC-081", "PLC-082", "PLC-083", "PLC-084", "PLC-085", "PLC-086", "PLC-087", "PLC-088", "PLC-089", "PLC-090", "PLC-091", "PLC-092", "PLC-093", "PLC-094", "PLC-095", "PLC-096", "PLC-097", "PLC-098", "PLC-099", "PLC-100", "PLC-101", "PLC-102", "PLC-103", "PLC-104", "PLC-105"] as const;
export const PLC32_SETTINGS_KEY = 'ai48.plc32';
export const PLC32_DEFAULTS: Record<string, unknown> = { enabled: true, maxCausalDepth: 5, coalesceWindowMinutes: 15, notificationOnce: true, retry: { baseSeconds: 30, maxAttempts: 5, deadLetter: true }, hysteresis: { enterPercent: 100, exitPercent: 90 }, lowRiskAutoEnabled: false, ai: { twoKey: true, internalDraftOnly: true, costLimitPerRun: 0, noTrainingOnCustomerData: true, killSwitch: false }, rateLimits: { perProject: 1000, perUser: 200, perRule: 500 }, emergencyStop: { system: false, project: false, type: false, rule: false }, channels: { web: true, connect: true, mobile: true, email: true, sms: false, whatsapp: false }, hierarchy: ['global', 'tenant', 'project', 'role', 'user'] };
export const PLC32_OUT_OF_SCOPE = ['a report definition is not a run and search hides unauthorised rows before counting','one notification per recipient, root event, channel and template; escalation is a new event after SLA only','audit is append-only; a posted finance entry is reversed, never deleted; legal hold blocks deletion','AI proposes only with a source per claim, applies to an internal draft with two keys and authorised acknowledgement, and never approves or activates','approval never activates and expiry is never approval or execution','no external write, no silent baseline change, no silent decision, no partial stage/gate transition','a critical NCR blocks the gate and a version conflict stops the write over a human edit','an emergency stop is fully audited with rollback, compensation and saga for partial failure'] as const;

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
 * Persisted plc32 surface for PLC-074..PLC-105 (relations, triggers, full automation): stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Plc32Service implements OnModuleInit, OnModuleDestroy {
  private readonly store: Ai48Store;
  private timer: NodeJS.Timeout | undefined;
  constructor(private readonly db: DbService, private readonly access: AccessService) {
    this.store = new Ai48Store(db, access);
  }
  onModuleInit(): void {
    if (process.env.AI48_TICK_DISABLED === '1' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => { void this.store.backgroundTick().catch(() => undefined); }, 5 * 60_000);
    this.timer.unref?.();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }

  private ctx(auth: AuthContext) { return this.store.context(auth, [...PLC32_ITEMS]); }
  private item(item: string): string {
    if (!(PLC32_ITEMS as readonly string[]).includes(item)) {
      throw new ProblemException(422, 'validation_failed', { detail: `item ${item} is not part of the plc32 surface` });
    }
    return item;
  }

  async surface(auth: AuthContext, project?: string) {
    const ctx = await this.ctx(auth);
    const resolved = await this.store.settings(PLC32_SETTINGS_KEY, project ?? null);
    const settings = await this.store.effectiveSettings(PLC32_SETTINGS_KEY, PLC32_DEFAULTS, project ?? null);
    return {
      group: 'plc32', route: 'pmo/plc-automation', settingsKey: PLC32_SETTINGS_KEY,
      items: PLC32_ITEMS.map((item) => ({ item, module: ai48Module(item),
        grants: ctx.grants.filter((x) => x.startsWith(`${ai48Module(item)}.`) || x.startsWith('ai.')) })),
      scope: { user_id: ctx.scope.user_id, roles: ctx.scope.roles, regions: ctx.scope.regions, is_admin: ctx.scope.is_admin },
      grants: ctx.grants, settings, settingsLayers: resolved.layers ?? [],
      settingsScopes: ['global', 'tenant', 'project', 'role', 'user'],
      operations: PLC32_OPS, outOfScope: PLC32_OUT_OF_SCOPE,
    };
  }

  async getSettings(auth: AuthContext, project?: string) {
    await this.ctx(auth);
    return { key: PLC32_SETTINGS_KEY,
      resolved: await this.store.settings(PLC32_SETTINGS_KEY, project ?? null),
      effective: await this.store.effectiveSettings(PLC32_SETTINGS_KEY, PLC32_DEFAULTS, project ?? null) };
  }
  async saveSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsSave, raw);
    return this.store.saveSettings(b.scope, b.scopeId, PLC32_SETTINGS_KEY, b.value, b.reason);
  }
  async rollbackSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsRollback, raw);
    return this.store.rollbackSettings(b.scope, b.scopeId, PLC32_SETTINGS_KEY, b.toVersion, b.reason);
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
    const settings = await this.store.effectiveSettings(PLC32_SETTINGS_KEY, PLC32_DEFAULTS,
      typeof b.body.project === 'string' ? b.body.project : null);
    try {
      return { op: b.op, result: await runPlc32(this.store, ctx, b.op, b.body, settings) };
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      throw new ProblemException(422, 'validation_failed', { detail: e instanceof Error ? e.message : 'The request is not valid.' });
    }
  }
}
