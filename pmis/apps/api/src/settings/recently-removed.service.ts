import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { DbService } from '../db/db.service';

export interface RemovedItem {
  kind: 'matrix_cell' | 'user' | 'custom_field' | 'template' | 'alert_rule' | 'saved_view';
  label: string;
  removed_at: string | null;
  removed_by: string | null;
}

/**
 * WH-29 (contract 0.15.1515): the read-only "Recently removed" index. A removal here is a row left inactive, retired or
 * tombstoned, never a hard delete: retired matrix cells (their task definition is inactive), deleted users (tombstone,
 * 0088), inactive register fields (custom fields, 0018), retired library templates (0150), disabled alert rules (0341)
 * and deactivated saved views (0064). Times and actors come from the row itself; a table with no timestamps (register
 * fields) reports null. Derived, System Admin only (admin.settings view), nothing is restorable from here: restores
 * stay on the screens that own each kind.
 */
@Injectable()
export class RecentlyRemovedService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async list(auth: AuthContext): Promise<{ items: RemovedItem[] }> {
    await this.access.requireAnyModuleView(auth, ['admin.settings']);
    const rows = await this.db.tx.$queryRaw<{ kind: RemovedItem['kind']; label: string; removed_at: Date | null; removed_by: string | null }[]>(Prisma.sql`
      SELECT * FROM (
        SELECT 'matrix_cell'::text AS kind, td.code || ' level ' || k.level AS label, k.updated_at AS removed_at, up.display_name AS removed_by
          FROM matrix_cells k JOIN task_definitions td ON td.id = k.task_def_id AND NOT td.is_active
          LEFT JOIN users up ON up.id = k.updated_by
        UNION ALL
        SELECT 'user', u.display_name, u.deleted_at, du.display_name FROM users u LEFT JOIN users du ON du.id = u.deleted_by WHERE u.deleted_at IS NOT NULL
        UNION ALL
        SELECT 'custom_field', f.register_key || ' . ' || f.code || ' (' || f.label_en || ')', NULL, NULL FROM register_fields f WHERE NOT f.is_active
        UNION ALL
        SELECT 'template', tp.code || ' v' || tp.version || ' (' || tp.name_en || ')', tp.retired_at, tu.display_name FROM library_form_templates tp LEFT JOIN users tu ON tu.id = tp.retired_by WHERE tp.status = 'retired'
        UNION ALL
        SELECT 'alert_rule', ar.title_en, ar.updated_at, au.display_name FROM alert_rules ar JOIN users au ON au.id = ar.updated_by WHERE NOT ar.enabled
        UNION ALL
        SELECT 'saved_view', sv.name || ' (' || sv.screen_key || ')', coalesce(sv.deactivated_at, sv.updated_at), su.display_name FROM saved_views sv JOIN users su ON su.id = sv.updated_by WHERE NOT sv.is_active
      ) x ORDER BY removed_at DESC NULLS LAST, label LIMIT 100`);
    return { items: rows.map((r) => ({ kind: r.kind, label: r.label, removed_at: r.removed_at ? r.removed_at.toISOString() : null, removed_by: r.removed_by })) };
  }
}
