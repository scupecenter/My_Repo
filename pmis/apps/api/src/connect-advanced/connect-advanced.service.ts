import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { StepUpService } from '../auth/step-up.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { AiService } from '../ai/ai.service';
import { meetingSummaryPrompt, parseMeetingSummary } from './meeting-summary';

/** 8082: the genuinely-new Connect points (moderation, eDiscovery consuming legal hold, DLP, meeting
 * artifacts/action items, project channels, context, analytics, edit history, E2E boundary) behind the
 * guarded connect.features.advanced setting. Master and every sub-switch OFF by default; all rules live
 * in the database doors, this service only validates shapes and maps errors. */

const settingsBody = z.object({ reason: z.string().trim().min(3).max(500), value: z.record(z.string(), z.unknown()) }).strict();
const reportBody = z.object({ category: z.string().trim().min(1).max(60), details: z.string().max(2000).optional() }).strict();
const resolveBody = z.object({ action: z.enum(['hide', 'restore', 'dismiss', 'warn', 'remove', 'suspend']), note: z.string().max(2000).optional() }).strict();
const exportBody = z.object({ scope: z.record(z.string(), z.unknown()).optional(), reason: z.string().max(2000).optional() }).strict();
const artifactBody = z.object({
  kind: z.enum(['recording', 'transcript', 'notes', 'summary', 'decisions']), body: z.string().max(100000).optional(),
  storage_key: z.string().max(500).nullish(), language: z.string().max(20).optional(),
  consent: z.record(z.string(), z.unknown()).optional(),
}).strict();
const actionBody = z.object({
  title: z.string().trim().min(1).max(500), owner_id: uuidSchema.nullish(),
  due_at: z.string().datetime({ offset: true }).nullish(), artifact_id: uuidSchema.nullish(),
}).strict();
const actionUpdateBody = z.object({
  status: z.enum(['open', 'in_progress', 'done', 'cancelled']).optional(), task_id: uuidSchema.nullish(),
  owner_id: uuidSchema.nullish(), due_at: z.string().datetime({ offset: true }).nullish(),
}).strict();
const ensureBody = z.object({ site_id: uuidSchema, member_ids: z.array(uuidSchema).max(500).optional() }).strict();
const contextBody = z.object({
  context_kind: z.enum(['site', 'register', 'record', 'meeting', 'task', 'report']), site_id: uuidSchema.nullish(),
  register_key: z.string().max(200).nullish(), entity_id: z.string().max(200).nullish(),
  meeting_id: uuidSchema.nullish(), task_id: uuidSchema.nullish(), label: z.string().max(200).optional(),
  deep_link: z.string().max(500).optional(),
}).strict();
const keyBody = z.object({
  device_id: z.string().trim().min(1).max(200), fingerprint: z.string().trim().min(16).max(200),
  algorithm: z.string().trim().min(1).max(60).optional(),
}).strict();

const appealBody = z.object({ reason: z.string().trim().min(3).max(2000) }).strict();
const appealDecideBody = z.object({ decision: z.enum(['upheld', 'overturned']), note: z.string().max(2000).optional() }).strict();
const transcriptBody = z.object({
  language: z.string().max(20).optional(), consent: z.record(z.string(), z.unknown()).optional(),
  segments: z.array(z.object({
    speaker: z.string().trim().min(1).max(200), start_s: z.number().min(0),
    end_s: z.number().min(0).optional(), text: z.string().trim().min(1).max(5000),
  }).strict()).min(1).max(2000),
}).strict();
const redactBody = z.object({ terms: z.array(z.string().trim().min(1).max(200)).min(1).max(100) }).strict();
const summaryBody = z.object({ artifact_id: uuidSchema, force: z.boolean().optional() }).strict();
const extractBody = z.object({ artifact_id: uuidSchema }).strict();
const confirmBody = z.object({
  title: z.string().trim().min(1).max(500).optional(), owner_id: uuidSchema.nullish(),
  due_at: z.string().datetime({ offset: true }).nullish(), task_id: uuidSchema.nullish(),
}).strict();
const lifecycleBody = z.object({
  site_id: uuidSchema, action: z.enum(['sync_members', 'rename', 'archive', 'reopen']),
  member_ids: z.array(uuidSchema).max(500).nullish(), name: z.string().trim().min(1).max(200).nullish(),
}).strict();
const contextOpenBody = z.object({
  context_kind: z.enum(['site', 'register', 'record', 'meeting', 'task', 'report']),
  subject: z.string().trim().min(1).max(200), member_ids: z.array(uuidSchema).max(500).optional(),
  site_id: uuidSchema.nullish(), register_key: z.string().max(200).nullish(),
  entity_id: z.string().max(200).nullish(), meeting_id: uuidSchema.nullish(), task_id: uuidSchema.nullish(),
  label: z.string().max(200).optional(), deep_link: z.string().max(500).optional(),
  body: z.string().max(5000).optional(),
}).strict();

const encryptionBody = z.object({ mode: z.enum(['standard', 'e2e']) }).strict();

@Injectable()
export class ConnectAdvancedService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService, private readonly ai: AiService) {}

  private async door(sql: Prisma.Sql): Promise<Record<string, unknown>> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(sql);
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }
  private id(raw: string): string { return parse(uuidSchema, raw); }

  features(): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT connect_advanced() AS r`);
  }
  settingsState(): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT connect_advanced_state() AS r`);
  }
  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(settingsBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.door(Prisma.sql`SELECT admin_set_connect_advanced(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
  }
  /** Connect admin policies (99979): file size, retention, link previews, push. */
  policiesState(): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT connect_policies_state() AS r`);
  }
  async setPolicies(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({
      reason: z.string().trim().min(3).max(500),
      value: z.object({
        max_file_mb: z.number().int().min(1).max(100).optional(),
        retention_days: z.number().int().min(0).max(3650).optional(),
        link_previews: z.boolean().optional(),
        push_notifications: z.boolean().optional(),
        push_quiet_start: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).nullable().optional(),
        push_quiet_end: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).nullable().optional(),
      }).strict(),
    }).strict(), raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    // One settings engine door (decision 520 guardrail 2): connect.policies
    // is declared in settings_registry (99979) and never gets a per-key
    // write door. The strict schema above validates every knob range; the
    // engine checks the registry declaration, the admin.settings edit
    // right, the reason and the If-Match version, and writes the one audit
    // row. The patch is merged over the policies in force so a partial
    // save never drops a knob; the answer is read back in force.
    const cur = await this.policiesState();
    const { version: _version, updated_at: _updatedAt, can_edit: _canEdit, ...current } = cur;
    const clean = { ...current, ...b.value };
    await this.door(Prisma.sql`SELECT admin_save_setting(
      'connect.policies'::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
      ${JSON.stringify(clean)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
    return this.policiesState();
  }
  report(messageId: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(reportBody, raw);
    return this.door(Prisma.sql`SELECT msg_report(${this.id(messageId)}::uuid, ${b.category}::text, ${b.details ?? ''}::text) AS r`);
  }
  reports(status: string | undefined): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT msg_reports_list(${status ?? 'open'}::text, 100) AS r`)
      .then((r) => ({ items: r as unknown as unknown[] }));
  }
  resolve(reportId: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(resolveBody, raw);
    return this.door(Prisma.sql`SELECT msg_report_resolve(${this.id(reportId)}::uuid, ${b.action}::text, ${b.note ?? ''}::text) AS r`);
  }
  ediscoveryExport(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(exportBody, raw);
    return this.door(Prisma.sql`SELECT connect_ediscovery_export(${JSON.stringify(b.scope ?? {})}::jsonb, ${b.reason ?? ''}::text) AS r`);
  }
  dlpScan(messageId: string): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT connect_dlp_scan(${this.id(messageId)}::uuid) AS r`);
  }
  artifactAdd(meetingId: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(artifactBody, raw);
    return this.door(Prisma.sql`SELECT meeting_artifact_add(${this.id(meetingId)}::uuid, ${b.kind}::text,
      ${b.body ?? ''}::text, ${b.storage_key ?? null}::text, ${b.language ?? ''}::text,
      ${JSON.stringify(b.consent ?? {})}::jsonb) AS r`);
  }
  artifacts(meetingId: string, limitRaw?: string, offsetRaw?: string): Promise<Record<string, unknown>> {
    const page = parse(z.object({
      limit: z.coerce.number().int().min(1).max(1000).default(200),
      offset: z.coerce.number().int().min(0).max(2147483647).default(0),
    }).strict(), { limit: limitRaw, offset: offsetRaw });
    // One extra row proves a next page; next_offset walks every artifact with
    // no hard cap (the summary dedupe below pages through all of them).
    return this.door(Prisma.sql`SELECT meeting_artifacts_list(${this.id(meetingId)}::uuid, ${page.limit + 1}::int, ${page.offset}::int) AS r`)
      .then((r) => {
        const rows = r as unknown as unknown[];
        return { items: rows.slice(0, page.limit), limit: page.limit, offset: page.offset,
          next_offset: rows.length > page.limit ? page.offset + page.limit : null };
      });
  }
  private async allArtifacts(meetingId: string): Promise<Record<string, unknown>> {
    const items: unknown[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page = await this.artifacts(meetingId, '1000', String(offset));
      items.push(...(page.items as unknown[]));
      offset = page.next_offset as number | null;
    }
    return { items };
  }
  actionAdd(meetingId: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(actionBody, raw);
    return this.door(Prisma.sql`SELECT meeting_action_add(${this.id(meetingId)}::uuid, ${b.title}::text,
      ${b.owner_id ?? null}::uuid, ${b.due_at ?? null}::timestamptz, ${b.artifact_id ?? null}::uuid) AS r`);
  }
  actions(meetingId: string): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT meeting_actions_list(${this.id(meetingId)}::uuid) AS r`)
      .then((r) => ({ items: r as unknown as unknown[] }));
  }
  actionUpdate(actionId: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(actionUpdateBody, raw);
    return this.door(Prisma.sql`SELECT meeting_action_update(${this.id(actionId)}::uuid, ${b.status ?? null}::text,
      ${b.task_id ?? null}::uuid, ${b.owner_id ?? null}::uuid, ${b.due_at ?? null}::timestamptz) AS r`);
  }
  projectChannelEnsure(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(ensureBody, raw);
    return this.door(Prisma.sql`SELECT connect_project_channel_ensure(${b.site_id}::uuid,
      ${JSON.stringify(b.member_ids ?? [])}::jsonb) AS r`);
  }
  contextAttach(threadId: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(contextBody, raw);
    return this.door(Prisma.sql`SELECT connect_context_attach(${this.id(threadId)}::uuid, ${b.context_kind}::text,
      ${b.site_id ?? null}::uuid, ${b.register_key ?? null}::text, ${b.entity_id ?? null}::text,
      ${b.meeting_id ?? null}::uuid, ${b.task_id ?? null}::uuid, ${b.label ?? ''}::text,
      ${b.deep_link ?? ''}::text) AS r`);
  }
  contextList(threadId: string): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT connect_context_list(${this.id(threadId)}::uuid) AS r`)
      .then((r) => ({ items: r as unknown as unknown[] }));
  }
  analytics(threadId: string, days: string | undefined): Promise<Record<string, unknown>> {
    const d = days === undefined ? 30 : Number.parseInt(days, 10);
    return this.door(Prisma.sql`SELECT connect_channel_analytics(${this.id(threadId)}::uuid, ${Number.isFinite(d) ? d : 30}::int) AS r`);
  }
  editHistory(messageId: string): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT msg_edit_history(${this.id(messageId)}::uuid) AS r`);
  }
  e2eKeyRegister(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(keyBody, raw);
    return this.door(Prisma.sql`SELECT connect_e2e_key_register(${b.device_id}::text, ${b.fingerprint}::text,
      ${b.algorithm ?? 'x25519'}::text) AS r`);
  }
  e2eKeys(): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT connect_e2e_keys_list() AS r`)
      .then((r) => ({ items: r as unknown as unknown[] }));
  }
  e2eKeyRevoke(keyId: string): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT connect_e2e_key_revoke(${this.id(keyId)}::uuid) AS r`);
  }
  encryptionSet(threadId: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(encryptionBody, raw);
    return this.door(Prisma.sql`SELECT connect_thread_encryption_set(${this.id(threadId)}::uuid, ${b.mode}::text) AS r`);
  }
  boundary(threadId: string): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT connect_e2e_boundary(${this.id(threadId)}::uuid) AS r`);
  }

  // 8083 completion (Master 8414-8421)
  reportThread(threadId: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(reportBody, raw);
    return this.door(Prisma.sql`SELECT msg_report_thread(${this.id(threadId)}::uuid, ${b.category}::text, ${b.details ?? ''}::text) AS r`);
  }
  appeal(reportId: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(appealBody, raw);
    return this.door(Prisma.sql`SELECT msg_report_appeal(${this.id(reportId)}::uuid, ${b.reason}::text) AS r`);
  }
  appealDecide(reportId: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(appealDecideBody, raw);
    return this.door(Prisma.sql`SELECT msg_appeal_decide(${this.id(reportId)}::uuid, ${b.decision}::text, ${b.note ?? ''}::text) AS r`);
  }
  repeatOffenders(): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT msg_repeat_offenders(50) AS r`)
      .then((r) => ({ items: r as unknown as unknown[] }));
  }
  ediscoverySearch(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(exportBody, raw);
    return this.door(Prisma.sql`SELECT connect_ediscovery_search(${JSON.stringify(b.scope ?? {})}::jsonb) AS r`);
  }
  transcriptAdd(meetingId: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(transcriptBody, raw);
    return this.door(Prisma.sql`SELECT meeting_transcript_add(${this.id(meetingId)}::uuid,
      ${b.language ?? ''}::text, ${JSON.stringify(b.consent ?? {})}::jsonb,
      ${JSON.stringify(b.segments)}::jsonb) AS r`);
  }
  artifactSearch(q: string | undefined): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT meeting_artifact_search(${q ?? ''}::text, 50) AS r`)
      .then((r) => ({ items: r as unknown as unknown[] }));
  }
  artifactRedact(artifactId: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(redactBody, raw);
    return this.door(Prisma.sql`SELECT meeting_artifact_redact(${this.id(artifactId)}::uuid, ${JSON.stringify(b.terms)}::jsonb) AS r`);
  }
  artifactSweep(): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT meeting_artifacts_retention_sweep() AS r`);
  }
  /** Summary/decisions from a transcript or notes artifact (package 25): the real AI
   * engine writes it through AiService.runFeature('summarize') - every AI gate applies
   * (feature switch OFF by default, ai.view, provider lock, caps, audit in ai_calls).
   * When AI is off or refuses, a labelled extractive summary is stored instead and the
   * truthful reason is returned; ai_written is never claimed for extractive text. */
  async meetingSummary(meetingId: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(summaryBody, raw);
    const list = await this.allArtifacts(meetingId);
    const items = list.items as { id: string; kind: string; body: string; consent?: Record<string, unknown> }[];
    const src = items.find((x) => x.id === b.artifact_id);
    if (!src) return this.door(Prisma.sql`SELECT meeting_artifact_add(${this.id(meetingId)}::uuid,
      'summary'::text, ''::text, NULL::text, ''::text, '{}'::jsonb) AS r`)
      .then(() => ({ written: false, reason: 'unknown_artifact' }));
    // Only a transcript or notes artifact is summarized: summarizing a summary, a
    // decisions artifact or a recording row would fabricate a second-generation record.
    if (src.kind !== 'transcript' && src.kind !== 'notes')
      return { written: false, reason: 'unsupported_artifact_kind', ai_written: false };
    if (!src.body?.trim()) return { written: false, reason: 'empty_artifact', ai_written: false };
    // Dedupe: one stored summary per source artifact. A repeat call returns the existing
    // row instead of paying for another model call and stacking duplicate artifacts;
    // force:true is the explicit human regeneration door.
    if (!b.force) {
      const existing = items.find((x) => x.kind === 'summary' && x.consent?.artifact_id === b.artifact_id);
      if (existing) return { id: existing.id, meeting_id: meetingId, kind: 'summary', written: false,
        deduped: true, ai_written: existing.consent?.ai_written === true,
        ai_call_id: typeof existing.consent?.ai_call_id === 'string' ? existing.consent.ai_call_id : null };
    }
    let aiSummary: ReturnType<typeof parseMeetingSummary> = null;
    let aiCallId: string | null = null;
    let aiReason = 'ai_unavailable';
    try {
      const r = await this.ai.runFeature('summarize', meetingSummaryPrompt(src.body), [], ['meeting'], { sensitivity: 'sensitive' });
      aiSummary = parseMeetingSummary(r.text);
      aiCallId = r.id;
      if (!aiSummary) aiReason = 'ai_empty_answer';
    } catch (e) {
      aiReason = e instanceof Error && /switched off|No right|forbidden/i.test(e.message)
        ? 'ai_off_or_no_right' : 'ai_refused';
    }
    if (aiSummary) {
      const meta = JSON.stringify({ source: 'ai', ai_written: true, artifact_id: b.artifact_id, ai_call_id: aiCallId });
      const body = [aiSummary.summary,
        ...(aiSummary.actions.length ? ['', 'Actions:', ...aiSummary.actions.map((a) => `- ${a}`)] : [])]
        .join('\n').slice(0, 20000);
      const stored = await this.door(Prisma.sql`SELECT meeting_artifact_add(${this.id(meetingId)}::uuid,
        'summary'::text, ${body}::text, NULL::text, ''::text, ${meta}::jsonb) AS r`);
      let decisionsId: unknown = null;
      if (aiSummary.decisions.length > 0) {
        const d = await this.door(Prisma.sql`SELECT meeting_artifact_add(${this.id(meetingId)}::uuid,
          'decisions'::text, ${aiSummary.decisions.join('\n').slice(0, 20000)}::text, NULL::text, ''::text, ${meta}::jsonb) AS r`);
        decisionsId = d.id;
      }
      return { ...stored, decisions_id: decisionsId, ai_written: true, ai_call_id: aiCallId,
        decisions: aiSummary.decisions, actions: aiSummary.actions };
    }
    const lines = src.body.split('\n').map((l) => l.trim()).filter(Boolean);
    const decisions = lines.filter((l) => /(decision|decided|agreed|قرار|تقرر|اتفقنا)/i.test(l));
    const actions = lines.filter((l) => /(action|todo|task|follow[- ]?up|إجراء|مهمة)/i.test(l));
    const summary = [...lines.slice(0, 3), ...decisions, ...actions]
      .filter((l, i, arr) => arr.indexOf(l) === i).join('\n').slice(0, 20000) || src.body.slice(0, 20000);
    const meta = JSON.stringify({ source: 'extractive', ai_written: false, artifact_id: b.artifact_id, reason: aiReason });
    const stored = await this.door(Prisma.sql`SELECT meeting_artifact_add(${this.id(meetingId)}::uuid,
      'summary'::text, ${summary}::text, NULL::text, ''::text, ${meta}::jsonb) AS r`);
    let decisionsId: unknown = null;
    if (decisions.length > 0) {
      const d = await this.door(Prisma.sql`SELECT meeting_artifact_add(${this.id(meetingId)}::uuid,
        'decisions'::text, ${decisions.join('\n').slice(0, 20000)}::text, NULL::text, ''::text, ${meta}::jsonb) AS r`);
      decisionsId = d.id;
    }
    return { ...stored, decisions_id: decisionsId, ai_written: false, reason: aiReason };
  }
  actionsExtract(meetingId: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(extractBody, raw);
    return this.door(Prisma.sql`SELECT meeting_actions_extract(${this.id(meetingId)}::uuid, ${b.artifact_id}::uuid) AS r`);
  }
  actionConfirm(actionId: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(confirmBody, raw ?? {});
    return this.door(Prisma.sql`SELECT meeting_action_confirm(${this.id(actionId)}::uuid,
      ${b.title ?? null}::text, ${b.owner_id ?? null}::uuid, ${b.due_at ?? null}::timestamptz,
      ${b.task_id ?? null}::uuid) AS r`);
  }
  actionReject(actionId: string): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT meeting_action_reject(${this.id(actionId)}::uuid) AS r`);
  }
  projectChannelLifecycle(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(lifecycleBody, raw);
    return this.door(Prisma.sql`SELECT connect_project_channel_lifecycle(${b.site_id}::uuid, ${b.action}::text,
      ${b.member_ids ? JSON.stringify(b.member_ids) : null}::jsonb, ${b.name ?? null}::text) AS r`);
  }
  contextOpen(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(contextOpenBody, raw);
    return this.door(Prisma.sql`SELECT connect_context_open(${b.context_kind}::text, ${b.subject}::text,
      ${JSON.stringify(b.member_ids ?? [])}::jsonb, ${b.site_id ?? null}::uuid,
      ${b.register_key ?? null}::text, ${b.entity_id ?? null}::text, ${b.meeting_id ?? null}::uuid,
      ${b.task_id ?? null}::uuid, ${b.label ?? ''}::text, ${b.deep_link ?? ''}::text,
      ${b.body ?? ''}::text) AS r`);
  }
  contextThreads(q: Record<string, string | undefined>): Promise<Record<string, unknown>> {
    const kind = q.context_kind ?? q.kind ?? 'site';
    const uuidOrNull = (v: string | undefined) => (v ? this.id(v) : null);
    return this.door(Prisma.sql`SELECT connect_context_threads(${kind}::text,
      ${uuidOrNull(q.site_id)}::uuid, ${q.register_key ?? null}::text, ${q.entity_id ?? null}::text,
      ${uuidOrNull(q.meeting_id)}::uuid, ${uuidOrNull(q.task_id)}::uuid) AS r`)
      .then((r) => ({ items: r as unknown as unknown[] }));
  }
  analyticsOverview(days: string | undefined): Promise<Record<string, unknown>> {
    const d = days === undefined ? 30 : Number.parseInt(days, 10);
    return this.door(Prisma.sql`SELECT connect_channel_analytics_overview(${Number.isFinite(d) ? d : 30}::int) AS r`)
      .then((r) => ({ items: r as unknown as unknown[] }));
  }
  editHistorySweep(): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT msg_edit_history_sweep() AS r`);
  }
}
