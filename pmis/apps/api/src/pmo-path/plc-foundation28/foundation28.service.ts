import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../../access/access.service';
import type { AuthContext } from '../../auth/auth.types';
import { ProblemException } from '../../common/problem';
import { parse } from '../../common/zod';
import { DbService } from '../../db/db.service';
import { Plc28Store, plc28Module, rejectForgedScope } from './persisted';
import { PLC28_OPS, runPlc28 } from './foundation28.dispatch';

export const PLC28_ITEMS = ["PLC-001", "PLC-002", "PLC-003", "PLC-004", "PLC-005", "PLC-006", "PLC-007", "PLC-008", "PLC-009", "PLC-010", "PLC-011", "PLC-012", "PLC-013", "PLC-014", "PLC-015", "PLC-016", "PLC-017", "PLC-018", "PLC-019", "PLC-020", "PLC-021", "PLC-022", "PLC-023", "PLC-024", "PLC-025", "PLC-026", "PLC-027", "PLC-028"] as const;
export const PLC28_SETTINGS_KEY = 'plc28.foundation';
export const PLC28_DEFAULTS: Record<string, unknown> = { enabled: true, quorumFloor: 2, toleranceFloor: 0, gateDeadlineHours: 72, conditionalPassMaxDays: 30, exceptionMaxDays: 30, overlapAllowed: true, repeatAllowed: true, skipOptionalOnly: true, silenceIsApproval: false, settingsPrecedence: ['global','tenant','project','role','user'], lockedHigherCannotRelax: true, trace: { enabled: true, requireApprovedRequirement: true, requireStageGateWbsTask: true, requireVerifiedEvidence: true, requireAcceptanceDecision: true, evidenceReReviewDays: 14, handoverRequiresOperationsOwner: true, closureRequiresBenefitsFollowUp: true, charterGeneratedOnly: true, notificationChannels: ['in_app','email'], mobileEvidenceCapture: true, aiAskReadOnlyProposal: true } };
export const PLC28_OUT_OF_SCOPE = ['no parallel engine and no second decision calculator','no compliance or certification claim for PMI/PMBOK or PRINCE2','operational go-live never substitutes for technical acceptance','a published template is never edited in place','copy/import/export never publishes or activates automatically','a mandatory stage, gate or evidence item is never deleted from the project copy','silence and deadline expiry are never approval','no exception covers safety, mandatory technical acceptance or separation of duties','a gate effect is compensated by a new decision, never by deleting a decision','a mandatory milestone is never verified by its executor alone','older-version evidence or acceptance never counts for a new requirement version','the generated charter is never edited in place; change request then regenerate'] as const;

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
 * Persisted plc-foundation28 surface for AI-01.05, AI-04.04, AI-11.01, AI-13.04, AI-13.05, SYS-03, SEC-06: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class PlcFoundation28Service implements OnModuleInit, OnModuleDestroy {
  private readonly store: Plc28Store;
  private timer: NodeJS.Timeout | undefined;
  constructor(private readonly db: DbService, private readonly access: AccessService) {
    this.store = new Plc28Store(db, access);
  }
  onModuleInit(): void {
    if (process.env.PLC28_TICK_DISABLED === '1' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => { void this.store.backgroundTick().catch(() => undefined); }, 5 * 60_000);
    this.timer.unref?.();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }

  private ctx(auth: AuthContext) { return this.store.context(auth, [...PLC28_ITEMS]); }
  private item(item: string): string {
    if (!(PLC28_ITEMS as readonly string[]).includes(item)) {
      throw new ProblemException(422, 'validation_failed', { detail: `item ${item} is not part of the plc-foundation28 surface` });
    }
    return item;
  }

  async surface(auth: AuthContext, project?: string) {
    const ctx = await this.ctx(auth);
    const resolved = await this.store.settings(PLC28_SETTINGS_KEY, project ?? null);
    const settings = await this.store.effectiveSettings(PLC28_SETTINGS_KEY, PLC28_DEFAULTS, project ?? null);
    return {
      group: 'foundation28', route: 'pmo/plc-foundation', settingsKey: PLC28_SETTINGS_KEY,
      items: PLC28_ITEMS.map((item) => ({ item, module: plc28Module(item),
        grants: ctx.grants.filter((x) => x.startsWith(`${plc28Module(item)}.`) || x.startsWith('deliverables.')) })),
      scope: { user_id: ctx.scope.user_id, roles: ctx.scope.roles, regions: ctx.scope.regions, is_admin: ctx.scope.is_admin },
      grants: ctx.grants, settings, settingsLayers: resolved.layers ?? [],
      settingsScopes: ['global', 'tenant', 'project', 'role', 'user'],
      operations: PLC28_OPS, outOfScope: PLC28_OUT_OF_SCOPE,
    };
  }

  async getSettings(auth: AuthContext, project?: string) {
    await this.ctx(auth);
    return { key: PLC28_SETTINGS_KEY,
      resolved: await this.store.settings(PLC28_SETTINGS_KEY, project ?? null),
      effective: await this.store.effectiveSettings(PLC28_SETTINGS_KEY, PLC28_DEFAULTS, project ?? null) };
  }
  async saveSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsSave, raw);
    return this.store.saveSettings(b.scope, b.scopeId, PLC28_SETTINGS_KEY, b.value, b.reason);
  }
  async rollbackSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsRollback, raw);
    return this.store.rollbackSettings(b.scope, b.scopeId, PLC28_SETTINGS_KEY, b.toVersion, b.reason);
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
    const settings = await this.store.effectiveSettings(PLC28_SETTINGS_KEY, PLC28_DEFAULTS,
      typeof b.body.project === 'string' ? b.body.project : null);
    try {
      return { op: b.op, result: await runPlc28(this.store, ctx, b.op, b.body, settings) };
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      throw new ProblemException(422, 'validation_failed', { detail: e instanceof Error ? e.message : 'The request is not valid.' });
    }
  }
}
