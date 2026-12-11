import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { MailService } from '../mail/mail.service';
import { renderContactNotice } from './report-contact-notice';

/**
 * C1-16 (migration 10323): sender summary + test send for company-contact
 * notifications. The database owns the per-contact ledger and the settings;
 * this service renders the notice (notice-only: name + as-of + note, no
 * figures, no file) and queues the mail through the normal mail path.
 * A test send is a row of its own (status 'test') and never counts as a
 * bulk delivery. While reports.company_contacts is off, the doors refuse.
 */

const reason = z.string().trim().min(3).max(1000);
const settingsBody = z.object({
  notify_sender_summary: z.boolean(),
  test_send_enabled: z.boolean(),
  reason,
}).strict();
const testBody = z.object({
  contact_id: z.string().uuid(),
  report_name: z.string().trim().min(1).max(200),
  as_of: z.string().datetime({ offset: true }),
  note: z.string().trim().max(1000).optional(),
}).strict();
const rowBody = z.object({
  status: z.enum(['sent', 'failed']),
  error: z.string().trim().max(300).optional(),
}).strict();

@Injectable()
export class ReportContactNotifyService {
  constructor(private readonly db: DbService, private readonly mail: MailService) {}

  /** GET /reports/contact-notify/settings: the sender-summary and test-send switches, with the version for If-Match. */
  async getSettings() {
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT report_contact_notify_state() AS j`))[0]!.j;
  }

  /** PUT /reports/contact-notify/settings (If-Match): System Admin only. */
  async setSettings(ifMatch: string | undefined, raw: unknown) {
    const b = parse(settingsBody, raw);
    const { reason: r, ...cfg } = b;
    const version = parseIfMatch(ifMatch);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_set_report_contact_notify(${JSON.stringify(cfg)}::jsonb, ${r}::text, ${version}::int) AS j`))[0]!.j;
  }

  /** GET /reports/contact-notify/deliveries/:deliveryId/summary: sent/failed/pending + the failed contacts with their reasons. Sender only. */
  async summary(deliveryId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(deliveryId)) throw problems.notFound();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_contact_notice_summary(${deliveryId}::uuid) AS j`))[0]!.j;
  }

  /** POST /reports/contact-notify/deliveries/:deliveryId/summary/notify: send the summary to the sender once (in-app). */
  async notifySummary(deliveryId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(deliveryId)) throw problems.notFound();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_contact_notice_summary_notify(${deliveryId}::uuid) AS j`))[0]!.j;
  }

  /** GET /reports/contact-notify/deliveries/:deliveryId/failed: the failed contacts, for the retry button. */
  async failed(deliveryId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(deliveryId)) throw problems.notFound();
    return (await this.db.tx.$queryRaw<{ j: unknown[] }[]>(Prisma.sql`
      SELECT report_contact_failed_list(${deliveryId}::uuid) AS j`))[0]!.j;
  }

  /**
   * POST /reports/contact-notify/test-send: send the real notice to one
   * contact before the bulk send. The mail is queued through the normal
   * mail path (the worker delivers it); the test row records the outcome
   * (sent when queued, failed with the reason when it cannot be queued).
   */
  async testSend(reportKey: string, raw: unknown) {
    if (!reportKey || reportKey.length > 120) throw problems.notFound();
    const b = parse(testBody, raw);
    const prepared = (await this.db.tx.$queryRaw<{ j: {
      row_id: string; delivery_id: string; contact_name: string; company_name: string; address: string; note: string | null;
    } }[]>(Prisma.sql`
      SELECT report_contact_test_send_prepare(${b.contact_id}::uuid, ${reportKey}::text, ${b.note ?? null}::text) AS j`))[0]!.j;
    const rendered = renderContactNotice({ report_name: b.report_name, as_of: b.as_of, note: b.note ?? undefined, test: true });
    try {
      const queued = await this.mail.sendToAddress(prepared.address, {
        kind: 'report.contact_notice_test',
        subject: rendered.subject_en,
        text: `${rendered.text_en}\n\n---\n${rendered.text_ar}`,
        dedupKey: `report-contact-test:${prepared.row_id}`,
      });
      if (queued === null) {
        return this.finaliseRow(prepared.row_id, 'failed', 'The test mail was already queued.');
      }
      return { ...(await this.finaliseRow(prepared.row_id, 'sent')), delivery_id: prepared.delivery_id, queued_id: queued };
    } catch (e) {
      return this.finaliseRow(prepared.row_id, 'failed', e instanceof Error ? e.message.slice(0, 300) : 'Mail queue failed.');
    }
  }

  private async finaliseRow(rowId: string, status: 'sent' | 'failed', error?: string) {
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_contact_row_set(${rowId}::uuid, ${status}::text, ${error ?? null}::text) AS j`))[0]!.j;
  }

  /** POST /reports/contact-notify/deliveries/:deliveryId/retry-failed: re-queue mail to the failed contacts only. */
  async retryFailed(deliveryId: string, raw: unknown) {
    if (!/^[0-9a-f-]{36}$/i.test(deliveryId)) throw problems.notFound();
    const b = parse(z.object({ report_name: z.string().trim().min(1).max(200), as_of: z.string().datetime({ offset: true }), note: z.string().trim().max(1000).optional() }).strict(), raw);
    const failed = (await this.failed(deliveryId)) as { row_id: string; contact_name: string; company_name: string; address: string; error: string | null }[];
    const results: { row_id: string; status: string }[] = [];
    for (const row of failed) {
      const rendered = renderContactNotice({ report_name: b.report_name, as_of: b.as_of, note: b.note });
      try {
        const queued = await this.mail.sendToAddress(row.address, {
          kind: 'report.contact_notice',
          subject: rendered.subject_en,
          text: `${rendered.text_en}\n\n---\n${rendered.text_ar}`,
          dedupKey: `report-contact-retry:${row.row_id}`,
        });
        const out = (await this.finaliseRow(row.row_id, queued === null ? 'failed' : 'sent', queued === null ? 'The mail was already queued.' : undefined)) as { status: string };
        results.push({ row_id: row.row_id, status: out.status });
      } catch (e) {
        const out = (await this.finaliseRow(row.row_id, 'failed', e instanceof Error ? e.message.slice(0, 300) : 'Mail queue failed.')) as { status: string };
        results.push({ row_id: row.row_id, status: out.status });
      }
    }
    return { delivery_id: deliveryId, retried: results.length, results };
  }
}
