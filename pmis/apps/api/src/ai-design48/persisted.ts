import { Prisma } from '../generated/prisma/client';
import type { AccessService, DbAction } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import type { DbService } from '../db/db.service';
import { beginContext } from '../common/session-context';
import { jobEnabled } from '../jobs/job-gate';
import { backgroundTickDisabled, parseBackgroundTickSettings } from '../common/engine-switches';

/**
 * Persisted ai-design48 core (replaces the constants/JSON slice): hierarchical
 * stored settings (global -> tenant -> project -> role -> user), scoped records
 * with links/events/audit, a notification outbox with DLQ and a background
 * trigger tick. Scope and permissions are always server-derived: the actor,
 * role assignments and regions come from the database doors, and every write
 * is checked against the real permission grid (module.action). A request body
 * carrying scope/permissions/tenant/user fields is rejected by strict schemas
 * in the dispatch layer and never trusted here.
 */
interface Ai48Scope { user_id: string; roles: string[]; regions: number[] | null; is_admin: boolean }
export interface Ai48Record {
  id: string; item_code: string; kind: string; owner_id: string; project_code: string | null;
  region_id: number | null; status: string; title: string; payload: Record<string, unknown>;
  links: Array<Record<string, unknown>>; version: number; due_at: string | null;
  created_at: string; updated_at: string;
}
export interface Ai48Field { name: string; label_en: string; label_ar: string; type: 'text' | 'textarea' | 'number' | 'boolean' | 'select'; options?: string[] }
export interface Ai48Op { op: string; item: string; write: boolean; fields: Ai48Field[] }
export interface Ai48Ctx { auth: AuthContext; scope: Ai48Scope; grants: string[] }

const AI48_ITEM_MODULE: Record<string, string> = {
  'AI-04.04': 'quality', 'AI-08.02': 'quality', 'MOB-04': 'quality', 'MOB-18': 'quality',
  'AI-06.02': 'library', 'AI-06.03': 'library', 'AI-06.06': 'library', 'QAL-28': 'library',
  'AI-08.03': 'rf_design', 'AI-08.04': 'rf_design', 'AI-08.05': 'sites',
  'AI-09.03': 'risks', 'AI-09.05': 'risks', 'AI-10.02': 'procurement',
  'AI-03.17': 'reports', 'QAL-08': 'reports', 'QAL-25': 'audit',
  'AI-07.01': 'meetings', 'AI-07.04': 'mail.self', 'AI-07.05': 'mail.self',
  'MOB-13': 'messages', 'MOB-11': 'messages',
  'SEC-06': 'admin.settings', 'MOB-16': 'admin.settings', 'SURF-09': 'admin.settings',
  'AI-03.01': 'reports', 'AI-03.02': 'reports', 'AI-03.03': 'reports', 'AI-03.04': 'reports',
  'AI-03.05': 'reports', 'AI-03.06': 'reports', 'AI-03.07': 'reports', 'AI-03.08': 'reports',
  'AI-03.09': 'reports', 'AI-03.10': 'reports', 'AI-03.11': 'reports', 'AI-03.12': 'reports',
  'AI-03.13': 'reports', 'AI-03.14': 'reports', 'AI-03.15': 'reports', 'AI-03.16': 'reports',
  'PLATREV-20': 'reports', 'PLATREV-21': 'reports', 'PLATREV-23': 'reports', 'PLATREV-24': 'reports',
  'PLATREV-25': 'reports', 'PLATREV-30': 'reports',
  'MOB-06': 'reports', 'MOB-07': 'reports', 'MOB-08': 'quality',
  'MOB-12': 'admin.settings', 'MOB-14': 'admin.settings', 'AI-14.07': 'admin.settings', 'AI-14.10': 'admin.settings',
  'APPROVED-04': 'risks', 'APPROVED-08': 'audit', 'APPROVED-16': 'risks', 'APPROVED-18': 'sites',
  'APPROVED-25': 'audit', 'APPROVED-33': 'rf_design', 'APPROVED-34': 'sites', 'APPROVED-35': 'sites',
  'AI-06.01': 'library', 'AI-06.04': 'library', 'AI-06.05': 'library', 'AI-08.01': 'quality',
  'PLC-072': 'risks', 'PLC-073': 'risks',
  'APPROVED-12': 'quality', 'PLATREV-26': 'admin.settings',
  'PLC-029': 'deliverables', 'PLC-030': 'deliverables', 'PLC-031': 'task_definitions',
  'PLC-032': 'task_definitions', 'PLC-033': 'task_definitions', 'PLC-034': 'baseline',
  'PLC-035': 'baseline', 'PLC-036': 'baseline', 'PLC-037': 'change_control',
  'PLC-038': 'workflow_versions', 'PLC-039': 'workflow_versions', 'PLC-040': 'workflow_versions',
  'APPROVED38-26': 'readiness', 'APPROVED38-27': 'warehouse', 'APPROVED38-28': 'change_control',
  'APPROVED38-29': 'meetings', 'APPROVED38-30': 'reports', 'APPROVED38-31': 'reports',
  'APPROVED38-32': 'contractors', 'AI-09.02': 'risks', 'AI-09.04': 'risks',
  'APPROVED38-01': 'dashboard', 'APPROVED38-02': 'benefits_realization',
  'APPROVED38-09': 'invoices', 'APPROVED38-13': 'dashboard', 'APPROVED38-14': 'reports',
  'APPROVED38-17': 'issues', 'APPROVED38-19': 'reports', 'APPROVED38-20': 'approvals',
  'APPROVED38-22': 'benefits_realization', 'APPROVED38-36': 'lessons_learned',
  'AI-10.01': 'invoices', 'AI-10.03': 'contractors', 'AI-10.04': 'audit', 'AI-10.05': 'approvals',
  'AI-13.06': 'templates', 'AI-13.09': 'approvals', 'AI-13.10': 'messages', 'PLATREV-08': 'my_work',
  'AI-04.01': 'quality', 'AI-04.02': 'quality', 'AI-04.03': 'quality', 'AI-04.05': 'quality', 'AI-04.06': 'quality', 'AI-04.07': 'quality', 'SYS-08': 'quality',
  'AI-01.08': 'audit', 'SURF-04': 'audit', 'SYS-11': 'audit',
  'PLATREV-14': 'meetings', 'PLATREV-17': 'meetings',
  'AI-07.02': 'mail.self', 'AI-07.03': 'mail.self',
};


/**
 * One persisted-store owner (jscpd wave 2): ai48 and perf57 keep their own
 * database doors, item modules and grant fallbacks, named here as config;
 * the store behaviour itself exists once. The prefix is an internal
 * constant, never caller input, so it is safe as a SQL identifier.
 */
export interface PersistedStoreConfig {
  prefix: 'ai48' | 'perf57' | 'plc15' | 'plc22' | 'plc28';
  itemModule: Record<string, string>;
  defaultModule: string;
  fallbackGrant?: string;
  contextModules: string[];
  jobName: string;
}

const AI48_STORE_CONFIG: PersistedStoreConfig = {
  prefix: 'ai48',
  itemModule: AI48_ITEM_MODULE,
  defaultModule: 'ai',
  fallbackGrant: 'ai',
  contextModules: ['ai', 'admin.settings'],
  jobName: 'ai48_triggers',
};

const ACTIONS: DbAction[] = ['view', 'create', 'edit', 'delete', 'approve', 'export', 'view_audit', 'administer', 'draft', 'edit_definition', 'publish', 'propose_data', 'approve_data'];

/** TEST2-20261218-29 (P02): process-wide background-tick ownership. Every surface (and the automation
 * service) used to start its own 5-minute timer for the same trigger_tick — 22 identical timers. The first
 * claimant owns a tick key; later claimants start no timer. Returns true when this caller owns the tick. */
const tickOwners = new Set<string>();
export function claimBackgroundTick(key: string): boolean {
  if (tickOwners.has(key)) return false;
  tickOwners.add(key);
  return true;
}
export function releaseBackgroundTick(key: string): void { tickOwners.delete(key); }
/** Process gates live in common/process-gates (installed from loadConfig at bootstrap); backgroundJobsAllowed is imported from there. */

export class Ai48Store {
  constructor(
    protected readonly db: DbService,
    protected readonly access: AccessService,
    protected readonly cfg: PersistedStoreConfig = AI48_STORE_CONFIG,
  ) {}

  /** TEST2-20261218-29 (P02): identity of this store's background tick, so one process-wide timer owns each
   * distinct trigger_tick instead of every surface service starting its own identical 5-minute timer. */
  tickKey(): string { return `${this.cfg.prefix}:${this.cfg.jobName}`; }

  moduleOf(item: string): string {
    return this.cfg.itemModule[item] ?? this.cfg.defaultModule;
  }

  protected fn(name: string): Prisma.Sql {
    return Prisma.raw(`${this.cfg.prefix}_${name}`);
  }

  protected async one<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
    return rows[0]!.r;
  }

  /** Server scope + the caller's real grid grants for the modules of these items. */
  async context(auth: AuthContext, items: string[]): Promise<Ai48Ctx> {
    const scope = await this.one<Ai48Scope>(Prisma.sql`SELECT ${this.fn('scope')}() AS r`);
    const modules = [...new Set([...this.cfg.contextModules, ...items.map((i) => this.moduleOf(i))])];
    const grants: string[] = [];
    for (const m of modules) {
      for (const a of ACTIONS) {
        if (await this.access.hasGrant(auth, m, a)) grants.push(`${m}.${a}`);
      }
    }
    return { auth, scope, grants };
  }

  require(ctx: Ai48Ctx, item: string, action: DbAction): void {
    const module_ = this.moduleOf(item);
    const fallback = this.cfg.fallbackGrant;
    if (ctx.grants.includes(`${module_}.${action}`) || (fallback && ctx.grants.includes(`${fallback}.${action}`)) || ctx.scope.is_admin) return;
    throw new ProblemException(403, 'action_forbidden', { detail: `You need ${action} on ${module_}${fallback ? ` (or ${fallback})` : ''} for ${item}.` });
  }

  async settings(key: string, project?: string | null): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT ${this.fn('settings_resolve')}(${key}::text, ${project ?? null}::text) AS r`);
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
    return this.one(Prisma.sql`SELECT ${this.fn('settings_save')}(${scope}::text, ${scopeId}::text, ${key}::text, ${JSON.stringify(value)}::jsonb, ${reason}::text) AS r`);
  }

  async rollbackSettings(scope: string, scopeId: string, key: string, toVersion: number, reason: string): Promise<unknown> {
    return this.one(Prisma.sql`SELECT ${this.fn('settings_rollback')}(${scope}::text, ${scopeId}::text, ${key}::text, ${toVersion}::int, ${reason}::text) AS r`);
  }

  async saveRecord(input: {
    item: string; kind: string; id?: string | null; title?: string; payload?: Record<string, unknown>;
    links?: Array<Record<string, unknown>>; project?: string | null; region?: number | null;
    status?: string; idempotencyKey?: string | null; dueAt?: string | null;
  }): Promise<Ai48Record> {
    return this.one(Prisma.sql`SELECT ${this.fn('record_save')}(${input.item}::text, ${input.kind}::text, ${input.id ?? null}::uuid,
      ${input.title ?? ''}::text, ${JSON.stringify(input.payload ?? {})}::jsonb, ${JSON.stringify(input.links ?? [])}::jsonb,
      ${input.project ?? null}::text, ${input.region ?? null}::int, ${input.status ?? 'open'}::text,
      ${input.idempotencyKey ?? null}::text, ${input.dueAt ?? null}::timestamptz) AS r`);
  }

  async listRecords(item: string, kind?: string | null, status?: string | null, limit = 50): Promise<Ai48Record[]> {
    return this.one(Prisma.sql`SELECT ${this.fn('record_list')}(${item}::text, ${kind ?? null}::text, ${status ?? null}::text, ${limit}::int) AS r`);
  }

  async getRecord(id: string): Promise<Ai48Record> {
    return this.one(Prisma.sql`SELECT ${this.fn('record_get')}(${id}::uuid) AS r`);
  }

  async transition(id: string, to: string, reason: string, patch: Record<string, unknown> = {}): Promise<Ai48Record> {
    return this.one(Prisma.sql`SELECT ${this.fn('record_transition')}(${id}::uuid, ${to}::text, ${reason}::text, ${JSON.stringify(patch)}::jsonb) AS r`);
  }

  async notify(recordId: string, recipientId: string, title: string, body: string, link: string): Promise<unknown> {
    return this.one(Prisma.sql`SELECT ${this.fn('notify')}(${recordId}::uuid, ${recipientId}::uuid, ${title}::text, ${body}::text, ${link}::text) AS r`);
  }

  async tick(): Promise<unknown> {
    return this.one(Prisma.sql`SELECT ${this.fn('trigger_tick')}() AS r`);
  }

  /** Background trigger pass (SYS-09): signed job context, no UI needed. TEST2-20261218-29
   * (P02): the one ai48 tick is also a job_registry loop (code ai48_triggers, seeded in
   * migration 9982), so an admin can switch it off in Logs > Job runs with a reason. */
  async backgroundTick(group?: string): Promise<void> {
    // Engine switches (9999999): kill switch stops the tick, dry-run reports
    // instead of writing, and a group named in engines.background_tick
    // never ticks. Read from the database on every tick so an admin change
    // applies without a restart; unreadable switches fail closed.
    const sw = await this.db.client.$queryRaw<{ kill: boolean; dry: boolean; tick: unknown }[]>`
      SELECT engines_kill_switch_on() AS kill, engines_dry_run_on() AS dry,
             calc_setting('engines.background_tick', '{}'::jsonb) AS tick`;
    if (sw[0]?.kill || sw[0]?.dry) return;
    if (group && backgroundTickDisabled(parseBackgroundTickSettings(sw[0]?.tick), group)) return;
    if (this.cfg.jobName === 'ai48_triggers' && !(await jobEnabled(this.db, 'ai48_triggers'))) return;
    await this.db.client.$transaction(async (tx) => {
      await beginContext(tx, { jobName: this.cfg.jobName, via: 'job' });
      await tx.$queryRaw(Prisma.sql`SELECT ${this.fn('trigger_tick')}() AS r`);
    }, { maxWait: 10_000, timeout: 60_000 });
  }

  /** The caller's own in-app notifications (unified centre), newest first. */
  async myNotifications(userId: string, limit = 50): Promise<Array<Record<string, unknown>>> {
    return this.db.tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT id, kind, title, body, link, module_key, read_at, created_at FROM notifications
      WHERE user_id = ${userId}::uuid AND channel = 'in_app'
      ORDER BY created_at DESC LIMIT ${Math.max(1, Math.min(limit, 200))}::int`);
  }

  /** RLS-scoped site aggregation for spatial/coverage answers, with source and as-of. */
  async siteAggregate(regionId?: number | null): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE overall_status::text = 'completed')::int AS completed,
             count(*) FILTER (WHERE latitude IS NOT NULL AND longitude IS NOT NULL)::int AS located,
             now() AS as_of
      FROM sites WHERE (${regionId ?? null}::int IS NULL OR region_id = ${regionId ?? null}::int)`);
    return { ...(rows[0] ?? {}), source: 'sites table (RLS-scoped to the caller)' };
  }
}

/** Reject any body that tries to smuggle scope or permissions. */
export function rejectForgedScope(body: Record<string, unknown>): void {
  for (const k of ['scope', 'permissions', 'tenantId', 'tenant_id', 'userId', 'user_id', 'roles', 'regions', 'grants']) {
    if (k in body) throw new ProblemException(422, 'validation_failed', { detail: `${k} is server-derived and must not be sent.` });
  }
}
