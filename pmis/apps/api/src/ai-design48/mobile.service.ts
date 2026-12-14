import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { Ai48Store, ai48Module, rejectForgedScope } from './persisted';
import { MOBILE_OPS, runMobile } from './mobile.dispatch';

export const MOBILE_ITEMS = ["MOB-01", "MOB-02", "MOB-03", "MOB-04", "MOB-05", "MOB-06", "MOB-07", "MOB-08", "MOB-09", "MOB-10", "MOB-11", "MOB-12", "MOB-14", "MOB-15", "MOB-16", "MOB-17", "MOB-18", "SURF-09", "AI-14.01", "AI-14.02", "AI-14.03", "AI-14.04", "AI-14.05", "AI-14.07", "AI-14.08", "AI-14.09", "AI-14.10"] as const;
export const MOBILE_SETTINGS_KEY = 'ai48.mobile';
export const MOBILE_DEFAULTS: Record<string, unknown> = { appLock: true, biometric: true, sessionMinutes: 480, offlineMaxDrafts: 100, quietHours: { from: '22:00', to: '07:00' }, lockScreenSensitive: false, voiceEnabled: true, voiceConfidenceThreshold: 0.7, voiceConfirmPhrase: 'confirm',
  voiceDialects: ['ar-LY', 'ar-EG', 'ar-SA', 'ar-MSA', 'en'], voiceNoiseWarnDb: 70, voiceRate: 1,
  voiceRawRetentionDays: 0, voiceProvider: 'local', voiceHighlySensitiveLocalOnly: true,
  voiceSurfaces: ['ask', 'report-center', 'record', 'connect', 'mobile'],
  quickAccessEntry: 'bottom-nav', quickAccessHideable: true, dataSaver: false,
  deviceMaxBytes: 50000000, deviceMaxItems: 500, deviceExpiryDays: 30, allowHighlySensitiveLocal: false,
  recordQcRequiredFields: ['title'], reportShareRoles: [],
  mobileCapabilities: ['ask', 'voice', 'camera', 'location', 'microphone', 'offline', 'notifications'],
  language: 'ar', dialect: 'ar-LY' };
export const MOBILE_OUT_OF_SCOPE = ["mobile writes are diffs that need approval", "no device wipe without a second approval", "no acceptance by emulator alone for MOB-18", "no hidden listening and no always-on wake word", "voice writes need explicit confirmation and the normal approval gate", "highly-sensitive voice is local-only or denied"] as const;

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
 * Persisted mobile surface for MOB-02, MOB-04, MOB-09, MOB-10, MOB-11, MOB-16, MOB-18, SURF-09: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Design48MobileService implements OnModuleInit, OnModuleDestroy {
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

  private ctx(auth: AuthContext) { return this.store.context(auth, [...MOBILE_ITEMS]); }
  private item(item: string): string {
    if (!(MOBILE_ITEMS as readonly string[]).includes(item)) {
      throw new ProblemException(422, 'validation_failed', { detail: `item ${item} is not part of the mobile surface` });
    }
    return item;
  }

  async surface(auth: AuthContext, project?: string) {
    const ctx = await this.ctx(auth);
    const resolved = await this.store.settings(MOBILE_SETTINGS_KEY, project ?? null);
    const settings = await this.store.effectiveSettings(MOBILE_SETTINGS_KEY, MOBILE_DEFAULTS, project ?? null);
    return {
      group: 'mobile', route: 'ai/design48/mobile', settingsKey: MOBILE_SETTINGS_KEY,
      items: MOBILE_ITEMS.map((item) => ({ item, module: ai48Module(item),
        grants: ctx.grants.filter((x) => x.startsWith(`${ai48Module(item)}.`) || x.startsWith('ai.')) })),
      scope: { user_id: ctx.scope.user_id, roles: ctx.scope.roles, regions: ctx.scope.regions, is_admin: ctx.scope.is_admin },
      grants: ctx.grants, settings, settingsLayers: resolved.layers ?? [],
      settingsScopes: ['global', 'tenant', 'project', 'role', 'user'],
      operations: MOBILE_OPS, outOfScope: MOBILE_OUT_OF_SCOPE,
    };
  }

  async getSettings(auth: AuthContext, project?: string) {
    await this.ctx(auth);
    return { key: MOBILE_SETTINGS_KEY,
      resolved: await this.store.settings(MOBILE_SETTINGS_KEY, project ?? null),
      effective: await this.store.effectiveSettings(MOBILE_SETTINGS_KEY, MOBILE_DEFAULTS, project ?? null) };
  }
  async saveSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsSave, raw);
    return this.store.saveSettings(b.scope, b.scopeId, MOBILE_SETTINGS_KEY, b.value, b.reason);
  }
  async rollbackSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsRollback, raw);
    return this.store.rollbackSettings(b.scope, b.scopeId, MOBILE_SETTINGS_KEY, b.toVersion, b.reason);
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
    const settings = await this.store.effectiveSettings(MOBILE_SETTINGS_KEY, MOBILE_DEFAULTS,
      typeof b.body.project === 'string' ? b.body.project : null);
    try {
      return { op: b.op, result: await runMobile(this.store, ctx, b.op, b.body, settings) };
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      throw new ProblemException(422, 'validation_failed', { detail: e instanceof Error ? e.message : 'The request is not valid.' });
    }
  }
}
