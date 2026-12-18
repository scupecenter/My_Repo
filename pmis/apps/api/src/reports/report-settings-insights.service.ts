import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { ProblemException } from '../common/problem';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from "../platform/db-door";
import { previewReportSettingImpacts, reportSettingDef, type ReportSettingImpact, type ScheduleKind } from './report-settings.catalogue';
import { renderReportHeaderHtml, type HeaderLogo } from './report-header.preview';

const whereUsedQuerySchema = z.object({ key: z.string().trim().min(1).max(120) }).strict();
const impactPreviewSchema = z.object({ key: z.string().trim().min(1).max(120), proposed: z.unknown() }).strict();
const headerPreviewSchema = z.object({
  header_text_en: z.string().max(500).default(''),
  header_text_ar: z.string().max(500).default(''),
  mail_language: z.enum(['ar', 'en']).default('ar'),
  format: z.enum(['xlsx', 'pdf']).default('xlsx'),
}).strict();

interface ScheduleItem { id: string; name: string; spec?: { pack?: string; view?: unknown; format?: string }; mail?: boolean }
interface WhereUsedEntry { kind: string; label: string; href: string | null; detail: string }

const CACHE_MS = 60_000;

/**
 * C1-10 (migration 10301): impact preview (E2), where-used on report settings (E1 applied to Reports) and
 * the header/logo preview. All three are read-only: the preview writes nothing before the caller saves, and a
 * preview itself is audited so a later save can be tied to it. The general where-used mechanism lives in S2-6;
 * this is the report-settings application of it only, computed on demand over the tables that already hold the
 * uses (the caller's scheduled exports, the settings rows themselves, and report_subscriptions when it exists)
 * with a short in-memory cache. Uses the caller may not read are hidden: schedules are the caller's own, and
 * settings cross-references show only to an admin.settings viewer.
 */
@Injectable()
export class ReportSettingsInsightsService {
  private readonly whereCache = new Map<string, { at: number; value: { key: string; uses: WhereUsedEntry[]; total: number; hidden: number } }>();

  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
  ) {}

  /** Who may read the insight: an admin.settings viewer, or anyone who may view the dashboard. */
  private async requireInsightReader(auth: AuthContext): Promise<boolean> {
    try {
      await this.access.requireAdmin('admin.settings', 'view');
      return true;
    } catch (e) {
      if (e instanceof ProblemException) {
        await this.access.requireRegions('dashboard', 'view');
        return false;
      }
      throw e;
    }
  }

  private async settingValue(key: string): Promise<unknown> {
    const r = await this.door.queryRows<{ v: unknown }[]>(Prisma.sql`SELECT value AS v FROM public.settings WHERE key = ${key}::text`);
    return r[0]?.v ?? null;
  }

  private async schedules(auth: AuthContext): Promise<ScheduleItem[]> {
    try {
      const r = await this.door.queryRows<{ r: { items: ScheduleItem[] } }[]>(Prisma.sql`SELECT export_schedules_json() AS r`);
      return r[0]?.r?.items ?? [];
    } catch {
      return [];
    }
  }

  private scheduleKindsOf(s: ScheduleItem): ScheduleKind[] {
    const kinds: ScheduleKind[] = ['all'];
    if (s.spec?.pack === 'weekly') kinds.push('pack');
    if (s.spec?.view) kinds.push('view');
    if (s.mail === true) kinds.push('mail');
    return kinds;
  }

  private async subscriptionCount(scheduleIds: string[]): Promise<number> {
    if (!scheduleIds.length) return 0;
    const exists = await this.door.queryRows<{ c: string | null }[]>(Prisma.sql`SELECT to_regclass('public.report_subscriptions') AS c`);
    if (!exists[0]?.c) return 0;
    const r = await this.door.queryRows<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM public.report_subscriptions WHERE schedule_id = ANY (${scheduleIds}::uuid[]) AND paused = false`);
    return r[0]?.n ?? 0;
  }

  /** GET /settings/reports/where-used?key= : the live uses of one report setting, with deep links. */
  async whereUsed(auth: AuthContext, query: Record<string, unknown>): Promise<{ key: string; uses: WhereUsedEntry[]; total: number; hidden: number }> {
    const q = parse(whereUsedQuerySchema, query);
    const def = reportSettingDef(q.key);
    if (!def) throw problems.validation([{ path: '/key', code: 'invalid', message: 'Unknown report setting.' }]);
    const cached = this.whereCache.get(`${auth.user.id}:${q.key}`);
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
    // Throws when the caller may neither view admin.settings nor view the dashboard.
    const isAdmin = await this.requireInsightReader(auth);
    const uses: WhereUsedEntry[] = [];
    let hidden = 0;
    const all = await this.schedules(auth);
    const matching = all.filter((s) => def.scheduleKinds.some((k) => this.scheduleKindsOf(s).includes(k)));
    for (const s of matching.slice(0, 20)) {
      uses.push({ kind: 'schedule', label: s.name, href: '/exports/schedules', detail: `Scheduled export (${s.spec?.pack === 'weekly' ? 'weekly pack' : s.spec?.view ? 'saved view' : 'Master'})${s.mail ? ', mails its owner' : ''}.` });
    }
    if (matching.length > 20) hidden += matching.length - 20;
    if (isAdmin) {
      const refs = await this.door.queryRows<{ key: string }[]>(Prisma.sql`SELECT key FROM public.settings WHERE key <> ${q.key}::text AND strpos(value::text, ${q.key}::text) > 0 ORDER BY key LIMIT 20`);
      for (const r of refs) uses.push({ kind: 'setting', label: r.key, href: null, detail: 'Another setting reads this key.' });
    } else {
      const refs = await this.door.queryRows<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM public.settings WHERE key <> ${q.key}::text AND strpos(value::text, ${q.key}::text) > 0`);
      hidden += refs[0]?.n ?? 0;
    }
    const subs = await this.subscriptionCount(matching.map((s) => s.id));
    if (subs > 0) uses.push({ kind: 'subscription', label: `${subs} subscription(s)`, href: '/reports/subscriptions', detail: 'Self-subscriptions on the schedules this setting touches.' });
    const value = { key: q.key, uses, total: uses.length + hidden, hidden };
    this.whereCache.set(`${auth.user.id}:${q.key}`, { at: Date.now(), value });
    return value;
  }

  /** POST /settings/reports/impact-preview: what a new value would change, before saving. Read-only; audited. */
  async impactPreview(auth: AuthContext, raw: unknown): Promise<{ key: string; current: unknown; proposed: unknown; impacts: ReportSettingImpact[]; requires_confirmation: boolean; audit_note: string }> {
    await this.requireInsightReader(auth);
    const enabled = await this.settingValue('reports.impact_preview_enabled');
    if (enabled === false) throw problems.forbidden('action_forbidden', 'The impact preview is switched off in the report settings.');
    const b = parse(impactPreviewSchema, raw);
    const def = reportSettingDef(b.key);
    if (!def) throw problems.validation([{ path: '/key', code: 'invalid', message: 'Unknown report setting.' }]);
    const current = (await this.settingValue(b.key)) ?? def.defaultValue;
    const all = await this.schedules(auth);
    const matching = all.filter((s) => def.scheduleKinds.some((k) => this.scheduleKindsOf(s).includes(k)));
    const subs = await this.subscriptionCount(matching.map((s) => s.id));
    let graded;
    try {
      graded = previewReportSettingImpacts(b.key, current, b.proposed, { schedules: matching.length, subscriptions: subs });
    } catch {
      throw problems.validation([{ path: '/proposed', code: 'invalid', message: `The proposed value is not a valid value for ${b.key}.` }]);
    }
    await this.door.execute(
      Prisma.sql`INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after) VALUES ('report_setting_impact_preview'::text, 'setting'::text, ${b.key}::text, ${auth.user.id}::uuid, ${JSON.stringify({ key: b.key, current, proposed: b.proposed, requires_confirmation: graded.requires_confirmation, impacts: graded.impacts.length })}::jsonb)`,
    );
    return {
      key: b.key,
      current,
      proposed: b.proposed,
      impacts: graded.impacts,
      requires_confirmation: graded.requires_confirmation,
      audit_note: 'This preview is audited. When you save afterwards, put "after impact preview" in the save reason so the save ties to this preview.',
    };
  }

  /** POST /settings/reports/header-preview: the A4 header with the workspace logo, as the export prints it. Read-only. */
  async headerPreview(auth: AuthContext, raw: unknown): Promise<{ html: string; logo: HeaderLogo; format: string }> {
    await this.requireInsightReader(auth);
    const b = parse(headerPreviewSchema, raw);
    let logo: HeaderLogo = { present: false, url: null };
    try {
      const r = await this.door.queryRows<{ j: { logo?: { enabled?: boolean; version?: number; key?: string } | null } }[]>(Prisma.sql`SELECT ui_identity_state() AS j`);
      const asset = r[0]?.j?.logo;
      if (asset && asset.enabled === true) logo = { present: true, url: `/ui/assets/${asset.key ?? 'logo'}?v=${asset.version ?? 0}` };
    } catch {
      logo = { present: false, url: null };
    }
    return { html: renderReportHeaderHtml(b, logo), logo, format: b.format };
  }
}
