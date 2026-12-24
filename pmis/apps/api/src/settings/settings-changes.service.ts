import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { decodeCursor, encodeCursor } from '../common/cursor';
import { parse } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import { settingsChangesQuerySchema } from './settings-changes.schema';

/**
 * C2-6: server-side filtering of the 'recent changes' list on the settings home page (last 7
 * days, excluding my changes). The list reads the audit rows the settings saves already write,
 * through the same reader (`log_audit_read`) as the Audit Log screen — the page no longer filters
 * in the browser. The whole list is hidden from anyone without the audit read right (the
 * `admin.settings` view, as in the change log), and a change to a setting the caller may not see
 * is never sent (the reader enforces that). The list is served by the partial index of migration
 * 10360; no new table and no new row.
 */
@Injectable()
export class SettingsChangesService {
  constructor(private readonly db: DbCallService, private readonly access: AccessService) {}

  /** GET /settings/changes?days=7&exclude_mine=true&section=&limit=50&cursor= */
  async list(auth: AuthContext, raw: Record<string, unknown>) {
    await this.access.requireModuleView(auth, 'admin.settings');
    const q = parse(settingsChangesQuerySchema, raw);
    const limit = q.limit;
    const from = new Date(Date.now() - q.days * 24 * 60 * 60 * 1000).toISOString();
    const decoded = q.cursor ? decodeCursor(q.cursor, 2) : null;
    const section = q.section?.trim() ?? null;
    const sectionLike = section === null ? null : `${section}.%`;
    const filters: Record<string, unknown> = { entity_type: 'setting', from };
    if (decoded) { const [at, id] = decoded as [string, string]; filters.cursor_at = at; filters.cursor_id = id; }
    // The section and exclude_mine filters run after the reader, so read a wider
    // window when either is active or matching rows fall outside the first page.
    const readerLimit = section !== null || q.exclude_mine ? Math.max(limit + 1, 1000) : limit + 1;
    const rawRows = await this.db.rows<{
      id: bigint; at_text: string; actor_id: string | null; action: string; entity_id: string | null;
      before: unknown; after: unknown; reason: string | null;
    }>(Prisma.sql`SELECT a.id, log_ts_text(a.at) AS at_text, a.actor_id, a.action, a.entity_id, a.before, a.after, a.reason
      FROM log_audit_read(${JSON.stringify(filters)}::jsonb, ${readerLimit}::int) a
      WHERE (${section}::text IS NULL OR a.entity_id = ${section}::text OR a.entity_id LIKE ${sectionLike}::text)
      ORDER BY a.at DESC, a.id DESC`);
    // `exclude_mine` is an inequality the reader has no filter for, so it is applied here, after
    // the reader has already enforced what the caller may see.
    const mine = auth.user.id;
    const rows = (q.exclude_mine ? rawRows.filter((r) => r.actor_id !== mine) : rawRows).slice(0, limit + 1);
    const ids = [...new Set(rows.map((r) => r.actor_id).filter((x): x is string => !!x))];
    const users = ids.length === 0 ? [] : await this.db.rows<{ id: string; display_name: string; employee_id: string | null }>(
      Prisma.sql`SELECT id::text AS id, display_name, employee_id FROM users WHERE id = ANY(${ids}::uuid[])`);
    const byId = new Map(users.map((u) => [u.id, u]));
    const more = rows.length > limit;
    const items = (more ? rows.slice(0, limit) : rows).map((r) => ({
      id: Number(r.id), at: r.at_text,
      actor: r.actor_id ? (byId.get(r.actor_id) ?? { id: r.actor_id, display_name: '', employee_id: null }) : null,
      action: r.action, setting: r.entity_id ?? '', reason: r.reason, before: r.before ?? null, after: r.after ?? null,
    }));
    const last = items[items.length - 1];
    return {
      days: q.days, exclude_mine: q.exclude_mine, section: q.section ?? null,
      items,
      page: { limit, next_cursor: more && last !== undefined ? encodeCursor([last.at, String(last.id)]) : null },
    };
  }
}
