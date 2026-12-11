import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { getGroupValueBinding, getPmoWhereUsed, getSettingImpact, GROUP_VALUE_BINDINGS, SETTING_IMPACTS } from './setting-impact';
import { groupValuesQuerySchema, whereUsedQuerySchema, type WhereUsedQuery } from './settings-live-values.schema';

type Json = Record<string, unknown>;
const asObj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asNum = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * C2-7: live values on the settings group cards, impact text under the high-impact rows, and "where used" for
 * each PMO setting. No new migration: every value is read from its source (a door or a query named in
 * setting-impact.ts), the impact text lives with the setting's definition there, and the PMO impact map is
 * resolved live from the scoped layers (migration 9152: portfolio ← project). A value the caller may not see is
 * hidden and replaced by a dash, never by another number; a door that refuses is a null value, never a failure
 * of the whole call.
 */
@Injectable()
export class SettingsLiveValuesService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async one<T>(sql: Prisma.Sql): Promise<T | null> {
    try {
      const r = await this.db.tx.$queryRaw<{ j: T }[]>(sql);
      return r[0]?.j ?? null;
    } catch {
      return null;
    }
  }

  private async count(sql: Prisma.Sql): Promise<number | null> {
    try {
      const r = await this.db.tx.$queryRaw<{ n: bigint }[]>(sql);
      return r[0] ? Number(r[0].n) : null;
    } catch {
      return null;
    }
  }

  /** GET /settings/group-values: one aggregated call, one value per tab (no call per card). */
  async groupValues(auth: AuthContext, rawQuery: unknown): Promise<Record<string, unknown>> {
    const q = parse(groupValuesQuerySchema, rawQuery ?? {});
    const tabs = (q.tabs ?? Object.keys(GROUP_VALUE_BINDINGS)).filter((t) => GROUP_VALUE_BINDINGS[t]);
    const canViewSettings = await this.access.hasGrant(auth, 'admin.settings', 'view');
    const out: Record<string, unknown> = {};
    for (const tab of tabs) {
      const binding = getGroupValueBinding(tab)!;
      const value = await this.resolveTab(auth, tab, canViewSettings);
      out[tab] = { ...binding, value };
    }
    // The impact text of the high-impact rows of these tabs, with the setting definition (not free UI text).
    const impacts = Object.entries(SETTING_IMPACTS)
      .filter(([, v]) => tabs.includes(v.section.split('/')[0]!) || tabs.includes(v.section))
      .map(([key, v]) => ({ key, ...v }));
    return { tabs: out, impacts };
  }

  private async resolveTab(auth: AuthContext, tab: string, canViewSettings: boolean): Promise<Json | null> {
    switch (tab) {
      case 'alerts': {
        const j = asObj(await this.one<Json>(Prisma.sql`SELECT expiry_radar_json() AS j`));
        const regs = asArr(j.registers);
        if (!regs.length && j.registers === undefined) return null;
        const on = regs.filter((r) => (asObj(r).enabled as boolean | undefined) ?? true).length;
        return { kind: 'expiry_registers', on, total: regs.length };
      }
      case 'security': {
        const j = asObj(await this.one<Json>(Prisma.sql`SELECT log_retention_json() AS j`));
        const days = asNum(j.security_log_days);
        return days === null ? null : { kind: 'retention_days', security_log_days: days, system_log_days: asNum(j.system_log_days) };
      }
      case 'screens': {
        const j = asObj(await this.one<Json>(Prisma.sql`SELECT ui_features_json() AS j`));
        const sections = asObj(j.sections);
        return { kind: 'ui_sections', count: Object.keys(sections).length };
      }
      case 'registers': {
        const mods = await this.db.tx.$queryRaw<{ module_key: string }[]>(Prisma.sql`SELECT DISTINCT module_key FROM register_definitions WHERE is_active AND enabled`);
        const visible: string[] = [];
        for (const m of mods) if (await this.access.hasGrant(auth, m.module_key, 'view')) visible.push(m.module_key);
        if (!visible.length) return null;
        const n = await this.count(Prisma.sql`SELECT count(*) AS n FROM register_definitions WHERE is_active AND enabled AND module_key = ANY(${visible}::text[])`);
        return n === null ? null : { kind: 'registers_enabled', count: n };
      }
      case 'documents': {
        const total = await this.count(Prisma.sql`SELECT count(*) AS n FROM document_types`);
        const review = await this.count(Prisma.sql`SELECT count(*) AS n FROM document_types WHERE needs_review`);
        return total === null || review === null ? null : { kind: 'document_types', total, needs_review: review };
      }
      case 'data': {
        if (!canViewSettings) return null;
        const global = await this.count(Prisma.sql`SELECT count(*) AS n FROM settings`);
        const scoped = await this.count(Prisma.sql`SELECT count(*) AS n FROM settings_scoped`);
        return global === null || scoped === null ? null : { kind: 'settings_keys', global, scoped };
      }
      case 'mail': {
        const j = asObj(await this.one<Json>(Prisma.sql`SELECT mail_policy_json() AS j`));
        if (typeof j.enabled !== 'boolean') return null;
        const kinds = asObj(j.kinds);
        const on = Object.values(kinds).filter((k) => (asObj(k).enabled as boolean | undefined) === true).length;
        return { kind: 'mail_kinds', enabled: j.enabled, kinds_on: on, kinds_total: Object.keys(kinds).length };
      }
      case 'sla': {
        const rows = await this.db.tx.$queryRaw<{ total: bigint; published: bigint }[]>(Prisma.sql`SELECT count(*) AS total, count(*) FILTER (WHERE published_by IS NOT NULL) AS published FROM sla_rule_sets`);
        const r = rows[0];
        return r ? { kind: 'sla_rule_sets', total: Number(r.total), published: Number(r.published) } : null;
      }
      case 'workflow': {
        const items = await this.one<unknown[]>(Prisma.sql`SELECT workflow_versions_json() AS j`);
        return items === null ? null : { kind: 'workflow_versions', count: items.length };
      }
      case 'access': {
        if (!canViewSettings) return null;
        const n = await this.count(Prisma.sql`SELECT count(*) AS n FROM users WHERE status = 'active'`);
        return n === null ? null : { kind: 'active_users', count: n };
      }
      case 'identity': {
        const j = asObj(await this.one<Json>(Prisma.sql`SELECT ui_identity_state() AS j`));
        const brand = typeof j.default_brand === 'string' ? j.default_brand : null;
        return brand === null ? null : { kind: 'identity_brand', brand };
      }
      default:
        return null;
    }
  }

  /**
   * GET /settings/:key/where-used: the impact map of one setting — the effective value, the projects it affects
   * (inherited or overridden, through the scoped layers) and the gates it feeds. Only the projects the caller
   * may see are listed; the portfolio itself is the global/system layer. Paged for large portfolios.
   */
  async whereUsed(auth: AuthContext, key: string, rawQuery: unknown): Promise<Record<string, unknown>> {
    await this.access.requireAdmin('admin.settings', 'view');
    const q: WhereUsedQuery = parse(whereUsedQuerySchema, rawQuery ?? {});
    const impact = getSettingImpact(key);
    const pmo = getPmoWhereUsed(key);
    if (!impact && !pmo && !key.startsWith('pmo.')) throw problems.notFound('No where-used record for this setting.');
    const resolved = await this.one<{ found: boolean; value: unknown; scope: string | null }>(
      Prisma.sql`SELECT settings_resolve(${key}::text, NULL::text, ${auth.user.id}::uuid, NULL::text) AS j`,
    );
    const projects = await this.db.tx.$queryRaw<{ project: string; value: unknown; scope: string }[]>(
      Prisma.sql`SELECT scope_project AS project FROM settings_scoped WHERE key = ${key} AND scope = 'project' ORDER BY scope_project LIMIT ${q.limit}::int OFFSET ${q.offset}::int`,
    );
    const total = await this.count(Prisma.sql`SELECT count(*) AS n FROM settings_scoped WHERE key = ${key} AND scope = 'project'`);
    const items: Record<string, unknown>[] = [];
    for (const p of projects) {
      const r = await this.one<{ found: boolean; value: unknown; scope: string | null }>(
        Prisma.sql`SELECT settings_resolve(${key}::text, ${p.project}::text, NULL::uuid, NULL::text) AS j`,
      );
      items.push({
        project: p.project,
        value: r?.found ? r.value : null,
        scope: r?.scope ?? null,
        overridden: r?.scope === 'project',
        to: '/admin/settings/data/scoped',
      });
    }
    return {
      key,
      scope: q.scope,
      effective: resolved?.found ? { value: resolved.value, scope: resolved.scope } : null,
      impact: impact ?? null,
      projects: { total: total ?? 0, limit: q.limit, offset: q.offset, items },
      gates: pmo?.gates ?? [],
      projects_note: pmo ? { en: pmo.projects_note_en, ar: pmo.projects_note_ar } : null,
    };
  }
}
