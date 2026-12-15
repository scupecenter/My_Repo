import { Prisma } from '../../generated/prisma/client';
import type { AccessService, DbAction } from '../../access/access.service';
import type { AuthContext } from '../../auth/auth.types';
import { ProblemException } from '../../common/problem';
import type { DbService } from '../../db/db.service';
import { beginContext } from '../../common/session-context';

/**
 * Persisted plc-foundation28 core (replaces the constants/JSON slice): hierarchical
 * stored settings (global -> tenant -> project -> role -> user), scoped records
 * with links/events/audit, a notification outbox with DLQ and a background
 * trigger tick. Scope and permissions are always server-derived: the actor,
 * role assignments and regions come from the database doors, and every write
 * is checked against the real permission grid (module.action). A request body
 * carrying scope/permissions/tenant/user fields is rejected by strict schemas
 * in the dispatch layer and never trusted here.
 */
export interface Plc28Scope { user_id: string; roles: string[]; regions: number[] | null; is_admin: boolean }
export interface Plc28Record {
  id: string; item_code: string; kind: string; owner_id: string; project_code: string | null;
  region_id: number | null; status: string; title: string; payload: Record<string, unknown>;
  links: Array<Record<string, unknown>>; version: number; due_at: string | null;
  created_at: string; updated_at: string;
}
export interface Plc28Field { name: string; label_en: string; label_ar: string; type: 'text' | 'textarea' | 'number' | 'boolean' | 'select'; options?: string[] }
export interface Plc28Op { op: string; item: string; write: boolean; fields: Plc28Field[] }
export interface Plc28Ctx { auth: AuthContext; scope: Plc28Scope; grants: string[] }

export const PLC28_ITEM_MODULE: Record<string, string> = {
  "PLC-001": "templates",
  "PLC-002": "templates",
  "PLC-003": "templates",
  "PLC-004": "templates",
  "PLC-005": "acceptance_tests",
  "PLC-006": "templates",
  "PLC-007": "templates",
  "PLC-008": "templates",
  "PLC-009": "templates",
  "PLC-010": "deliverables",
  "PLC-011": "deliverables",
  "PLC-012": "admin.settings",
  "PLC-013": "approvals",
  "PLC-014": "approvals",
  "PLC-015": "change_control",
  "PLC-016": "deliverables",
  "PLC-017": "deliverables",
  "PLC-018": "deliverables",
  "PLC-019": "deliverables",
  "PLC-020": "deliverables",
  "PLC-021": "approvals",
  "PLC-022": "approvals",
  "PLC-023": "approvals",
  "PLC-024": "risks",
  "PLC-025": "change_control",
  "PLC-026": "approvals",
  "PLC-027": "deliverables",
  "PLC-028": "acceptance_tests"
};
export const plc28Module = (item: string): string => PLC28_ITEM_MODULE[item] ?? 'deliverables';

const ACTIONS: DbAction[] = ['view', 'create', 'edit', 'delete', 'approve', 'export', 'view_audit', 'administer'];

export class Plc28Store {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
    return rows[0]!.r;
  }

  /** Server scope + the caller's real grid grants for the modules of these items. */
  async context(auth: AuthContext, items: string[]): Promise<Plc28Ctx> {
    const scope = await this.one<Plc28Scope>(Prisma.sql`SELECT plc28_scope() AS r`);
    const modules = [...new Set(['deliverables', 'admin.settings', ...items.map(plc28Module)])];
    const grants: string[] = [];
    for (const m of modules) {
      for (const a of ACTIONS) {
        if (await this.access.hasGrant(auth, m, a)) grants.push(`${m}.${a}`);
      }
    }
    return { auth, scope, grants };
  }

  require(ctx: Plc28Ctx, item: string, action: DbAction): void {
    const module_ = plc28Module(item);
    if (ctx.grants.includes(`${module_}.${action}`) || ctx.grants.includes(`deliverables.${action}`) || ctx.scope.is_admin) return;
    throw new ProblemException(403, 'action_forbidden', { detail: `You need ${action} on ${module_} (or deliverables) for ${item}.` });
  }

  async settings(key: string, project?: string | null): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT plc28_settings_resolve(${key}::text, ${project ?? null}::text) AS r`);
  }

  /** Effective settings object: stored layers merged global -> user over the code defaults. */
  async effectiveSettings<T extends Record<string, unknown>>(key: string, defaults: T, project?: string | null): Promise<T> {
    const resolved = await this.settings(key, project);
    const layers = (resolved.layers as Array<{ value: Record<string, unknown> }> | undefined) ?? [];
    let out: Record<string, unknown> = { ...defaults };
    for (const layer of layers) out = { ...out, ...(layer.value ?? {}) };
    return out as T;
  }

  async saveSettings(scope: string, scopeId: string, key: string, value: unknown, reason: string): Promise<unknown> {
    return this.one(Prisma.sql`SELECT plc28_settings_save(${scope}::text, ${scopeId}::text, ${key}::text, ${JSON.stringify(value)}::jsonb, ${reason}::text) AS r`);
  }

  async rollbackSettings(scope: string, scopeId: string, key: string, toVersion: number, reason: string): Promise<unknown> {
    return this.one(Prisma.sql`SELECT plc28_settings_rollback(${scope}::text, ${scopeId}::text, ${key}::text, ${toVersion}::int, ${reason}::text) AS r`);
  }

  async saveRecord(input: {
    item: string; kind: string; id?: string | null; title?: string; payload?: Record<string, unknown>;
    links?: Array<Record<string, unknown>>; project?: string | null; region?: number | null;
    status?: string; idempotencyKey?: string | null; dueAt?: string | null;
  }): Promise<Plc28Record> {
    return this.one(Prisma.sql`SELECT plc28_record_save(${input.item}::text, ${input.kind}::text, ${input.id ?? null}::uuid,
      ${input.title ?? ''}::text, ${JSON.stringify(input.payload ?? {})}::jsonb, ${JSON.stringify(input.links ?? [])}::jsonb,
      ${input.project ?? null}::text, ${input.region ?? null}::int, ${input.status ?? 'open'}::text,
      ${input.idempotencyKey ?? null}::text, ${input.dueAt ?? null}::timestamptz) AS r`);
  }

  async listRecords(item: string, kind?: string | null, status?: string | null, limit = 50): Promise<Plc28Record[]> {
    return this.one(Prisma.sql`SELECT plc28_record_list(${item}::text, ${kind ?? null}::text, ${status ?? null}::text, ${limit}::int) AS r`);
  }

  async getRecord(id: string): Promise<Plc28Record> {
    return this.one(Prisma.sql`SELECT plc28_record_get(${id}::uuid) AS r`);
  }

  async transition(id: string, to: string, reason: string, patch: Record<string, unknown> = {}): Promise<Plc28Record> {
    return this.one(Prisma.sql`SELECT plc28_record_transition(${id}::uuid, ${to}::text, ${reason}::text, ${JSON.stringify(patch)}::jsonb) AS r`);
  }

  async notify(recordId: string, recipientId: string, title: string, body: string, link: string): Promise<unknown> {
    return this.one(Prisma.sql`SELECT plc28_notify(${recordId}::uuid, ${recipientId}::uuid, ${title}::text, ${body}::text, ${link}::text) AS r`);
  }

  async tick(): Promise<unknown> {
    return this.one(Prisma.sql`SELECT plc28_trigger_tick() AS r`);
  }

  /** Background trigger pass (SYS-09): signed job context, no UI needed. */
  async backgroundTick(): Promise<void> {
    await this.db.client.$transaction(async (tx) => {
      await beginContext(tx, { jobName: 'plc28_triggers', via: 'job' });
      await tx.$queryRaw`SELECT plc28_trigger_tick() AS r`;
    }, { maxWait: 10_000, timeout: 60_000 });
  }

  /** The caller's own in-app notifications (unified centre), newest first. */
  async myNotifications(userId: string, limit = 50): Promise<Array<Record<string, unknown>>> {
    return this.db.tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT id, kind, title, body, link, module_key, read_at, created_at FROM notifications
      WHERE user_id = ${userId}::uuid AND channel = 'in_app'
      ORDER BY created_at DESC LIMIT ${Math.max(1, Math.min(limit, 200))}::int`);
  }

}

/** Reject any body that tries to smuggle scope or permissions. */
export function rejectForgedScope(body: Record<string, unknown>): void {
  for (const k of ['scope', 'permissions', 'tenantId', 'tenant_id', 'userId', 'user_id', 'roles', 'regions', 'grants']) {
    if (k in body) throw new ProblemException(422, 'validation_failed', { detail: `${k} is server-derived and must not be sent.` });
  }
}
