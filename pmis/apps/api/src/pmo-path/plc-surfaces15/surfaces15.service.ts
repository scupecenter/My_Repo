import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../../access/access.service';
import type { AuthContext } from '../../auth/auth.types';
import { ProblemException } from '../../common/problem';
import { parse } from '../../common/zod';
import { DbService } from '../../db/db.service';
import { Plc15Store, plc15Module, rejectForgedScope } from './persisted';
import { PLC15_OPS, runPlc15 } from './surfaces15.dispatch';

export const PLC15_ITEMS = ["PLATREV-01", "PLATREV-02", "PLATREV-03", "PLATREV-05", "AI-01.01", "AI-01.02", "AI-01.03", "AI-01.04", "AI-01.06", "AI-01.07", "AI-01.08", "AI-01.09", "AI-01.10", "AI-04.01", "AI-04.02", "AI-04.03", "AI-04.05", "AI-04.06", "AI-04.07", "AI-12.01", "AI-12.02", "AI-12.03", "AI-12.04", "AI-12.05", "SYS-01", "SYS-02", "SYS-04", "SYS-05", "SYS-06", "SYS-07", "SYS-08", "SYS-10", "SYS-11", "SYS-12", "SYS-13", "SEC-01", "SEC-02", "SEC-03", "SEC-04", "SEC-05", "SEC-07", "SEC-08", "SEC-09", "SEC-10", "SEC-11", "SEC-12", "SURF-03", "SURF-04", "SURF-05", "SURF-06", "SURF-07", "SURF-08"] as const;
export const PLC15_SETTINGS_KEY = 'plc15.surfaces';
export const PLC15_DEFAULTS: Record<string, unknown> = { retentionDays: 3650, shareLinkMaxHours: 72, offlineDraftMaxHours: 168, metricsExcludeDrafts: true, webhookExternalWrite: false, mobileOfflineDraftOnly: true, settingsPrecedence: ['global','tenant','project','role','user'], lockedHigherCannotRelax: true };
export const PLC15_OUT_OF_SCOPE = ['membership never grants gate approval','offline mobile never approves, activates, publishes or decides a gate','a local draft is never sent silently on reconnect','a failed sync item never announces batch success','drafts never enter operational portfolio metrics','no external write in the first release; webhook replay has no duplicate effect','a legal hold blocks destruction even when approved','AI/Ask context is a reference, never a parallel copy of the truth'] as const;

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
 * Persisted plc-surfaces15 surface for AI-01.05, AI-04.04, AI-11.01, AI-13.04, AI-13.05, SYS-03, SEC-06: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class PlcSurfaces15Service implements OnModuleInit, OnModuleDestroy {
  private readonly store: Plc15Store;
  private timer: NodeJS.Timeout | undefined;
  constructor(private readonly db: DbService, private readonly access: AccessService) {
    this.store = new Plc15Store(db, access);
  }
  onModuleInit(): void {
    if (process.env.PLC15_TICK_DISABLED === '1' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => { void this.store.backgroundTick().catch(() => undefined); }, 5 * 60_000);
    this.timer.unref?.();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }

  private ctx(auth: AuthContext) { return this.store.context(auth, [...PLC15_ITEMS]); }
  private item(item: string): string {
    if (!(PLC15_ITEMS as readonly string[]).includes(item)) {
      throw new ProblemException(422, 'validation_failed', { detail: `item ${item} is not part of the plc-surfaces15 surface` });
    }
    return item;
  }

  async surface(auth: AuthContext, project?: string) {
    const ctx = await this.ctx(auth);
    const resolved = await this.store.settings(PLC15_SETTINGS_KEY, project ?? null);
    const settings = await this.store.effectiveSettings(PLC15_SETTINGS_KEY, PLC15_DEFAULTS, project ?? null);
    return {
      group: 'surfaces15', route: 'pmo/plc-surfaces', settingsKey: PLC15_SETTINGS_KEY,
      items: PLC15_ITEMS.map((item) => ({ item, module: plc15Module(item),
        grants: ctx.grants.filter((x) => x.startsWith(`${plc15Module(item)}.`) || x.startsWith('deliverables.')) })),
      scope: { user_id: ctx.scope.user_id, roles: ctx.scope.roles, regions: ctx.scope.regions, is_admin: ctx.scope.is_admin },
      grants: ctx.grants, settings, settingsLayers: resolved.layers ?? [],
      settingsScopes: ['global', 'tenant', 'project', 'role', 'user'],
      operations: PLC15_OPS, outOfScope: PLC15_OUT_OF_SCOPE,
    };
  }

  async getSettings(auth: AuthContext, project?: string) {
    await this.ctx(auth);
    return { key: PLC15_SETTINGS_KEY,
      resolved: await this.store.settings(PLC15_SETTINGS_KEY, project ?? null),
      effective: await this.store.effectiveSettings(PLC15_SETTINGS_KEY, PLC15_DEFAULTS, project ?? null) };
  }
  async saveSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsSave, raw);
    return this.store.saveSettings(b.scope, b.scopeId, PLC15_SETTINGS_KEY, b.value, b.reason);
  }
  async rollbackSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsRollback, raw);
    return this.store.rollbackSettings(b.scope, b.scopeId, PLC15_SETTINGS_KEY, b.toVersion, b.reason);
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
    if (!ctx.scope.is_admin && !ctx.grants.includes('deliverables.edit')) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'You need edit on deliverables to run the trigger tick.' });
    }
    return this.store.tick();
  }

  async run(auth: AuthContext, raw: unknown) {
    const ctx = await this.ctx(auth);
    const b = parse(runBody, raw);
    rejectForgedScope(b.body);
    const settings = await this.store.effectiveSettings(PLC15_SETTINGS_KEY, PLC15_DEFAULTS,
      typeof b.body.project === 'string' ? b.body.project : null);
    try {
      return { op: b.op, result: await runPlc15(this.store, ctx, b.op, b.body, settings) };
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      throw new ProblemException(422, 'validation_failed', { detail: e instanceof Error ? e.message : 'The request is not valid.' });
    }
  }
}
