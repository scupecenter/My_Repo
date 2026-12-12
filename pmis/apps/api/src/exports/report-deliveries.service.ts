import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { decodeTypedCursor, encodeCursor, parseLimit } from '../common/cursor';
import { problems } from '../common/problem';
import { TS_TEXT, oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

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
    return { ...rows[0], contacts };
  }

  /** Record a run (the door the export engine writes through). Never throws for a bad shape: the database validates. */
  async record(input: DeliveryInput): Promise<string> {
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT report_delivery_record(${input.reportKey}::text, ${input.scheduleId ?? null}::uuid, ${input.ownerId}::uuid,
        ${input.runKind}::text, ${input.status}::text, ${input.format ?? null}::text, ${input.rowCount ?? null}::integer,
        ${JSON.stringify(input.recipients ?? [])}::jsonb, ${input.error ?? null}::text,
        ${input.snapshot ? JSON.stringify(input.snapshot) : null}::jsonb) AS id`);
    return rows[0]!.id;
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
