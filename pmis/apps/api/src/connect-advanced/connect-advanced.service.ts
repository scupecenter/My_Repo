import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { StepUpService } from '../auth/step-up.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

/** 8082: the genuinely-new Connect points (moderation, eDiscovery consuming legal hold, DLP, meeting
 * artifacts/action items, project channels, context, analytics, edit history, E2E boundary) behind the
 * guarded connect.features.advanced setting. Master and every sub-switch OFF by default; all rules live
 * in the database doors, this service only validates shapes and maps errors. */

const settingsBody = z.object({ reason: z.string().trim().min(3).max(500), value: z.record(z.string(), z.unknown()) }).strict();
const reportBody = z.object({ category: z.string().trim().min(1).max(60), details: z.string().max(2000).optional() }).strict();
const resolveBody = z.object({ action: z.enum(['hide', 'restore', 'dismiss']), note: z.string().max(2000).optional() }).strict();
const exportBody = z.object({ scope: z.record(z.string(), z.unknown()).optional(), reason: z.string().max(2000).optional() }).strict();
const artifactBody = z.object({
  kind: z.enum(['recording', 'transcript', 'notes']), body: z.string().max(100000).optional(),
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
  context_kind: z.enum(['site', 'register', 'record', 'meeting', 'task']), site_id: uuidSchema.nullish(),
  register_key: z.string().max(200).nullish(), entity_id: z.string().max(200).nullish(),
  meeting_id: uuidSchema.nullish(), task_id: uuidSchema.nullish(), label: z.string().max(200).optional(),
}).strict();
const keyBody = z.object({
  device_id: z.string().trim().min(1).max(200), fingerprint: z.string().trim().min(16).max(200),
  algorithm: z.string().trim().min(1).max(60).optional(),
}).strict();
const encryptionBody = z.object({ mode: z.enum(['standard', 'e2e']) }).strict();

@Injectable()
export class ConnectAdvancedService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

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
  artifacts(meetingId: string): Promise<Record<string, unknown>> {
    return this.door(Prisma.sql`SELECT meeting_artifacts_list(${this.id(meetingId)}::uuid) AS r`)
      .then((r) => ({ items: r as unknown as unknown[] }));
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
      ${b.meeting_id ?? null}::uuid, ${b.task_id ?? null}::uuid, ${b.label ?? ''}::text) AS r`);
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
}
