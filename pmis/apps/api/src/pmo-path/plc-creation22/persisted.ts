import { Prisma } from '../../generated/prisma/client';
import type { AccessService, DbAction } from '../../access/access.service';
import type { AuthContext } from '../../auth/auth.types';
import { ProblemException } from '../../common/problem';
import type { DbService } from '../../db/db.service';
import { beginContext } from '../../common/session-context';
import { mergeInitiationLayers } from './initiation';

/**
 * Persisted plc-creation22 core (PLC-041..PLC-062) (replaces the constants/JSON slice): hierarchical
 * stored settings (global -> tenant -> project -> role -> user), scoped records
 * with links/events/audit, a notification outbox with DLQ and a background
 * trigger tick. Scope and permissions are always server-derived: the actor,
 * role assignments and regions come from the database doors, and every write
 * is checked against the real permission grid (module.action). A request body
 * carrying scope/permissions/tenant/user fields is rejected by strict schemas
 * in the dispatch layer and never trusted here.
 */
export interface Plc22Scope { user_id: string; roles: string[]; regions: number[] | null; is_admin: boolean }
export interface Plc22Record {
  id: string; item_code: string; kind: string; owner_id: string; project_code: string | null;
  region_id: number | null; status: string; title: string; payload: Record<string, unknown>;
  links: Array<Record<string, unknown>>; version: number; due_at: string | null;
  created_at: string; updated_at: string;
}
export interface Plc22Field { name: string; label_en: string; label_ar: string; type: 'text' | 'textarea' | 'number' | 'boolean' | 'select'; options?: string[] }
export interface Plc22Op { op: string; item: string; write: boolean; fields: Plc22Field[] }
export interface Plc22Ctx { auth: AuthContext; scope: Plc22Scope; grants: string[] }
/** A jsonb document returned by an initiation door (package/dashboard shape). */
export type Plc22Json = Record<string, unknown> & {
  id?: string; status?: string; payload?: Record<string, unknown>;
  packages?: Array<Record<string, unknown> & {
    id?: string; payload?: Record<string, unknown>;
    ai_drafts?: Array<Record<string, unknown> & { id?: string }>;
  }>;
};

export const PLC22_ITEM_MODULE: Record<string, string> = {
  "PLC-041": "deliverables",
  "PLC-042": "deliverables",
  "PLC-043": "deliverables",
  "PLC-044": "deliverables",
  "PLC-045": "approvals",
  "PLC-046": "approvals",
  "PLC-047": "approvals",
  "PLC-048": "deliverables",
  "PLC-049": "deliverables",
  "PLC-050": "admin.settings",
  "PLC-051": "admin.settings",
  "PLC-052": "admin.settings",
  "PLC-053": "admin.settings",
  "PLC-054": "admin.settings",
  "PLC-055": "admin.settings",
  "PLC-056": "admin.settings",
  "PLC-057": "admin.settings",
  "PLC-058": "admin.settings",
  "PLC-059": "deliverables",
  "PLC-060": "library",
  "PLC-061": "deliverables",
  "PLC-062": "audit"
};
export const plc22Module = (item: string): string => PLC22_ITEM_MODULE[item] ?? 'deliverables';

const ACTIONS: DbAction[] = ['view', 'create', 'edit', 'delete', 'approve', 'export', 'view_audit', 'administer'];

export class Plc22Store {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
    return rows[0]!.r;
  }

  /** Server scope + the caller's real grid grants for the modules of these items. */
  async context(auth: AuthContext, items: string[]): Promise<Plc22Ctx> {
    const scope = await this.one<Plc22Scope>(Prisma.sql`SELECT plc22_scope() AS r`);
    const modules = [...new Set(['deliverables', 'admin.settings', ...items.map(plc22Module)])];
    const grants: string[] = [];
    for (const m of modules) {
      for (const a of ACTIONS) {
        if (await this.access.hasGrant(auth, m, a)) grants.push(`${m}.${a}`);
      }
    }
    return { auth, scope, grants };
  }

  require(ctx: Plc22Ctx, item: string, action: DbAction): void {
    const module_ = plc22Module(item);
    if (ctx.grants.includes(`${module_}.${action}`) || ctx.grants.includes(`deliverables.${action}`) || ctx.scope.is_admin) return;
    throw new ProblemException(403, 'action_forbidden', { detail: `You need ${action} on ${module_} (or deliverables) for ${item}.` });
  }

  async settings(key: string, project?: string | null): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT plc22_settings_resolve(${key}::text, ${project ?? null}::text) AS r`);
  }

  /** Effective settings: stored layers global -> user over code defaults.
   * Initiation governance policy is the exception: it merges tighten-only
   * (mergeInitiationLayers) and the role/user layers never carry it, so a lower
   * layer cannot relax a higher policy constraint. */
  async effectiveSettings<T extends Record<string, unknown>>(key: string, defaults: T, project?: string | null): Promise<T> {
    const resolved = await this.settings(key, project);
    const layers = (resolved.layers as Array<{ scope?: string; value: Record<string, unknown> }> | undefined) ?? [];
    let out: Record<string, unknown> = { ...defaults };
    for (const layer of layers) out = { ...out, ...(layer.value ?? {}) };
    if (key === 'plc22.creation') {
      out = { ...out, initiation: mergeInitiationLayers(layers) };
    }
    return out as T;
  }

  async saveSettings(scope: string, scopeId: string, key: string, value: unknown, reason: string): Promise<unknown> {
    return this.one(Prisma.sql`SELECT plc22_settings_save(${scope}::text, ${scopeId}::text, ${key}::text, ${JSON.stringify(value)}::jsonb, ${reason}::text) AS r`);
  }

  async rollbackSettings(scope: string, scopeId: string, key: string, toVersion: number, reason: string): Promise<unknown> {
    return this.one(Prisma.sql`SELECT plc22_settings_rollback(${scope}::text, ${scopeId}::text, ${key}::text, ${toVersion}::int, ${reason}::text) AS r`);
  }

  async saveRecord(input: {
    item: string; kind: string; id?: string | null; title?: string; payload?: Record<string, unknown>;
    links?: Array<Record<string, unknown>>; project?: string | null; region?: number | null;
    status?: string; idempotencyKey?: string | null; dueAt?: string | null;
  }): Promise<Plc22Record> {
    return this.one(Prisma.sql`SELECT plc22_record_save(${input.item}::text, ${input.kind}::text, ${input.id ?? null}::uuid,
      ${input.title ?? ''}::text, ${JSON.stringify(input.payload ?? {})}::jsonb, ${JSON.stringify(input.links ?? [])}::jsonb,
      ${input.project ?? null}::text, ${input.region ?? null}::int, ${input.status ?? 'open'}::text,
      ${input.idempotencyKey ?? null}::text, ${input.dueAt ?? null}::timestamptz) AS r`);
  }

  async listRecords(item: string, kind?: string | null, status?: string | null, limit = 50): Promise<Plc22Record[]> {
    return this.one(Prisma.sql`SELECT plc22_record_list(${item}::text, ${kind ?? null}::text, ${status ?? null}::text, ${limit}::int) AS r`);
  }

  async getRecord(id: string): Promise<Plc22Record> {
    return this.one(Prisma.sql`SELECT plc22_record_get(${id}::uuid) AS r`);
  }

  async transition(id: string, to: string, reason: string, patch: Record<string, unknown> = {}): Promise<Plc22Record> {
    return this.one(Prisma.sql`SELECT plc22_record_transition(${id}::uuid, ${to}::text, ${reason}::text, ${JSON.stringify(patch)}::jsonb) AS r`);
  }

  async notify(recordId: string, recipientId: string, title: string, body: string, link: string): Promise<unknown> {
    return this.one(Prisma.sql`SELECT plc22_notify(${recordId}::uuid, ${recipientId}::uuid, ${title}::text, ${body}::text, ${link}::text) AS r`);
  }

  async tick(): Promise<unknown> {
    return this.one(Prisma.sql`SELECT plc22_trigger_tick() AS r`);
  }

  /** Background trigger pass (SYS-09): one signed job transaction runs the
   * plc22 trigger tick and the initiation/steering tick together, so the
   * initiation tick always has job_name context (never a bare call outside
   * the job transaction) and either both commit or neither does. */
  async backgroundTick(): Promise<void> {
    await this.db.client.$transaction(async (tx) => {
      await beginContext(tx, { jobName: 'plc22_triggers', via: 'job' });
      await tx.$queryRaw`SELECT plc22_trigger_tick() AS r`;
      await tx.$queryRaw`SELECT plc22_initiation_tick() AS r`;
    }, { maxWait: 10_000, timeout: 60_000 });
  }

  /** The caller's own in-app notifications (unified centre), newest first. */
  async myNotifications(userId: string, limit = 50): Promise<Array<Record<string, unknown>>> {
    return this.db.tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT id, kind, title, body, link, module_key, read_at, created_at FROM notifications
      WHERE user_id = ${userId}::uuid AND channel = 'in_app'
      ORDER BY created_at DESC LIMIT ${Math.max(1, Math.min(limit, 200))}::int`);
  }

  async initiationUsers(q?: string): Promise<unknown> {
    return this.one(Prisma.sql`SELECT plc22_initiation_users(${q ?? null}::text) AS r`);
  }
  async initiationSave(id: string | null, payload: unknown, deficiencies: unknown, fingerprint: string, idempotency?: string): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc22_initiation_save(${id}::uuid, ${JSON.stringify(payload)}::jsonb,
      ${JSON.stringify(deficiencies)}::jsonb, ${fingerprint}::text, ${idempotency ?? null}::text) AS r`);
  }
  async initiationList(status?: string): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc22_initiation_list(${status ?? null}::text) AS r`);
  }
  async initiationGet(id: string): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc22_initiation_get(${id}::uuid) AS r`);
  }
  async initiationSubmit(id: string): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc22_initiation_submit(${id}::uuid) AS r`);
  }
  async initiationDecide(id: string, decision: string, reason: string, links: unknown, followUps: unknown, idempotency?: string, quorumPolicyId?: string, quorumRound?: number): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc22_initiation_decide(${id}::uuid, ${decision}::text, ${reason}::text,
      ${JSON.stringify(links)}::jsonb, ${JSON.stringify(followUps)}::jsonb, ${idempotency ?? null}::text,
      ${quorumPolicyId ?? null}::uuid, ${quorumRound ?? 1}::int) AS r`);
  }
  async initiationActivate(id: string, reason: string): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc22_initiation_activate(${id}::uuid, ${reason}::text) AS r`);
  }
  async steeringVote(id: string, kind: string, subjectRef: string, onBehalfOf: string | null,
    vote: string, reason: string, meetingId: string | null,
    quorumPolicyId: string | null = null, quorumRound = 1): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc22_steering_vote(${id}::uuid, ${kind}::text, ${subjectRef}::text,
      ${onBehalfOf}::uuid, ${vote}::text, ${reason}::text, ${meetingId}::uuid,
      ${quorumPolicyId}::uuid, ${quorumRound}::int) AS r`);
  }
  async steeringMeetingSave(id: string, meeting: unknown): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc22_steering_meeting_save(${id}::uuid,
      ${JSON.stringify(meeting)}::jsonb) AS r`);
  }
  async initiationExceptionEscalate(id: string, subjectRef: string, pack: unknown): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc22_initiation_exception_escalate(${id}::uuid, ${subjectRef}::text,
      ${JSON.stringify(pack)}::jsonb) AS r`);
  }
  async initiationSteeringDecide(id: string, kind: string, subjectRef: string, decision: string,
    reason: string, links: unknown, followUps: unknown, pack: unknown, idempotency?: string): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc22_initiation_steering_decide(${id}::uuid, ${kind}::text,
      ${subjectRef}::text, ${decision}::text, ${reason}::text, ${JSON.stringify(links)}::jsonb,
      ${JSON.stringify(followUps)}::jsonb, ${JSON.stringify(pack)}::jsonb, ${idempotency ?? null}::text) AS r`);
  }
  async initiationAiDraftSave(id: string, changes: unknown, diff: unknown, baseVersion: number, idempotency?: string): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc22_initiation_ai_draft_save(${id}::uuid, ${JSON.stringify(changes)}::jsonb,
      ${JSON.stringify(diff)}::jsonb, ${baseVersion}::int, ${idempotency ?? null}::text) AS r`);
  }
  async initiationAiDraftApply(draftId: string, payload: unknown, deficiencies: unknown, fingerprint: string, action: string): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc22_initiation_ai_draft_apply(${draftId}::uuid, ${JSON.stringify(payload)}::jsonb,
      ${JSON.stringify(deficiencies)}::jsonb, ${fingerprint}::text, ${action}::text) AS r`);
  }
  async initiationDashboard(): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc22_initiation_dashboard() AS r`);
  }
  async initiationDissolve(id: string, reason: string): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc22_initiation_dissolve(${id}::uuid, ${reason}::text) AS r`);
  }
  async initiationTick(): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc22_initiation_tick() AS r`);
  }
  /** Link a stage / WBS package / milestone record to its project through
   * the one relations registry (12085); cross-project and unauthorised
   * links are refused in the database door, evidence version pinned. */
  async projectRelationLink(projectId: string, kind: string, recordId: string,
    evidenceVersion?: number, reason?: string): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc_project_relation_link(${projectId}::uuid, ${kind}::text,
      ${recordId}::uuid, ${evidenceVersion ?? null}::int, ${reason ?? null}::text) AS r`);
  }
  /** Save a gate decision on the existing door; its event is emitted to the
   * one automation intake in the same transaction (12085). */
  async gateDecisionRecord(body: Record<string, unknown>): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc_gate_decision_record(${JSON.stringify(body)}::jsonb) AS r`);
  }
  async gateEventRedeliver(decisionId: string): Promise<Plc22Json> {
    return this.one(Prisma.sql`SELECT plc_gate_event_redeliver(${decisionId}::uuid) AS r`);
  }
}

/** Reject any body that tries to smuggle scope or permissions. */
export function rejectForgedScope(body: Record<string, unknown>): void {
  for (const k of ['scope', 'permissions', 'tenantId', 'tenant_id', 'userId', 'user_id', 'roles', 'regions', 'grants']) {
    if (k in body) throw new ProblemException(422, 'validation_failed', { detail: `${k} is server-derived and must not be sent.` });
  }
}
