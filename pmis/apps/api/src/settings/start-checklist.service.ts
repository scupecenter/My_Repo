import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';

interface StartChecklistItem { key: string; done: boolean; count: number; link: string }

/**
 * Project start checklist (contract 0.15.660, no migration): the standard set-up of a new project, computed from live state. Read only: each item
 * counts what already exists in its own table or setting and links to the Settings screen that owns it. Nothing is written; the screens keep their own audit.
 */
@Injectable()
export class StartChecklistService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async n(sql: Prisma.Sql): Promise<number> {
    const r = await this.db.tx.$queryRaw<{ c: bigint | number }[]>(sql);
    return Number(r[0]?.c ?? 0);
  }

  /** Counts a table only when it exists (older databases and test schemas may lack it). */
  private async guarded(table: string, count: Prisma.Sql): Promise<number> {
    const ok = await this.db.tx.$queryRaw<{ x: boolean }[]>(Prisma.sql`SELECT to_regclass(${`public.${table}`}) IS NOT NULL AS x`);
    return ok[0]?.x ? this.n(count) : 0;
  }

  async get() {
    await this.access.requireAdmin('settings', 'view');
    const cal = await this.n(Prisma.sql`SELECT count(*) AS c FROM work_calendars WHERE is_active AND is_default`);
    const hol = await this.n(Prisma.sql`SELECT count(*) AS c FROM holidays h JOIN work_calendars w ON w.id = h.calendar_id WHERE w.is_default AND h.date >= date_trunc('year', now())::date`);
    const sla = await this.n(Prisma.sql`SELECT count(*) AS c FROM sla_rule_sets`);
    const wts = await this.n(Prisma.sql`SELECT count(*) AS c FROM weight_sets WHERE status::text = 'published'`);
    const mail = await this.n(Prisma.sql`SELECT count(*) AS c FROM settings WHERE key = 'mail.notification_kinds'`);
    const rules = await this.guarded('alert_rules', Prisma.sql`SELECT count(*) AS c FROM alert_rules WHERE enabled`);
    const links = await this.guarded('register_links', Prisma.sql`SELECT count(*) AS c FROM register_links`);
    const budgets = await this.n(Prisma.sql`SELECT coalesce(sum(jsonb_array_length(CASE WHEN jsonb_typeof(value -> 'lines') = 'array' THEN value -> 'lines' ELSE '[]'::jsonb END)), 0) AS c FROM settings WHERE key = 'finance.budgets'`);
    const staff = await this.n(Prisma.sql`SELECT count(*) AS c FROM users WHERE status::text = 'active' AND deleted_at IS NULL`);
    const sw = await this.db.tx.$queryRaw<{ smtp: boolean; web_push: boolean; jobs: boolean }[]>(Prisma.sql`
      SELECT public.integration_switch_allowed('smtp') AS smtp,
             public.integration_switch_allowed('web_push') AS web_push,
             public.integration_switch_allowed('jobs') AS jobs`)
      .catch(() => [{ smtp: false, web_push: false, jobs: true }]);
    const gate = await this.db.tx.$queryRaw<{ allowed: boolean }[]>(Prisma.sql`
      SELECT coalesce((public.license_gate_check('seat', NULL) ->> 'allowed')::boolean, false) AS allowed`)
      .catch(() => [{ allowed: false }]);
    // mail_outbox / installation backup tables are closed to direct app reads;
    // the counts come through the definer door (999604).
    const counts = await this.db.tx.$queryRaw<{ j: { mail_queued: number; backups_ok: number; restore_drills_ok: number } }[]>(
      Prisma.sql`SELECT public.start_checklist_counts_json() AS j`);
    const queued = counts[0]?.j.mail_queued ?? 0;
    const backups = counts[0]?.j.backups_ok ?? 0;
    const drills = counts[0]?.j.restore_drills_ok ?? 0;
    const items: StartChecklistItem[] = [
      { key: 'calendar', done: cal > 0, count: cal, link: '/admin/settings/sla/calendar' },
      { key: 'holidays', done: hol > 0, count: hol, link: '/admin/settings/sla/calendar' },
      { key: 'sla_rules', done: sla > 0, count: sla, link: '/admin/settings/sla/rules' },
      { key: 'weights', done: wts > 0, count: wts, link: '/admin/settings/sla/weights' },
      { key: 'mail_kinds', done: mail > 0, count: mail, link: '/admin/settings/alerts/mail' },
      { key: 'alert_rules', done: rules > 0, count: rules, link: '/admin/settings/alerts/rules' },
      { key: 'register_links', done: links > 0, count: links, link: '/admin/settings/registers/columns' },
      { key: 'budgets', done: budgets > 0, count: budgets, link: '/admin/settings/screens/finance-hub' },
      { key: 'staff', done: staff > 1, count: staff, link: '/admin/settings/security/staff' },
      { key: 'mail_sending', done: sw[0]?.smtp === true, count: queued, link: '/admin/settings/data/schedules' },
      { key: 'web_push', done: sw[0]?.web_push === true, count: sw[0]?.web_push ? 1 : 0, link: '/admin/settings/data/schedules' },
      { key: 'background_jobs', done: sw[0]?.jobs === true, count: sw[0]?.jobs ? 1 : 0, link: '/admin/settings/data/schedules' },
      { key: 'license', done: gate[0]?.allowed === true, count: gate[0]?.allowed ? 1 : 0, link: '/admin/settings/data/sales' },
      { key: 'backup', done: backups > 0 && drills > 0, count: backups, link: '/admin/settings/client-setup/checklist' },
    ];
    return { items, done: items.filter((i) => i.done).length, total: items.length };
  }
}
