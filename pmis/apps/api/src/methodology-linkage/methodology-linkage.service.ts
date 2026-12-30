import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';

/**
 * Methodology linkage/automation (202612302015): Connect ceremonies for all
 * four methodologies, human-confirmed outputs converted into decisions /
 * risks / CCB change requests / owner+due tasks, PAC/DLP/FAC handover
 * batches with custody transfers into O&M, the WIP/aging/sprint/gate
 * notification scan and the live methodology-aware Report Center read.
 * Writes need project edit visibility, a reason, step-up and If-Match where
 * versioned; the SQL doors repeat every check for direct callers. AI stays
 * local and read-only (can_execute=false, Human-in-the-Loop).
 */
const reason = z.string().trim().min(3).max(1000);
const ceremonyBody = z.object({
  meeting_id: z.string().uuid(),
  ceremony_kind: z.enum(['sprint_planning', 'daily_standup', 'sprint_review',
    'sprint_retro', 'backlog_refinement', 'kanban_replenishment', 'kanban_review',
    'gate_review', 'steering', 'ccb', 'release_handover', 'waterfall_milestone']),
  sprint_id: z.string().uuid().nullable().optional(),
  release_id: z.string().uuid().nullable().optional(),
  gate_code: z.string().trim().min(1).max(40).nullable().optional(),
  status: z.enum(['scheduled', 'held', 'cancelled']).optional(),
  reason,
}).strict();
const outputBody = z.object({
  output_kind: z.enum(['decision', 'risk', 'change_request', 'action']),
  title: z.string().trim().min(1).max(300),
  body: z.string().max(10000).optional(),
  owner_id: z.string().uuid(),
  due_at: z.string().datetime(),
  payload: z.record(z.string(), z.unknown()).optional(),
  reason,
}).strict();
const confirmBody = z.object({ human_confirmed: z.literal(true), reason }).strict();
const reasonBody = z.object({ reason }).strict();
const batchCreateBody = z.object({
  batch_code: z.string().trim().min(1).max(80),
  acceptance_stage: z.enum(['pac', 'dlp', 'fac']),
  status: z.enum(['planned', 'ready', 'accepted', 'rejected']).optional(),
  release_id: z.string().uuid().nullable().optional(),
  site_id: z.string().uuid().nullable().optional(),
  owner_id: z.string().uuid(),
  due_at: z.string().datetime(),
  om_workflow_ref: z.string().trim().max(300).nullable().optional(),
  governance_decision_ref: z.string().trim().max(300).nullable().optional(),
  reason,
}).strict();
const batchSaveBody = z.object({
  status: z.enum(['planned', 'ready', 'accepted', 'handed_over', 'rejected']).optional(),
  site_id: z.string().uuid().nullable().optional(),
  owner_id: z.string().uuid().optional(),
  due_at: z.string().datetime().optional(),
  om_workflow_ref: z.string().trim().max(300).nullable().optional(),
  governance_decision_ref: z.string().trim().max(300).nullable().optional(),
  reason,
}).strict();
const custodyBody = z.object({
  from_user_id: z.string().uuid(),
  to_user_id: z.string().uuid(),
  asset_ref: z.string().trim().min(1).max(300),
  reason,
}).strict();
const linkageSettingsBody = z.object({
  enabled: z.boolean(),
  aging_hours: z.number().int().min(1).max(8760),
  sprint_warn_days: z.number().int().min(0).max(60),
  gate_warn_days: z.number().int().min(0).max(60),
  notify_wip: z.boolean(),
  notify_aging: z.boolean(),
  notify_sprint: z.boolean(),
  notify_gate: z.boolean(),
  notify_handover: z.boolean(),
  reason,
}).strict();

export interface Versioned { version: number; [key: string]: unknown }

@Injectable()
export class MethodologyLinkageService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService,
    private readonly stepUp: StepUpService) {}

  private uuid(value: string, path: string): string {
    if (!z.string().uuid().safeParse(value).success) {
      throw problems.validation([{ path, code: 'invalid', message: `${path} is a uuid.` }]);
    }
    return value;
  }

  private async write<T>(auth: AuthContext, projectId: string, run: () => Promise<T>): Promise<T> {
    this.uuid(projectId, '/id');
    await this.access.requireProjectVisible(projectId, 'pmo', 'edit');
    await this.stepUp.require(auth);
    return run();
  }

  async settings(): Promise<Versioned> {
    await this.access.requireAdmin('settings', 'view');
    return this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT methodology_linkage_settings_get() AS r`);
  }

  async saveSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Versioned> {
    const etag = parseIfMatch(ifMatch);
    const { reason: why, ...body } = parse(linkageSettingsBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    return this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT methodology_linkage_settings_save(${JSON.stringify(body)}::jsonb, ${why}::text, ${etag}::int) AS r`);
  }

  async projectLinkage(projectId: string) {
    this.uuid(projectId, '/id');
    await this.access.requireProjectVisible(projectId, 'pmo', 'view');
    return this.door.rawDoorR<unknown>(
      Prisma.sql`SELECT methodology_linkage_project(${projectId}::uuid) AS r`);
  }

  async linkCeremony(auth: AuthContext, projectId: string, raw: unknown): Promise<Versioned> {
    const { reason: why, ...body } = parse(ceremonyBody, raw);
    return this.write(auth, projectId, () => this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT methodology_ceremony_link_save(${projectId}::uuid, ${JSON.stringify(body)}::jsonb, ${why}::text) AS r`));
  }

  async proposeOutput(auth: AuthContext, projectId: string, linkId: string, raw: unknown): Promise<Versioned> {
    const { reason: why, ...body } = parse(outputBody, raw);
    this.uuid(linkId, '/linkId');
    return this.write(auth, projectId, () => this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT methodology_ceremony_output_save(${projectId}::uuid, ${linkId}::uuid, ${JSON.stringify(body)}::jsonb, ${why}::text) AS r`));
  }

  async confirmOutput(auth: AuthContext, projectId: string, outputId: string,
    ifMatch: string | undefined, raw: unknown): Promise<Versioned> {
    const etag = parseIfMatch(ifMatch);
    const { reason: why, ...body } = parse(confirmBody, raw);
    this.uuid(outputId, '/outputId');
    return this.write(auth, projectId, () => this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT methodology_ceremony_output_confirm(${projectId}::uuid, ${outputId}::uuid, ${JSON.stringify(body)}::jsonb, ${why}::text, ${etag}::int) AS r`));
  }

  async convertOutput(auth: AuthContext, projectId: string, outputId: string,
    ifMatch: string | undefined, raw: unknown): Promise<Versioned> {
    const etag = parseIfMatch(ifMatch);
    const { reason: why } = parse(reasonBody, raw);
    this.uuid(outputId, '/outputId');
    return this.write(auth, projectId, () => this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT methodology_ceremony_output_convert(${projectId}::uuid, ${outputId}::uuid, ${why}::text, ${etag}::int) AS r`));
  }

  async createBatch(auth: AuthContext, projectId: string, raw: unknown): Promise<Versioned> {
    const { reason: why, ...body } = parse(batchCreateBody, raw);
    return this.write(auth, projectId, () => this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT handover_batch_save(${projectId}::uuid, NULL::uuid, ${JSON.stringify(body)}::jsonb, ${why}::text, NULL::int) AS r`));
  }

  async saveBatch(auth: AuthContext, projectId: string, batchId: string,
    ifMatch: string | undefined, raw: unknown): Promise<Versioned> {
    const etag = parseIfMatch(ifMatch);
    const { reason: why, ...body } = parse(batchSaveBody, raw);
    this.uuid(batchId, '/batchId');
    return this.write(auth, projectId, () => this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT handover_batch_save(${projectId}::uuid, ${batchId}::uuid, ${JSON.stringify(body)}::jsonb, ${why}::text, ${etag}::int) AS r`));
  }

  async createCustody(auth: AuthContext, projectId: string, batchId: string, raw: unknown): Promise<Versioned> {
    const { reason: why, ...body } = parse(custodyBody, raw);
    this.uuid(batchId, '/batchId');
    return this.write(auth, projectId, () => this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT custody_transfer_save(${projectId}::uuid, ${batchId}::uuid, ${JSON.stringify(body)}::jsonb, ${why}::text) AS r`));
  }

  async acceptCustody(auth: AuthContext, projectId: string, custodyId: string,
    ifMatch: string | undefined, raw: unknown): Promise<Versioned> {
    const etag = parseIfMatch(ifMatch);
    const { reason: why, ...body } = parse(confirmBody, raw);
    this.uuid(custodyId, '/custodyId');
    return this.write(auth, projectId, () => this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT custody_transfer_accept(${projectId}::uuid, ${custodyId}::uuid, ${JSON.stringify(body)}::jsonb, ${why}::text, ${etag}::int) AS r`));
  }

  async report(projectId: string | undefined) {
    if (projectId) {
      this.uuid(projectId, '/project_id');
      await this.access.requireProjectVisible(projectId, 'pmo', 'view');
    } else {
      await this.access.requireRegions('pmo', 'view');
    }
    return this.door.rawDoorR<Record<string, unknown>>(
      Prisma.sql`SELECT methodology_linkage_report(${projectId ?? null}::uuid) AS r`);
  }

  /** CSV export of the live by-methodology report rows (Report Center). */
  reportCsv(report: Record<string, unknown>): string {
    const rows = (report.by_methodology as Record<string, unknown>[] | undefined) ?? [];
    const cols = ['delivery_methodology', 'projects', 'open_items', 'done_items',
      'blocked_items', 'active_sprints', 'handed_over_releases', 'ceremonies',
      'outputs_proposed', 'outputs_converted', 'handover_open', 'handover_done'];
    const esc = (v: unknown) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n') + '\n';
  }

  async scan(auth: AuthContext, raw: unknown) {
    const { reason: why } = parse(reasonBody, raw ?? {});
    void why;
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    return this.door.rawDoorR<unknown>(
      Prisma.sql`SELECT methodology_linkage_scan() AS r`);
  }
}
