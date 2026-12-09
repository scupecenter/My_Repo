import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';

export interface FeatureFlagItem {
  key: string;
  /** 'setting' = a row of `settings` that is a switch; 'ui_feature' = a section of ui.features that has an `enabled` switch. */
  source: 'setting' | 'ui_feature';
  area: string;
  enabled: boolean;
  updated_at: string | null;
  /** true for a ui_feature section: it can be switched here (needs `admin.feature_flags` edit). A `settings` row is never edited here; its own screen owns it. */
  editable: boolean;
}

/**
 * Settings > Data > Feature flags (settings review item 25, read only). Lists every switch the settings table holds, with its state: a row of `settings` whose value is
 * a boolean or an object with a boolean `enabled`, and every section of `ui.features` (seed merged in, so a switch never saved still shows) with a boolean `enabled`.
 * It returns the key and the state only, never the rest of the value. Nothing is written. Needs `admin.settings` view.
 */
@Injectable()
export class FeatureFlagsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async list(): Promise<{ items: FeatureFlagItem[]; total: number; on: number; off: number; version: number }> {
    await this.access.requireAdmin('admin.settings', 'view');
    const ver = await this.db.tx.$queryRaw<{ v: number }[]>(Prisma.sql`SELECT coalesce((ui_features_json() ->> 'version')::int, 0) AS v`);
    const rows = await this.db.tx.$queryRaw<{ key: string; source: string; enabled: boolean; updated_at: Date | null }[]>(Prisma.sql`
      SELECT s.key, 'setting' AS source,
             CASE WHEN jsonb_typeof(s.value) = 'boolean' THEN (s.value #>> '{}')::boolean ELSE (s.value ->> 'enabled')::boolean END AS enabled,
             s.updated_at
        FROM settings s
       WHERE s.key <> 'ui.features'
         AND (jsonb_typeof(s.value) = 'boolean' OR (jsonb_typeof(s.value) = 'object' AND jsonb_typeof(s.value -> 'enabled') = 'boolean'))
      UNION ALL
      SELECT 'ui.features.' || x.key, 'ui_feature', (x.value ->> 'enabled')::boolean,
             (SELECT u.updated_at FROM settings u WHERE u.key = 'ui.features')
        FROM jsonb_each(coalesce(ui_features_json() -> 'sections', '{}'::jsonb)) AS x(key, value)
       WHERE jsonb_typeof(x.value) = 'object' AND jsonb_typeof(x.value -> 'enabled') = 'boolean'
       ORDER BY 1`);
    const items: FeatureFlagItem[] = rows.map((r) => ({
      key: r.key,
      source: r.source === 'ui_feature' ? 'ui_feature' : 'setting',
      area: r.source === 'ui_feature' ? 'ui' : r.key.split('.')[0]!,
      enabled: r.enabled,
      updated_at: r.updated_at ? r.updated_at.toISOString() : null,
      editable: r.source === 'ui_feature',
    }));
    const on = items.filter((i) => i.enabled).length;
    return { items, total: items.length, on, off: items.length - on, version: ver[0]?.v ?? 0 };
  }

  /**
   * PUT /settings/feature-flags/{key}: switch one `ui.features.<section>` flag. Needs `admin.feature_flags` edit (a new key, given to no profile: System Admin only unless a
   * delegation names it). The write goes through the existing audited door `admin_set_ui_features` (reason, If-Match, closed schema, audit row `ui_features_update`), which also
   * needs `admin.settings` edit for all regions, so this key can only narrow access, never widen it. Only `enabled` changes; the rest of the section is sent back as read.
   * A `settings` row (security switches, guarded keys) is refused: it is edited on the screen that owns it.
   */
  async set(key: string, ifMatch: string | undefined, raw: unknown): Promise<FeatureFlagItem & { version: number }> {
    await this.access.requireAdmin('admin.feature_flags', 'edit');
    const version = parseIfMatch(ifMatch);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw problems.validation([{ path: '/', code: 'invalid', message: 'The body is a JSON object.' }]);
    const { enabled, reason, ...rest } = raw as Record<string, unknown>;
    const errs = [
      ...(typeof enabled === 'boolean' ? [] : [{ path: '/enabled', code: 'invalid', message: 'true or false.' }]),
      ...(typeof reason === 'string' ? [] : [{ path: '/reason', code: 'required', message: 'The reason is text.' }]),
      ...Object.keys(rest).map((k) => ({ path: `/${k}`, code: 'unknown_key', message: 'Unknown key.' })),
    ];
    if (errs.length) throw problems.validation(errs);
    const prefix = 'ui.features.';
    if (!key.startsWith(prefix) || key.length === prefix.length) {
      throw problems.validation([{ path: '/key', code: 'not_editable', message: 'Only an interface feature (ui.features.<section>) is switched here.' }]);
    }
    const section = key.slice(prefix.length);
    const cur = (await this.db.tx.$queryRaw<{ j: { sections?: Record<string, unknown> } }[]>(Prisma.sql`SELECT ui_features_json() AS j`))[0]?.j.sections?.[section];
    if (cur === null || typeof cur !== 'object' || Array.isArray(cur) || typeof (cur as { enabled?: unknown }).enabled !== 'boolean') throw problems.notFound('This flag does not exist.');
    const patch = { sections: { [section]: { ...(cur as Record<string, unknown>), enabled } } };
    const res = (await this.db.tx.$queryRaw<{ j: { version: number } }[]>(
      Prisma.sql`SELECT admin_set_ui_features(${JSON.stringify(patch)}::jsonb, ${reason as string}::text, ${version}::int) AS j`))[0]!.j;
    return { key, source: 'ui_feature', area: 'ui', enabled: enabled as boolean, updated_at: new Date().toISOString(), editable: true, version: res.version };
  }
}
