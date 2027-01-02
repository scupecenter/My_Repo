import { Prisma } from '../../generated/prisma/client';
import { AccessService } from '../../access/access.service';
import { Ai48Store, rejectForgedScope, type Ai48Ctx, type Ai48Field, type Ai48Op, type PersistedStoreConfig } from '../../ai-design48/persisted';
import { beginContext } from '../../common/session-context';
import { DbService } from '../../db/db.service';
import { mergeInitiationLayers } from './initiation';

export type Plc22Field = Ai48Field;
export type Plc22Op = Ai48Op;
export type Plc22Ctx = Ai48Ctx;
/** A jsonb document returned by an initiation door (package/dashboard shape). */
export type Plc22Json = Record<string, unknown> & {
  id?: string; status?: string; payload?: Record<string, unknown>;
  packages?: Array<Record<string, unknown> & {
    id?: string; payload?: Record<string, unknown>;
    ai_drafts?: Array<Record<string, unknown> & { id?: string }>;
  }>;
};

const PLC22_ITEM_MODULE: Record<string, string> = {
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

const PLC22_STORE_CONFIG: PersistedStoreConfig = {
  prefix: 'plc22',
  itemModule: PLC22_ITEM_MODULE,
  defaultModule: 'deliverables',
  fallbackGrant: 'deliverables',
  contextModules: ['deliverables', 'admin.settings'],
  jobName: 'plc22_triggers',
};

/** Persisted plc-creation22 core (PLC-041..PLC-062) on the one shared store
 * owner: its own database doors (plc22_*), item modules and deliverables
 * fallback, named as config. Initiation governance policy merges
 * tighten-only and the background tick runs the initiation tick in the
 * same signed job transaction, exactly as before. */
export class Plc22Store extends Ai48Store {
  constructor(db: DbService, access: AccessService) {
    super(db, access, PLC22_STORE_CONFIG);
  }

  /** Effective settings: stored layers global -> user over code defaults.
   * Initiation governance policy is the exception: it merges tighten-only
   * (mergeInitiationLayers) and the role/user layers never carry it, so a lower
   * layer cannot relax a higher policy constraint. */
  override async effectiveSettings<T extends Record<string, unknown>>(key: string, defaults: T, project?: string | null): Promise<T> {
    const resolved = await this.settings(key, project);
    const layers = (resolved.layers as Array<{ scope?: string; value: Record<string, unknown> }> | undefined) ?? [];
    let out: Record<string, unknown> = { ...defaults };
    for (const layer of layers) out = { ...out, ...(layer.value ?? {}) };
    if (key === 'plc22.creation') {
      out = { ...out, initiation: mergeInitiationLayers(layers) };
    }
    return out as T;
  }

  /** Background trigger pass (SYS-09): one signed job transaction runs the
   * plc22 trigger tick and the initiation/steering tick together, so the
   * initiation tick always has job_name context (never a bare call outside
   * the job transaction) and either both commit or neither does. */
  override async backgroundTick(): Promise<void> {
    await this.db.client.$transaction(async (tx) => {
      await beginContext(tx, { jobName: 'plc22_triggers', via: 'job' });
      await tx.$queryRaw`SELECT plc22_trigger_tick() AS r`;
      await tx.$queryRaw`SELECT plc22_initiation_tick() AS r`;
    }, { maxWait: 10_000, timeout: 60_000 });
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


export { rejectForgedScope };
