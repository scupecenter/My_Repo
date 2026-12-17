import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { meetingCarryPutSchema } from './meeting-carry.schema';

interface SettingJson {
  enabled: boolean;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

interface MeetingRow {
  id: string;
  entity_id: string;
  state: string;
  region_id: number | null;
  title: string | null;
  meeting_date: string | null;
  rows: unknown;
}

const rowsOf = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);

/**
 * Item 29 (contract 0.15.6021): the switch `meetings.carry_over` (off by default) and the "Carry open actions" button of a meeting. The reads run as the caller under the
 * region rules, so a meeting the caller cannot see answers 404. The write goes through the database function meeting_carry_actions, which saves through the register's own
 * edit door (rights, region, entry state, lock and field rules of a normal edit). Its EXECUTE grant is given separately; until then the button answers "not available".
 */
@Injectable()
export class MeetingCarryService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(c: SettingJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (c.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${c.updated_by}::uuid`;
      updated_by = { id: c.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { ...c, updated_by };
  }

  /** GET /settings/meeting-carry-over */
  async getSetting() {
    await this.access.requireAdmin('admin.settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: SettingJson }[]>`SELECT meeting_carry_over_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/meeting-carry-over */
  async putSetting(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, enabled } = parse(meetingCarryPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: SettingJson }[]>(Prisma.sql`
      SELECT admin_save_meeting_carry_over(${enabled}::boolean, ${reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  private async enabled(): Promise<boolean> {
    const r = await this.db.tx.$queryRaw<{ j: SettingJson }[]>`SELECT meeting_carry_over_json() AS j`;
    return r[0]?.j.enabled === true;
  }

  private async meeting(id: string): Promise<MeetingRow> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<MeetingRow[]>`
      SELECT id::text AS id, entity_id::text AS entity_id, state, region_id, data ->> 'title' AS title, data ->> 'meeting_date' AS meeting_date, data -> 'action_items_list' AS rows
      FROM register_records WHERE id = ${id}::uuid AND register_key = 'meetings'`;
    if (!r[0]) throw problems.notFound('The meeting does not exist or is not visible to you.');
    return r[0];
  }

  /** The previous meeting of the same series: same title and region, the latest one dated before this one. Read as the caller. */
  private async previous(m: MeetingRow): Promise<MeetingRow | null> {
    if (!m.title?.trim() || !m.meeting_date) return null;
    const r = await this.db.tx.$queryRaw<MeetingRow[]>`
      SELECT p.id::text AS id, p.entity_id::text AS entity_id, p.state, p.region_id, p.data ->> 'title' AS title, p.data ->> 'meeting_date' AS meeting_date, p.data -> 'action_items_list' AS rows
      FROM register_records p
      WHERE p.register_key = 'meetings' AND p.is_current AND p.state <> 'voided' AND p.entity_id <> ${m.entity_id}::uuid
        AND p.region_id IS NOT DISTINCT FROM ${m.region_id}::int AND p.data ->> 'title' = ${m.title} AND (p.data ->> 'meeting_date') < ${m.meeting_date}
      ORDER BY p.data ->> 'meeting_date' DESC, p.created_at DESC LIMIT 1`;
    return r[0] ?? null;
  }

  /** GET /registers/meetings/records/:id/carry-state: what the button would do, and where the actions of this meeting were carried to. */
  async state(_auth: AuthContext, id: string) {
    const m = await this.meeting(id);
    const enabled = await this.enabled();
    const prev = await this.previous(m);
    const closedRows = await this.db.tx.$queryRaw<{ code: string }[]>`SELECT code FROM list_values WHERE catalogue_code = 'ActionStatus' AND 'closed' = ANY (groups)`;
    const closed = new Set(closedRows.map((x) => x.code));
    const mine = new Set(rowsOf(m.rows).map((x) => (typeof x.carried_from === 'string' ? x.carried_from : '')));
    let open = 0;
    let carried = 0;
    if (prev) {
      rowsOf(prev.rows).forEach((x, i) => {
        if (closed.has(typeof x.status === 'string' ? x.status : 'Open')) return;
        if (mine.has(`${prev.entity_id}#${i + 1}`)) carried += 1;
        else open += 1;
      });
    }
    const editRegions = await this.access.regions('meetings', 'edit');
    const mayEdit = editRegions === null || (m.region_id !== null && editRegions.includes(m.region_id));
    const to = await this.db.tx.$queryRaw<{ id: string; title: string | null; meeting_date: string | null; rows: unknown }[]>`
      SELECT c.id::text AS id, c.data ->> 'title' AS title, c.data ->> 'meeting_date' AS meeting_date, c.data -> 'action_items_list' AS rows
      FROM register_records c
      WHERE c.register_key = 'meetings' AND c.is_current AND c.state <> 'voided' AND c.entity_id <> ${m.entity_id}::uuid AND c.data::text LIKE ${'%' + m.entity_id + '#%'}`;
    const carried_to = to.flatMap((c) => rowsOf(c.rows).flatMap((x) => {
      const tag = typeof x.carried_from === 'string' ? x.carried_from : '';
      return tag.startsWith(`${m.entity_id}#`) ? [{ row: Number(tag.slice(m.entity_id.length + 1)), record_id: c.id, title: c.title, meeting_date: c.meeting_date }] : [];
    })).filter((x) => Number.isInteger(x.row));
    return {
      enabled,
      can_carry: enabled && m.state === 'entry' && mayEdit && !!prev && open > 0,
      previous: prev ? { id: prev.id, title: prev.title, meeting_date: prev.meeting_date } : null,
      open_count: open,
      carried_count: carried,
      carried_to,
    };
  }

  /** POST /registers/meetings/records/:id/carry-actions */
  async carry(_auth: AuthContext, id: string) {
    await this.meeting(id);
    if (!(await this.enabled())) {
      throw new ProblemException(409, 'invalid_transition', { detail: 'Carrying open actions is switched off (Settings > Registers > Meetings).' });
    }
    try {
      const r = await this.db.tx.$queryRaw<{ j: { carried: number; skipped: number; previous_entity_id: string | null } }[]>`SELECT meeting_carry_actions(${id}::uuid) AS j`;
      return r[0]!.j;
    } catch (e) {
      if (/permission denied for function meeting_carry_actions/.test((e as Error).message)) {
        throw new ProblemException(403, 'action_forbidden', { detail: 'Carrying open actions is not available yet: its database permission has not been given.' });
      }
      throw e;
    }
  }

  /** GET /registers/meetings/records/:id/carried-to (contract 0.15.9877): the later meetings the open actions of this meeting were carried to. Derived from the carried_from tags, read only; admin.settings view. */
  async carriedTo(_auth: AuthContext, id: string) {
    await this.access.requireAdmin('admin.settings', 'view');
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<{ j: { row: number; record_id: string; title: string | null; meeting_date: string | null }[] }[]>`
      SELECT meeting_carried_to(${id}::uuid) AS j`;
    return { items: r[0]?.j ?? [] };
  }
}
