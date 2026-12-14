import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../../access/access.service';
import type { AuthContext } from '../../auth/auth.types';
import { ProblemException } from '../../common/problem';
import { parse } from '../../common/zod';
import { DbService } from '../../db/db.service';
import { Plc22Store, plc22Module, rejectForgedScope } from './persisted';
import { PLC22_OPS, runPlc22 } from './creation22.dispatch';
import { INITIATION_ENTRY_POINTS, INITIATION_FORM_ROUTE, INITIATION_LOCKED,
  INITIATION_OPS, INITIATION_REQUIREMENTS, INITIATION_ROLE_MATRIX,
  INITIATION_SETTINGS_DEFAULTS } from './project-initiation';

export const PLC22_ITEMS = ["PLC-041", "PLC-042", "PLC-043", "PLC-044", "PLC-045", "PLC-046", "PLC-047", "PLC-048", "PLC-049", "PLC-050", "PLC-051", "PLC-052", "PLC-053", "PLC-054", "PLC-055", "PLC-056", "PLC-057", "PLC-058", "PLC-059", "PLC-060", "PLC-061", "PLC-062"] as const;
export const PLC22_SETTINGS_KEY = 'plc22.creation';
export const PLC22_DEFAULTS: Record<string, unknown> = { ...INITIATION_SETTINGS_DEFAULTS, autoApproveDefault: false, intakeGateMandatory: true, draftExcludedFromExecution: true, settingsLevels: ['system','organization','portfolio','project-type','project','stage','package','record-type'], lockedHigherCannotRelax: true, dangerousCapabilitiesDefaultOn: false, evidenceMaxAgeDays: 365, sensitiveMaskByDefault: true };
export const PLC22_OUT_OF_SCOPE = ['acceptance of a request is never project approval or activation','the creator never approves their own submission and there is no default auto-approval','an approved but inactive project stays outside execution','history is never deleted on suspend, cancel or reopen','a locked higher setting is never relaxed from a lower level','no silent third choice and no retroactive effect on a material setting change','expired or stale evidence is never accepted','sensitive fields stay masked without classification permission on every surface','AI/Ask proposes an initiation draft only and never submits, approves or activates','Steering Committee decisions are taken on the existing gate/quorum engine, never a parallel calculator','Brief, Charter and PID are generated views over the frozen version, never edited in place'] as const;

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
 * Persisted plc-creation22 surface for PLC-041..PLC-062: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class PlcCreation22Service implements OnModuleInit, OnModuleDestroy {
  private readonly store: Plc22Store;
  private timer: NodeJS.Timeout | undefined;
  constructor(private readonly db: DbService, private readonly access: AccessService) {
    this.store = new Plc22Store(db, access);
  }
  onModuleInit(): void {
    if (process.env.PLC22_TICK_DISABLED === '1' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => { void this.store.backgroundTick().catch(() => undefined); }, 5 * 60_000);
    this.timer.unref?.();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }

  private ctx(auth: AuthContext) { return this.store.context(auth, [...PLC22_ITEMS]); }
  private item(item: string): string {
    if (!(PLC22_ITEMS as readonly string[]).includes(item)) {
      throw new ProblemException(422, 'validation_failed', { detail: `item ${item} is not part of the plc-creation22 surface` });
    }
    return item;
  }

  async surface(auth: AuthContext, project?: string) {
    const ctx = await this.ctx(auth);
    const resolved = await this.store.settings(PLC22_SETTINGS_KEY, project ?? null);
    const settings = await this.store.effectiveSettings(PLC22_SETTINGS_KEY, PLC22_DEFAULTS, project ?? null);
    return {
      group: 'creation22', route: 'pmo/plc-creation', settingsKey: PLC22_SETTINGS_KEY,
      items: PLC22_ITEMS.map((item) => ({ item, module: plc22Module(item),
        grants: ctx.grants.filter((x) => x.startsWith(`${plc22Module(item)}.`) || x.startsWith('deliverables.')) })),
      scope: { user_id: ctx.scope.user_id, roles: ctx.scope.roles, regions: ctx.scope.regions, is_admin: ctx.scope.is_admin },
      grants: ctx.grants, settings, settingsLayers: resolved.layers ?? [],
      settingsScopes: ['global', 'tenant', 'project', 'role', 'user'],
      operations: [...PLC22_OPS, ...INITIATION_OPS], outOfScope: PLC22_OUT_OF_SCOPE,
      initiation: { formRoute: INITIATION_FORM_ROUTE,
        entryPoints: INITIATION_ENTRY_POINTS,
        requirements: INITIATION_REQUIREMENTS,
        roleMatrix: INITIATION_ROLE_MATRIX, locked: INITIATION_LOCKED },
    };
  }

  async getSettings(auth: AuthContext, project?: string) {
    await this.ctx(auth);
    return { key: PLC22_SETTINGS_KEY,
      resolved: await this.store.settings(PLC22_SETTINGS_KEY, project ?? null),
      effective: await this.store.effectiveSettings(PLC22_SETTINGS_KEY, PLC22_DEFAULTS, project ?? null) };
  }
  async saveSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsSave, raw);
    return this.store.saveSettings(b.scope, b.scopeId, PLC22_SETTINGS_KEY, b.value, b.reason);
  }
  async rollbackSettings(auth: AuthContext, raw: unknown) {
    await this.ctx(auth);
    const b = parse(settingsRollback, raw);
    return this.store.rollbackSettings(b.scope, b.scopeId, PLC22_SETTINGS_KEY, b.toVersion, b.reason);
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
    const settings = await this.store.effectiveSettings(PLC22_SETTINGS_KEY, PLC22_DEFAULTS,
      typeof b.body.project === 'string' ? b.body.project : null);
    try {
      return { op: b.op, result: await runPlc22(this.store, ctx, b.op, b.body, settings) };
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      throw new ProblemException(422, 'validation_failed', { detail: e instanceof Error ? e.message : 'The request is not valid.' });
    }
  }
}
