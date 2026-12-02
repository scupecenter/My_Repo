import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';

export interface FeatureFlagItem {
  key: string;
  /** 'setting' = a row of `settings` that is a switch; 'ui_feature' = a section of ui.features that has an `enabled` switch. */
  source: 'setting' | 'ui_feature';
  area: string;
  enabled: boolean;
  updated_at: string | null;
}

/**
 * Settings > Data > Feature flags (settings review item 25, read only). Lists every switch the settings table holds, with its state: a row of `settings` whose value is
 * a boolean or an object with a boolean `enabled`, and every section of `ui.features` (seed merged in, so a switch never saved still shows) with a boolean `enabled`.
 * It returns the key and the state only, never the rest of the value. Nothing is written. Needs `admin.settings` view.
 */
@Injectable()
export class FeatureFlagsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async list(): Promise<{ items: FeatureFlagItem[]; total: number; on: number; off: number }> {
    await this.access.requireAdmin('admin.settings', 'view');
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
    }));
    const on = items.filter((i) => i.enabled).length;
    return { items, total: items.length, on, off: items.length - on };
  }
}
