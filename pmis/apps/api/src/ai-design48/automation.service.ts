import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { Ai48Store, backgroundJobsAllowed, claimBackgroundTick, rejectForgedScope, releaseBackgroundTick } from './persisted';
import { AI_AUTOMATION_OPS_DEFAULTS, BACKGROUND_SERVICES } from '../automation-ops/ai-automation-ops.rules';
import { AUTOMATION_OPS, runAutomation } from './automation.dispatch';
import { AI_GOVERNANCE_LAYER } from './governance-layer';

const AUTOMATION_ITEMS = ["AI-05.01", "AI-05.02", "AI-05.05", "AI-05.09", "AI-05.11", "SYS-09", "INT-05", "SURF-01", "SURF-02", "AI-05.03", "AI-05.04", "AI-05.06", "AI-05.07", "AI-05.08", "AI-05.10", "PLATREV-28", "APPROVED-05", "APPROVED-06"] as const;
const AUTOMATION_SETTINGS_KEY = 'ai48.automation';
const AUTOMATION_DEFAULTS: Record<string, unknown> = { enabled: true, defaultMode: 'simulate', maxActionsPerRun: 20, requireApprovalAbove: 5, dlqAfterAttempts: 5, tickMinutes: 5, maxRunsPerHour: 60, maxRunsPerDay: 500, runTimeoutSeconds: 300, opsMode: 'consult-only', highImpactGate: true, exceptionMaxScope: 'single-action-kind', stuckSlaMinutes: 120, schedulerRegistry: 'job_registry', settingsChangedIntoAutomation: true };
const AUTOMATION_OUT_OF_SCOPE = ["does not run unregistered tools", "automatic mode stays inside approved bounds", "a stopped plan reports what still needs rollback", "never signs, pays, sends externally or deletes (AI-05.10)", "data edits only via the AI-03.16 governed write", "high-impact actions gate in every mode (AI-05.04)", "duplicate pmo_ticks registry is refused (APPROVED-05)"] as const;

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
 * Persisted automation surface for AI-05.01, AI-05.02, AI-05.05, AI-05.09, AI-05.11, SYS-09, INT-05, SURF-01, SURF-02: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Design48AutomationService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(Design48AutomationService.name);
  private readonly store: Ai48Store;
  private timer: NodeJS.Timeout | undefined;
  constructor(door: DbDoorService, private readonly access: AccessService) {
    this.store = new Ai48Store(door.underlyingDb(), access);
  }
  onModuleInit(): void {
    if (process.env.AI48_TICK_DISABLED === '1' || process.env.NODE_ENV === 'test') return;
    // TEST2-20261218-29 (P02): same tick, same single owner and process gates as the surfaces.
    if (!backgroundJobsAllowed()) return;
    if (!claimBackgroundTick(`${this.store.tickKey()}:AI48_TICK_DISABLED`)) return;
    this.timer = setInterval(() => {
      void this.store.backgroundTick().catch((e: unknown) =>
        this.log.warn(`automation background tick failed: ${e instanceof Error ? e.message : 'unknown error'}`));
    }, 5 * 60_000);
    this.timer.unref?.();
  }
  onModuleDestroy(): void {
    if (this.timer) { clearInterval(this.timer); releaseBackgroundTick(`${this.store.tickKey()}:AI48_TICK_DISABLED`); }
  }

  private ctx(auth: AuthContext) { return this.store.context(auth, [...AUTOMATION_ITEMS]); }
  private item(item: string): string {
    if (!(AUTOMATION_ITEMS as readonly string[]).includes(item)) {
      throw new ProblemException(422, 'validation_failed', { detail: `item ${item} is not part of the automation surface` });
    }
    return item;
  }

  async surface(auth: AuthContext, project?: string) {
    const ctx = await this.ctx(auth);
    const resolved = await this.store.settings(AUTOMATION_SETTINGS_KEY, project ?? null);
    const settings = await this.store.effectiveSettings(AUTOMATION_SETTINGS_KEY, AUTOMATION_DEFAULTS, project ?? null);
    return {
      group: 'automation', route: 'ai/design48/automation', settingsKey: AUTOMATION_SETTINGS_KEY,
      items: AUTOMATION_ITEMS.map((item) => ({ item, module: this.store.moduleOf(item),
        grants: ctx.grants.filter((x) => x.startsWith(`${this.store.moduleOf(item)}.`) || x.startsWith('ai.')) })),
      scope: { user_id: ctx.scope.user_id, roles: ctx.scope.roles, regions: ctx.scope.regions, is_admin: ctx.scope.is_admin },
      grants: ctx.grants, settings, settingsLayers: resolved.layers ?? [],
      settingsScopes: ['global', 'tenant', 'project', 'role', 'user'],
      operations: AUTOMATION_OPS, outOfScope: AUTOMATION_OUT_OF_SCOPE, decisionLayer: AI_GOVERNANCE_LAYER,
      automationOps: { defaults: AI_AUTOMATION_OPS_DEFAULTS, backgroundServices: BACKGROUND_SERVICES },
    };
  }

  async getSettings(auth: AuthContext, project?: string) {
    await this.ctx(auth);
    return { key: AUTOMATION_SETTINGS_KEY,
      resolved: await this.store.settings(AUTOMATION_SETTINGS_KEY, project ?? null),
      effective: await this.store.effectiveSettings(AUTOMATION_SETTINGS_KEY, AUTOMATION_DEFAULTS, project ?? null) };
  }
  async saveSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsSave, raw);
    return this.store.saveSettings(b.scope, b.scopeId, AUTOMATION_SETTINGS_KEY, b.value, b.reason);
  }
  async rollbackSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsRollback, raw);
    return this.store.rollbackSettings(b.scope, b.scopeId, AUTOMATION_SETTINGS_KEY, b.toVersion, b.reason);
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
    const settings = await this.store.effectiveSettings(AUTOMATION_SETTINGS_KEY, AUTOMATION_DEFAULTS,
      typeof b.body.project === 'string' ? b.body.project : null);
    try {
      return { op: b.op, result: await runAutomation(this.store, ctx, b.op, b.body, settings) };
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      throw new ProblemException(422, 'validation_failed', { detail: e instanceof Error ? e.message : 'The request is not valid.' });
    }
  }
}
