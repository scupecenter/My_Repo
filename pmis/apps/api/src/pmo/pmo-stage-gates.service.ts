import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { GATE_ASSURANCE_SETTINGS, assuranceCoverage, assuranceErrors, decisionErrors, evidencePackCheck, gateAnalytics } from '../pmo-governance/gate-assurance.rules';

const uuid = z.string().uuid();
const subjectKind = z.enum(['project', 'site']);
const evidenceItem = z.object({
  key: z.string().trim().min(1).max(80),
  label_en: z.string().trim().min(1).max(160),
  label_ar: z.string().trim().min(1).max(160).nullable().optional(),
}).strict();
const maturityBody = z.object({
  target_level: z.number().int().min(1).max(5),
  reason: z.string().trim().min(3).max(1000),
}).strict();
const definitionBody = z.object({
  gate_key: z.string().trim().min(1).max(80).regex(/^[a-z][a-z0-9_]*$/),
  sequence: z.number().int().min(1).max(100),
  name_en: z.string().trim().min(1).max(160),
  name_ar: z.string().trim().min(1).max(160),
  portfolio_gate: z.boolean().optional(),
  entry_evidence: z.array(evidenceItem).max(50),
  exit_evidence: z.array(evidenceItem).max(50),
  quorum_policy_id: uuid.nullable().optional(),
  is_active: z.boolean().optional(),
  reason: z.string().trim().max(1000).optional(),
}).strict();
const decisionBody = z.object({
  gate_key: z.string().trim().min(1).max(80),
  subject_kind: subjectKind,
  subject_id: uuid,
  decision: z.enum(['go', 'kill', 'hold', 'recycle']),
  goal_id: uuid.nullable().optional(),
  note: z.string().trim().min(3).max(2000),
  evidence: z.record(z.string(), z.unknown()).optional(),
  // can_approve inputs (#3865 door): amount/currency judge the delegation band;
  // delegation_role is a claim the database refuses above the caller's real role.
  amount: z.number().min(0).max(1_000_000_000_000).nullable().optional(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).nullable().optional(),
  delegation_role: z.enum(['project_manager', 'programme_manager', 'pmo', 'portfolio_board']).nullable().optional(),
}).strict();
const assessBody = z.object({
  subject_kind: subjectKind,
  subject_id: uuid,
  level: z.number().int().min(1).max(5),
  note: z.string().trim().min(3).max(2000),
  evidence: z.record(z.string(), z.unknown()).optional(),
}).strict();

/**
 * PMO-03 (migration 9795): stage gates with Go/Kill/Hold/Recycle decisions, decision rights that
 * read the live PMO type setting, entry and exit evidence per gate, and the maturity ladder. The
 * gates build on the quorum engine (approval_quorum_evaluate/vote, migration 9120) and the
 * permission engine (app_actor_is_admin / app_actor_is_system_admin, migration 2970/2971); the
 * OKRs they link are the goals engine (migration 4245). All rules, permissions and audit live in
 * the SQL doors; this service only validates shape.
 */
@Injectable()
export class PmoStageGatesService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async call(sql: Prisma.Sql): Promise<unknown> {
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(sql);
    return r[0]?.j;
  }

  /**
   * The canonical pmo_settings_json() returns the union PMO document; this endpoint
   * serves only the stage-gate section, with maturity_version as its ETag version.
   */
  /** PMO-05: stored pmo.gate_assurance merged over the constant defaults. */
  async gateAssuranceSettings(): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ value: Record<string, unknown> | null }[]>`
      SELECT value FROM public.settings WHERE key = 'pmo.gate_assurance'`;
    const stored = rows[0]?.value ?? {};
    return { ...GATE_ASSURANCE_SETTINGS, ...stored,
      decision_register: { ...GATE_ASSURANCE_SETTINGS.decision_register,
        ...((stored.decision_register as Record<string, unknown> | undefined) ?? {}) } };
  }

  private settingsView(j: unknown, gateAssurance: Record<string, unknown> = { ...GATE_ASSURANCE_SETTINGS }) {
    const d = (j ?? {}) as Record<string, unknown>;
    return {
      type: d.type ?? null,
      maturity_target_level: d.maturity_target_level,
      definitions: d.definitions ?? [],
      levels: d.levels ?? [],
      can_edit: d.can_edit ?? false,
      updated_at: d.maturity_updated_at ?? null,
      updated_by: d.maturity_updated_by ?? null,
      version: typeof d.maturity_version === 'number' ? d.maturity_version : 0,
      gate_assurance: gateAssurance,
    };
  }

  async getSettings(auth: AuthContext) {
    await this.access.requireModuleView(auth, 'dashboard');
    return this.settingsView(await this.call(Prisma.sql`SELECT pmo_settings_json() AS j`),
      await this.gateAssuranceSettings());
  }

  async setMaturity(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(maturityBody, raw);
    return this.settingsView(await this.call(Prisma.sql`SELECT admin_set_pmo_maturity(
      ${b.target_level}::int, ${b.reason}::text, ${version}::int) AS j`));
  }

  saveDefinition(raw: unknown) {
    const b = parse(definitionBody, raw);
    return this.call(Prisma.sql`SELECT pmo_stage_gate_definition_save(${JSON.stringify(b)}::jsonb) AS j`);
  }

  async getState(auth: AuthContext, kind: string, id: string) {
    await this.access.requireModuleView(auth, 'dashboard');
    const k = parse(subjectKind, kind);
    const s = parse(uuid, id);
    return this.call(Prisma.sql`SELECT pmo_stage_gate_state(${k}::text, ${s}::uuid) AS j`);
  }

  saveDecision(raw: unknown) {
    const b = parse(decisionBody, raw);
    return this.call(Prisma.sql`SELECT pmo_stage_gate_decide(${JSON.stringify(b)}::jsonb) AS j`);
  }

  async listDecisions(auth: AuthContext, kind: string, id: string) {
    await this.access.requireModuleView(auth, 'dashboard');
    const k = parse(subjectKind, kind);
    const s = parse(uuid, id);
    return this.call(Prisma.sql`SELECT pmo_stage_gate_decisions_json(${k}::text, ${s}::uuid) AS j`);
  }

  async decisionRights(auth: AuthContext, gate: string, kind: string, id: string, goal?: string,
    amount?: string, currency?: string) {
    await this.access.requireModuleView(auth, 'dashboard');
    const g = gate.trim();
    const k = parse(subjectKind, kind);
    const s = parse(uuid, id);
    const gid = goal ? parse(uuid, goal) : null;
    const amt = amount === undefined || amount === '' ? null
      : parse(z.coerce.number().min(0).max(1_000_000_000_000), amount);
    const cur = currency ? parse(z.string().trim().regex(/^[A-Z]{3}$/), currency) : null;
    return this.call(Prisma.sql`SELECT pmo_gate_deciders(
      ${g}::text, ${k}::text, ${s}::uuid, ${gid}::uuid, ${amt}::numeric, ${cur}::text) AS j`);
  }

  async getMaturity(auth: AuthContext, kind: string, id: string) {
    await this.access.requireModuleView(auth, 'dashboard');
    const k = parse(subjectKind, kind);
    const s = parse(uuid, id);
    return this.call(Prisma.sql`SELECT pmo_maturity_json(${k}::text, ${s}::uuid) AS j`);
  }

  /** Gate assurance / decision register / evidence pack assess (11620, compute-only):
   * independent-assurer checks, assurance coverage, unified decision shape errors, gate
   * analytics and evidence-pack completeness over caller-supplied records; writes nothing. */
  async gateAssuranceAssess(raw: unknown) {
    const b = parse(z.object({
      assurance: z.array(z.object({ gate_key: z.string().min(1).max(80), criterion_key: z.string().min(1).max(80),
        submitted_by: z.string().min(1).max(120), assured_by: z.string().min(1).max(120).nullable(),
        assured_at: z.string().max(40).nullable(),
        outcome: z.enum(['assured', 'assured_with_conditions', 'not_assured']).nullable(),
        conditions: z.string().max(2000).nullable() }).strict()).max(1000).optional(),
      decisions: z.array(z.object({ id: z.string().min(1).max(120),
        kind: z.enum(['gate', 'waiver', 'reprioritization', 'investment', 'other']),
        subject_key: z.string().min(1).max(120), decided_by: z.string().max(120),
        decided_at: z.string().max(40),
        outcome: z.enum(['approved', 'approved_with_conditions', 'rejected', 'deferred']),
        rationale: z.string().max(4000), evidence_links: z.array(z.string().min(1).max(500)).max(100),
        conditions: z.string().max(2000).nullable() }).strict()).max(1000).optional(),
      evidence: z.array(z.object({ key: z.string().min(1).max(120), required: z.boolean(),
        present: z.boolean(), hash: z.string().max(200).nullable() }).strict()).max(1000).optional(),
      today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }).strict(), raw);
    const today = b.today ?? new Date().toISOString().slice(0, 10);
    const cfg = await this.gateAssuranceSettings();
    return {
      settings: cfg,
      ...(b.assurance ? { assurance_errors: b.assurance.map((r) => ({ criterion_key: r.criterion_key, errors: assuranceErrors(r, cfg as { require_independent_assurer: boolean }) })),
        assurance_coverage: assuranceCoverage(b.assurance, today, Number(cfg.assurance_expiry_days ?? 90)) } : {}),
      ...(b.decisions ? { decision_errors: b.decisions.map((d) => ({ id: d.id, errors: decisionErrors(d) })),
        gate_analytics: gateAnalytics(b.decisions) } : {}),
      ...(b.evidence ? { evidence_pack: evidencePackCheck(b.evidence) } : {}),
    };
  }

  assessMaturity(raw: unknown) {
    const b = parse(assessBody, raw);
    return this.call(Prisma.sql`SELECT pmo_maturity_assess(${JSON.stringify(b)}::jsonb) AS j`);
  }

  // ---- DOM-07: gate evidence per key, exact missing keys ----
  async gateEvidenceState(auth: AuthContext, gateKey: string, subjectId: string) {
    await this.access.requireModuleView(auth, 'dashboard');
    const b = parse(z.object({
      gate_key: z.string().trim().min(1).max(80), subject_id: uuid,
    }).strict(), { gate_key: gateKey, subject_id: subjectId });
    return this.call(Prisma.sql`SELECT pmo_gate_evidence_state_json(${b.gate_key}::text, ${b.subject_id}::uuid) AS j`);
  }

  async saveGateEvidence(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(z.object({
      gate_code: z.string().trim().min(1).max(80),
      subject_kind: subjectKind,
      subject_id: uuid,
      evidence_key: z.string().trim().min(1).max(80),
      document_file_id: uuid,
      reason: z.string().trim().min(3).max(1000),
    }).strict(), raw);
    const { reason, ...payload } = b;
    return this.call(Prisma.sql`SELECT pmo_gate_evidence_save(${JSON.stringify(payload)}::jsonb, ${reason}::text) AS j`);
  }
}
