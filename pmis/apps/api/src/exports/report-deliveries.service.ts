import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { decodeTypedCursor, encodeCursor, parseLimit } from '../common/cursor';
import { problems } from '../common/problem';
import { TS_TEXT, oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import {
  normalizeReportSealSettings, sealPolicyFor, sealReport, sealVerifyPath, verifySealedReport,
} from './report-seal';

/**
 * The delivery register (10000, R1-1, 0813) on the scheduled export engine (Path B): every report run — manual,
 * scheduled, alert, contact-notice — is recorded here with its as-of stamp, recipients and failure, together with its
 * run snapshot. The centre never runs a second scheduling or delivery engine: schedules stay export schedules (0251)
 * and this service only records what they did, lists what was recorded, and purges what retention drops.
 */
export interface DeliveryInput {
  reportKey: string;
  scheduleId?: string | null;
  ownerId: string;
  runKind: 'manual' | 'scheduled' | 'alert' | 'contact_notice';
  status: 'sent' | 'failed' | 'skipped';
  format?: 'xlsx' | 'pdf' | 'csv' | null;
  rowCount?: number | null;
  recipients?: string[];
  error?: string | null;
  snapshot?: Record<string, unknown> | null;
}

/** The delivery-register key of an export schedule spec: its view source, its pack, or the Master export. */
export function reportKeyOf(spec: { view?: unknown; pack?: string }): string {
  const src = (spec.view as { source?: unknown } | undefined)?.source;
  const raw = typeof src === 'string' && src ? src : spec.pack ? `pack-${spec.pack}` : 'master';
  return raw.toLowerCase().replace(/[^a-z0-9_.-]/g, '_').slice(0, 80) || 'master';
}

interface DeliveryRow {
  id: string;
  report_key: string;
  schedule_id: string | null;
  run_kind: string;
  status: string;
  format: string | null;
  as_of: Date;
  row_count: number | null;
  recipients: unknown;
  error: string | null;
  snapshot_id: string | null;
  created_at: Date;
  ts?: string;
}

const COLS = Prisma.sql`d.id::text AS id, d.report_key, d.schedule_id::text AS schedule_id, d.run_kind, d.status, d.format, d.as_of, d.row_count, d.recipients, d.error, d.snapshot_id::text AS snapshot_id, d.created_at`;

@Injectable()
export class ReportDeliveriesService {
  constructor(private readonly db: DbService) {}

  /** GET /exports/deliveries: the caller's own deliveries, newest first. */
  async list(auth: AuthContext, q: Record<string, unknown>) {
    const limit = parseLimit(oneParam(q, 'limit'));
    const cursor = decodeTypedCursor(oneParam(q, 'cursor'), ['ts', 'uuid']);
    const reportKey = oneParam(q, 'report_key');
    const status = oneParam(q, 'status');
    if (reportKey && !/^[a-z][a-z0-9_.-]{0,79}$/.test(reportKey)) {
      throw problems.validation([{ path: '/report_key', code: 'invalid', message: 'Not a report key.' }]);
    }
    if (status && !['sent', 'failed', 'skipped'].includes(status)) {
      throw problems.validation([{ path: '/status', code: 'invalid', message: 'sent, failed or skipped.' }]);
    }
    const conds: Prisma.Sql[] = [Prisma.sql`d.owner_id = ${auth.user.id}::uuid`];
    if (reportKey) conds.push(Prisma.sql`d.report_key = ${reportKey}`);
    if (status) conds.push(Prisma.sql`d.status = ${status}`);
    if (cursor) conds.push(Prisma.sql`(d.created_at, d.id) < (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)`);
    const rows = await this.db.tx.$queryRaw<DeliveryRow[]>(Prisma.sql`
      SELECT ${COLS}, ${Prisma.raw(TS_TEXT('d.created_at'))} AS ts FROM report_deliveries d WHERE ${Prisma.join(conds, ' AND ')}
      ORDER BY d.created_at DESC, d.id DESC LIMIT ${limit + 1}`);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page.map(({ ts: _ts, ...r }) => r),
      page: { limit, next_cursor: rows.length > limit && last?.ts ? encodeCursor([last.ts, last.id]) : null },
    };
  }

  /** GET /exports/deliveries/:id: one delivery of the caller with its per-contact rows. */
  async get(auth: AuthContext, id: string) {
    const u = parse(uuidSchema, id);
    const rows = await this.db.tx.$queryRaw<DeliveryRow[]>(Prisma.sql`
      SELECT ${COLS} FROM report_deliveries d WHERE d.id = ${u}::uuid AND d.owner_id = ${auth.user.id}::uuid`);
    if (!rows[0]) throw problems.notFound('The delivery does not exist.');
    const contacts = await this.db.tx.$queryRaw<{ id: string; company_name: string | null; contact_name: string | null; email: string; status: string; error: string | null; sent_at: Date | null }[]>(Prisma.sql`
      SELECT c.id::text AS id, c.company_name, c.contact_name, c.email, c.status, c.error, c.sent_at
      FROM report_delivery_contacts c WHERE c.delivery_id = ${u}::uuid ORDER BY c.created_at`);
    const seal = await this.sealOf(u);
    return { ...rows[0], contacts, seal };
  }

  /** Record a run (the door the export engine writes through). Never throws for a bad shape: the database validates. */
  async record(input: DeliveryInput): Promise<string> {
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT report_delivery_record(${input.reportKey}::text, ${input.scheduleId ?? null}::uuid, ${input.ownerId}::uuid,
        ${input.runKind}::text, ${input.status}::text, ${input.format ?? null}::text, ${input.rowCount ?? null}::integer,
        ${JSON.stringify(input.recipients ?? [])}::jsonb, ${input.error ?? null}::text,
        ${input.snapshot ? JSON.stringify(input.snapshot) : null}::jsonb) AS id`);
    const deliveryId = rows[0]!.id;
    await this.sealIssued(deliveryId, input);
    return deliveryId;
  }

  /** Trust item 15: seal the issued snapshot (numbers + time frozen); required seals fail closed. */
  async sealIssued(deliveryId: string, input: DeliveryInput) {
    const cfgRows = await this.db.tx.$queryRaw<{ v: unknown }[]>(Prisma.sql`SELECT value AS v FROM settings WHERE key = 'reports.seal'`).catch((err: unknown) => { console.warn('[p1] report-deliveries.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return []; });
    const cfg = normalizeReportSealSettings(cfgRows[0]?.v);
    const policy = sealPolicyFor(cfg, input.reportKey);
    if (!policy.enabled) {
      if (policy.required) throw problems.forbidden('action_forbidden', 'Report sealing is required but turned off for this report.');
      return null;
    }
    if (!input.snapshot) {
      if (policy.required) throw problems.validation([{ path: '/snapshot', code: 'required', message: 'A sealed report needs its snapshot.' }]);
      return null;
    }
    const sealed = sealReport({ reportKey: input.reportKey, snapshot: input.snapshot });
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      INSERT INTO report_seals (delivery_id, report_key, snapshot, numbers, digest, kid, signature, issued_by, issued_at, expires_at)
      VALUES (${deliveryId}::uuid, ${input.reportKey}, ${JSON.stringify(input.snapshot)}::jsonb, ${JSON.stringify(sealed.numbers)}::jsonb,
        ${sealed.digest}, ${sealed.kid}, ${sealed.signature}, ${input.ownerId}::uuid, ${sealed.issued_at}::timestamptz,
        ${policy.ttl_days > 0 ? new Date(Date.now() + policy.ttl_days * 86400000) : null})
      RETURNING id::text AS id`);
    return { id: rows[0]!.id, digest: sealed.digest, numbers: sealed.numbers, issued_at: sealed.issued_at, verify_path: sealVerifyPath(rows[0]!.id) };
  }

  async sealOf(deliveryId: string) {
    const rows = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT id::text AS id, report_key, numbers, digest, status, issued_at, expires_at, revoked_at, updated_at
      FROM report_seals WHERE delivery_id = ${deliveryId}::uuid ORDER BY issued_at DESC LIMIT 1`).catch((err: unknown) => { console.warn('[p1] report-deliveries.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return []; });
    const r = rows[0];
    return r ? { ...r, verify_path: sealVerifyPath(String(r.id)) } : null;
  }

  /** Verify door: integrity of the frozen snapshot plus live seal status. Minimal fields on the public door. */
  async verifySeal(sealId: string, opts: { publicDoor?: boolean } = {}) {
    const u = parse(uuidSchema, sealId);
    const rows = await this.db.tx.$queryRaw<{ id: string; report_key: string; snapshot: unknown; numbers: unknown; digest: string; kid: string; signature: string; status: string; issued_at: Date; expires_at: Date | null; revoked_at: Date | null; updated_at: Date }[]>(Prisma.sql`
      SELECT id::text AS id, report_key, snapshot, numbers, digest, kid, signature, status, issued_at, expires_at, revoked_at, updated_at
      FROM report_seals WHERE id = ${u}::uuid`);
    const r = rows[0];
    if (!r) throw problems.notFound('The report seal does not exist.');
    const cfgRows = await this.db.tx.$queryRaw<{ v: unknown }[]>(Prisma.sql`SELECT value AS v FROM settings WHERE key = 'reports.seal'`).catch((err: unknown) => { console.warn('[p1] report-deliveries.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return []; });
    const cfg = normalizeReportSealSettings(cfgRows[0]?.v);
    if (opts.publicDoor && !sealPolicyFor(cfg, r.report_key).public_verify) {
      throw problems.forbidden('action_forbidden', 'Public report-seal verification is turned off for this report.');
    }
    const integrity = verifySealedReport(
      { reportKey: r.report_key, snapshot: r.snapshot, issuedAt: new Date(r.issued_at).toISOString(), digest: r.digest, kid: r.kid, signature: r.signature },
      { revokedKids: cfg.revoked_kids });
    const status = r.status === 'active' && r.expires_at && new Date(r.expires_at).getTime() <= Date.now() ? 'expired' : r.status;
    return { id: r.id, report_key: r.report_key, integrity, status, numbers: r.numbers, digest: r.digest,
      issued_at: r.issued_at, revoked_at: r.revoked_at, updated_at: r.updated_at };
  }

  async revokeSeal(auth: AuthContext, sealId: string, raw: unknown) {
    const u = parse(uuidSchema, sealId);
    const reason = (raw as { reason?: unknown } | null)?.reason;
    if (typeof reason !== 'string' || reason.trim().length < 3 || reason.trim().length > 500) {
      throw problems.validation([{ path: '/reason', code: 'required', message: 'A revocation reason is required.' }]);
    }
    const rows = await this.db.tx.$queryRaw<{ id: string; report_key: string; status: string }[]>(Prisma.sql`
      UPDATE report_seals SET status = 'revoked', revoked_at = now(), revoked_by = ${auth.user.id}::uuid, revoke_reason = ${reason.trim()}
      WHERE id = ${u}::uuid AND status = 'active' AND issued_by = ${auth.user.id}::uuid
      RETURNING id::text AS id, report_key, status`);
    if (!rows[0]) throw problems.notFound('No active report seal of yours with that id.');
    await this.db.tx.$queryRaw(Prisma.sql`SELECT notify('report_seal_revoked', 'report_seal', ${u}::uuid,
      ARRAY[${auth.user.id}::uuid], 'Issued report seal revoked', ${`${rows[0].report_key}: ${reason.trim()}`}, NULL) AS n`).catch((err: unknown) => { console.warn('[p1] report-deliveries.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return []; });
    return rows[0];
  }

  /** Record one company-contact notice row (the door the contact flow of R1-5 writes through). */
  async recordContact(deliveryId: string, companyName: string | null, contactName: string | null, email: string, status: 'pending' | 'sent' | 'failed', error?: string | null): Promise<string> {
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT report_delivery_contact_record(${deliveryId}::uuid, ${companyName}::text, ${contactName}::text, ${email}::text, ${status}::text, ${error ?? null}::text) AS id`);
    return rows[0]!.id;
  }

  /** Record one alert evaluation (the door the alert engine of R1-3 writes through). */
  async recordAlertHit(scheduleId: string | null, reportKey: string, metric: string, operator: 'gt' | 'gte' | 'lt' | 'lte', threshold: number, value: number, hit: boolean, recipients: string[], channel: 'in_app' | 'email' | 'both'): Promise<string> {
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT report_alert_hit_record(${scheduleId}::uuid, ${reportKey}::text, ${metric}::text, ${operator}::text,
        ${threshold}::numeric, ${value}::numeric, ${hit}::boolean, ${JSON.stringify(recipients)}::jsonb, ${channel}::text) AS id`);
    return rows[0]!.id;
  }

  /** Retention purge (the database enforces System Admin). */
  async purge(): Promise<{ snapshots_deleted: number; deliveries_deleted: number; contacts_deleted: number }> {
    const rows = await this.db.tx.$queryRaw<{ j: { snapshots_deleted: number; deliveries_deleted: number; contacts_deleted: number } }[]>(Prisma.sql`SELECT report_delivery_purge() AS j`);
    return rows[0]!.j;
  }
}
