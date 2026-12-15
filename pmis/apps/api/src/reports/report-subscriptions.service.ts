import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DbService } from '../db/db.service';
import type { AuthContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { problems } from '../common/problem';
import { parseMailFooterQuery, parseSubscribeBody, parseSubscriptionAction, parseUnsubscribeBody } from './report-subscriptions.schema';
import { buildUnsubscribeFooter, generateUnsubscribeToken, hashUnsubscribeToken } from './report-subscriptions.tokens';

export interface SubscriptionRow {
  id: string;
  user_id: string;
  schedule_id: string;
  channel: string;
  paused: boolean;
  schedule_name: string | null;
  created_at: string;
}

const MAX_TOKEN_ATTEMPTS = 20;

function isUuid(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

@Injectable()
export class ReportSubscriptionsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async settingBool(key: string, fallback: boolean): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ value: unknown }[]>(Prisma.sql`SELECT value FROM settings WHERE key = ${key}::text`);
    const v = rows[0]?.value;
    return typeof v === 'boolean' ? v : fallback;
  }

  private async settingText(key: string, fallback: string): Promise<string> {
    const rows = await this.db.tx.$queryRaw<{ value: unknown }[]>(Prisma.sql`SELECT value FROM settings WHERE key = ${key}::text`);
    const v = rows[0]?.value;
    return typeof v === 'string' ? v : fallback;
  }

  private async settingInt(key: string, fallback: number): Promise<number> {
    const rows = await this.db.tx.$queryRaw<{ value: unknown }[]>(Prisma.sql`SELECT value FROM settings WHERE key = ${key}::text`);
    const v = rows[0]?.value;
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : fallback;
  }

  private async audit(auth: AuthContext | null, action: string, entityId: string, after: Record<string, unknown>): Promise<void> {
    await this.db.tx.$executeRaw(
      Prisma.sql`INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after) VALUES (${action}::text, 'report_subscription'::text, ${entityId}::text, ${auth?.user.id ?? null}::uuid, ${JSON.stringify(after)}::jsonb)`,
    );
  }

  /** The caller's own export schedules, with names, from the setting the schedules screen reads. */
  private async ownSchedules(auth: AuthContext): Promise<{ id: string; name: string }[]> {
    const rows = await this.db.tx.$queryRaw<{ r: { items: unknown[] } }[]>(Prisma.sql`SELECT export_schedules_json() AS r`);
    const items = rows[0]?.r?.items ?? [];
    return items
      .filter((it): it is Record<string, unknown> => typeof it === 'object' && it !== null)
      .filter((it) => isUuid(it.id))
      .map((it) => ({ id: it.id as string, name: typeof it.name === 'string' ? it.name : '' }));
  }

  private async requireReadableSchedule(auth: AuthContext, scheduleId: string): Promise<string | null> {
    // A subscription is only for someone who may read the report: the caller must see the
    // schedule in their own schedules (dashboard view) or be a System Admin.
    await this.access.requireAdmin('dashboard', 'view');
    const mine = await this.ownSchedules(auth);
    const found = mine.find((s) => s.id === scheduleId);
    if (found) return found.name;
    if (await this.access.isSystemAdmin()) return null;
    throw problems.notFound('report_schedule');
  }

  /** POST /reports/subscriptions: subscribe myself to a scheduled report, in one click. */
  async subscribe(auth: AuthContext, raw: unknown): Promise<SubscriptionRow> {
    const b = parseSubscribeBody(raw);
    if (!(await this.settingBool('reports.self_subscribe_enabled', true))) {
      throw problems.forbidden('self_subscribe_disabled');
    }
    const name = await this.requireReadableSchedule(auth, b.schedule_id);
    const rows = await this.db.tx.$queryRaw<SubscriptionRow[]>(
      Prisma.sql`INSERT INTO report_subscriptions (user_id, schedule_id, channel) VALUES (${auth.user.id}::uuid, ${b.schedule_id}::uuid, ${b.channel}::text)
        ON CONFLICT (user_id, schedule_id, channel) DO UPDATE SET paused = false, updated_at = now()
        RETURNING id, user_id, schedule_id, channel, paused, created_at`,
    );
    const row = { ...rows[0], schedule_name: name };
    await this.audit(auth, 'report_subscription_subscribe', row.id, { schedule_id: b.schedule_id, channel: b.channel });
    return row;
  }

  /** GET /reports/subscriptions/mine: my subscriptions, with the schedule name where it still exists. */
  async listMine(auth: AuthContext): Promise<{ items: SubscriptionRow[] }> {
    await this.access.requireAdmin('dashboard', 'view');
    const mine = await this.ownSchedules(auth);
    const byId = new Map(mine.map((s) => [s.id, s.name]));
    const rows = await this.db.tx.$queryRaw<SubscriptionRow[]>(
      Prisma.sql`SELECT id, user_id, schedule_id, channel, paused, created_at FROM report_subscriptions WHERE user_id = ${auth.user.id}::uuid ORDER BY created_at DESC`,
    );
    return { items: rows.map((r) => ({ ...r, schedule_name: byId.get(r.schedule_id) ?? null })) };
  }

  /** POST /reports/subscriptions/:id/pause|resume: pause or resume one of my subscriptions. */
  async setPaused(auth: AuthContext, id: string, raw: unknown): Promise<SubscriptionRow> {
    const b = parseSubscriptionAction(raw);
    await this.access.requireAdmin('dashboard', 'view');
    const rows = await this.db.tx.$queryRaw<SubscriptionRow[]>(
      Prisma.sql`UPDATE report_subscriptions SET paused = ${b.action === 'pause'}::boolean WHERE id = ${id}::uuid AND user_id = ${auth.user.id}::uuid
        RETURNING id, user_id, schedule_id, channel, paused, created_at`,
    );
    if (!rows[0]) throw problems.notFound('report_subscription');
    await this.audit(auth, b.action === 'pause' ? 'report_subscription_pause' : 'report_subscription_resume', id, { schedule_id: rows[0].schedule_id });
    return { ...rows[0], schedule_name: null };
  }

  /** DELETE /reports/subscriptions/:id: unsubscribe one of my subscriptions. */
  async unsubscribeMine(auth: AuthContext, id: string): Promise<{ unsubscribed: true }> {
    await this.access.requireAdmin('dashboard', 'view');
    const rows = await this.db.tx.$queryRaw<{ schedule_id: string }[]>(
      Prisma.sql`DELETE FROM report_subscriptions WHERE id = ${id}::uuid AND user_id = ${auth.user.id}::uuid RETURNING schedule_id`,
    );
    if (!rows[0]) throw problems.notFound('report_subscription');
    await this.audit(auth, 'report_subscription_unsubscribe', id, { schedule_id: rows[0].schedule_id, source: 'page' });
    return { unsubscribed: true };
  }

  /**
   * GET /reports/subscriptions/mail-footer: the footer for one scheduled-report mail.
   * Called by the scheduled-mail sender (the R1-3 mail step) for each recipient, with the
   * recipient's user id and the schedule id. It issues a fresh one-time unsubscribe token
   * for that subscription (older unused tokens for it are dropped) and returns the footer
   * text with the signed link. The sender appends the footer to the mail body; the mail
   * layer expands `{{app_url}}` at send time. Whoever lost the right to read the report
   * gets no footer and no mail: the sender must drop that recipient and write a line in
   * the delivery log (see the spec).
   */
  async mailFooter(auth: AuthContext, raw: unknown): Promise<{ footer: string; unsubscribe_path: string }> {
    const q = parseMailFooterQuery(raw);
    if (!(await this.settingBool('reports.unsubscribe_link_enabled', true))) {
      return { footer: '', unsubscribe_path: '' };
    }
    const name = await this.requireReadableSchedule(auth, q.schedule_id);
    void name;
    const subs = await this.db.tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT id FROM report_subscriptions WHERE user_id = ${q.user_id}::uuid AND schedule_id = ${q.schedule_id}::uuid AND channel = 'mail' AND paused = false`,
    );
    if (!subs[0]) throw problems.notFound('report_subscription');
    const days = await this.settingInt('reports.unsubscribe_token_days', 30);
    const { token, tokenHash } = generateUnsubscribeToken();
    const pause = generateUnsubscribeToken();
    await this.db.tx.$executeRaw(
      Prisma.sql`DELETE FROM report_unsubscribe_tokens WHERE subscription_id = ${subs[0].id}::uuid AND used_at IS NULL`,
    );
    await this.db.tx.$executeRaw(
      Prisma.sql`INSERT INTO report_unsubscribe_tokens (subscription_id, token_hash, expires_at) VALUES (${subs[0].id}::uuid, ${tokenHash}::text, now() + (${days}::int || ' days')::interval)`,
    );
    await this.db.tx.$executeRaw(
      Prisma.sql`INSERT INTO report_unsubscribe_tokens (subscription_id, token_hash, expires_at) VALUES (${subs[0].id}::uuid, ${pause.tokenHash}::text, now() + (${days}::int || ' days')::interval)`,
    );
    const footer = buildUnsubscribeFooter({
      enabled: true,
      footerEn: await this.settingText('reports.unsubscribe_footer_text_en', 'To stop receiving this report, use the link below.'),
      footerAr: await this.settingText('reports.unsubscribe_footer_text_ar', 'لإيقاف استلام هذا التقرير، استخدم الرابط أدناه.'),
      token,
      pauseToken: pause.token,
    });
    return { footer, unsubscribe_path: `/reports/unsubscribe/${token}` };
  }

  private async findToken(token: string): Promise<{ id: string; subscription_id: string; expires_at: string; used_at: string | null; attempts: number; last_attempt_at: string | null } | undefined> {
    const rows = await this.db.tx.$queryRaw<{ id: string; subscription_id: string; expires_at: string; used_at: string | null; attempts: number; last_attempt_at: string | null }[]>(
      Prisma.sql`SELECT id, subscription_id, expires_at, used_at, attempts, last_attempt_at FROM report_unsubscribe_tokens WHERE token_hash = ${hashUnsubscribeToken(token)}::text`,
    );
    return rows[0];
  }

  private async bumpAttempts(id: string): Promise<void> {
    await this.db.tx.$executeRaw(
      Prisma.sql`UPDATE report_unsubscribe_tokens SET attempts = attempts + 1, last_attempt_at = now() WHERE id = ${id}::uuid`,
    );
  }

  private async checkToken(token: string): Promise<{ id: string; subscription_id: string }> {
    const row = await this.findToken(token);
    if (!row) throw problems.notFound('unsubscribe_token');
    const last = row.last_attempt_at ? new Date(row.last_attempt_at).getTime() : 0;
    if (row.attempts >= MAX_TOKEN_ATTEMPTS && Date.now() - last < 60 * 60 * 1000) {
      throw problems.badRequest('Too many tries with this link. Ask for a new mail.');
    }
    await this.bumpAttempts(row.id);
    if (row.used_at) throw problems.badRequest('This link was already used.');
    if (new Date(row.expires_at).getTime() < Date.now()) throw problems.badRequest('This link expired. Subscribe again from the report page.');
    return { id: row.id, subscription_id: row.subscription_id };
  }

  /** GET /reports/unsubscribe/:token (no session): what the confirmation page shows. */
  async publicUnsubscribeGet(token: string): Promise<{ schedule_name: string | null; paused: boolean }> {
    const { subscription_id } = await this.checkToken(token);
    const rows = await this.db.tx.$queryRaw<{ schedule_id: string; paused: boolean }[]>(
      Prisma.sql`SELECT schedule_id, paused FROM report_subscriptions WHERE id = ${subscription_id}::uuid`,
    );
    if (!rows[0]) throw problems.notFound('report_subscription');
    return { schedule_name: null, paused: rows[0].paused };
  }

  /** POST /reports/unsubscribe/:token (no session): unsubscribe, or pause instead, in one click. */
  async publicUnsubscribe(token: string, raw: unknown): Promise<{ done: true; action: string }> {
    const b = parseUnsubscribeBody(raw);
    const { id, subscription_id } = await this.checkToken(token);
    if (b.action === 'pause') {
      await this.db.tx.$executeRaw(
        Prisma.sql`UPDATE report_subscriptions SET paused = true WHERE id = ${subscription_id}::uuid`,
      );
    } else {
      await this.db.tx.$executeRaw(
        Prisma.sql`DELETE FROM report_subscriptions WHERE id = ${subscription_id}::uuid`,
      );
    }
    await this.db.tx.$executeRaw(
      Prisma.sql`UPDATE report_unsubscribe_tokens SET used_at = now() WHERE id = ${id}::uuid`,
    );
    await this.audit(null, 'report_subscription_unsubscribe', subscription_id, { source: 'mail_link', action: b.action });
    return { done: true, action: b.action };
  }
}
