import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

export interface HandoverDto {
  id: string; site_id: string; shift_date: string; shift_label: string; notes: string;
  status: 'draft' | 'submitted'; submitted_at: string | null;
  author: { id: string; display_name: string } | null;
  confirms: { user_id: string; display_name: string; confirmed_at: string }[];
  confirmed_by_me: boolean; created_at: string; updated_at: string;
}

const addSchema = z.object({
  shift_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  shift_label: z.string().trim().min(1).max(60),
  notes: z.string().trim().min(1).max(4000),
  submit: z.boolean().optional(),
}).strict();
const editSchema = z.object({
  shift_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  shift_label: z.string().trim().min(1).max(60),
  notes: z.string().trim().min(1).max(4000),
}).strict();

interface Row {
  id: string; site_id: string; shift_date: Date; shift_label: string; notes: string; status: string;
  submitted_at: Date | null; author_id: string | null; author_name: string | null;
  created_at: Date; updated_at: Date;
}

/**
 * Shift handover log (N-138, migration 2830): end-of-shift notes on a site that the next shift reads and confirms.
 * Reading follows the site's read scope; writing needs the sites edit right in the site's region; confirming needs the read scope.
 * The database doors (shift_handover_add / _update / _submit / _void / _confirm) check both and write.
 */
@Injectable()
export class ShiftHandoverService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  /** The site id, when the caller may see the site (404 otherwise). */
  private async site(rawId: string): Promise<string> {
    const id = parse(uuidSchema, rawId);
    const regions = await this.access.requireRegions('sites', 'view');
    const r = await this.db.tx.$queryRaw<{ region_id: number }[]>`SELECT region_id FROM sites WHERE id = ${id}::uuid`;
    const s = r[0];
    if (!s || (regions !== null && !regions.includes(s.region_id))) throw problems.notFound('The site does not exist or is not visible to you.');
    return id;
  }

  private async rows(siteId: string, me: string): Promise<HandoverDto[]> {
    const rows = await this.db.tx.$queryRaw<Row[]>`
      SELECT h.id::text AS id, h.site_id::text AS site_id, h.shift_date, h.shift_label, h.notes, h.status,
             h.submitted_at, h.author_id::text AS author_id, u.display_name AS author_name, h.created_at, h.updated_at
      FROM shift_handovers h LEFT JOIN users u ON u.id = h.author_id
      WHERE h.site_id = ${siteId}::uuid AND NOT h.hidden
      ORDER BY h.shift_date DESC, h.created_at DESC LIMIT 100`;
    const ids = rows.map((r) => r.id);
    const confirms = ids.length
      ? await this.db.tx.$queryRaw<{ handover_id: string; user_id: string; display_name: string | null; confirmed_at: Date }[]>`
          SELECT c.handover_id::text AS handover_id, c.user_id::text AS user_id, u.display_name, c.confirmed_at
          FROM shift_handover_confirms c LEFT JOIN users u ON u.id = c.user_id
          WHERE c.handover_id = ANY(${ids}::uuid[]) ORDER BY c.confirmed_at`
      : [];
    const byHandover = new Map<string, { user_id: string; display_name: string; confirmed_at: string }[]>();
    for (const c of confirms) {
      const list = byHandover.get(c.handover_id) ?? [];
      list.push({ user_id: c.user_id, display_name: c.display_name ?? '', confirmed_at: c.confirmed_at.toISOString() });
      byHandover.set(c.handover_id, list);
    }
    return rows.map((r) => ({
      id: r.id, site_id: r.site_id,
      shift_date: r.shift_date.toISOString().slice(0, 10), shift_label: r.shift_label, notes: r.notes,
      status: r.status as 'draft' | 'submitted', submitted_at: r.submitted_at?.toISOString() ?? null,
      author: r.author_id ? { id: r.author_id, display_name: r.author_name ?? '' } : null,
      confirms: byHandover.get(r.id) ?? [],
      confirmed_by_me: (byHandover.get(r.id) ?? []).some((c) => c.user_id === me),
      created_at: r.created_at.toISOString(), updated_at: r.updated_at.toISOString(),
    }));
  }

  async list(auth: { user: { id: string } }, rawSite: string) {
    const siteId = await this.site(rawSite);
    const items = await this.rows(siteId, auth.user.id);
    return { site_id: siteId, items };
  }

  async add(auth: { user: { id: string } }, rawSite: string, raw: unknown) {
    const siteId = await this.site(rawSite);
    const b = parse(addSchema, raw);
    const r = await this.db.tx.$queryRaw<{ id: string }[]>`
      SELECT shift_handover_add(${siteId}::uuid, ${b.shift_date ?? null}::date, ${b.shift_label}::text, ${b.notes}::text, ${b.submit === true}::boolean)::text AS id`;
    const id = r[0]!.id;
    return (await this.rows(siteId, auth.user.id)).find((h) => h.id === id) as HandoverDto;
  }

  async update(auth: { user: { id: string } }, rawSite: string, rawId: string, raw: unknown) {
    const siteId = await this.site(rawSite);
    const id = parse(uuidSchema, rawId);
    const b = parse(editSchema, raw);
    await this.db.tx.$executeRaw`SELECT shift_handover_update(${id}::uuid, ${b.shift_date ?? null}::date, ${b.shift_label}::text, ${b.notes}::text)`;
    return (await this.rows(siteId, auth.user.id)).find((h) => h.id === id) as HandoverDto;
  }

  async submit(auth: { user: { id: string } }, rawSite: string, rawId: string) {
    const siteId = await this.site(rawSite);
    const id = parse(uuidSchema, rawId);
    await this.db.tx.$executeRaw`SELECT shift_handover_submit(${id}::uuid)`;
    return (await this.rows(siteId, auth.user.id)).find((h) => h.id === id) as HandoverDto;
  }

  async confirm(auth: { user: { id: string } }, rawSite: string, rawId: string) {
    const siteId = await this.site(rawSite);
    const id = parse(uuidSchema, rawId);
    await this.db.tx.$executeRaw`SELECT shift_handover_confirm(${id}::uuid)`;
    return (await this.rows(siteId, auth.user.id)).find((h) => h.id === id) as HandoverDto;
  }

  async void(rawSite: string, rawId: string): Promise<void> {
    await this.site(rawSite);
    const id = parse(uuidSchema, rawId);
    await this.db.tx.$executeRaw`SELECT shift_handover_void(${id}::uuid)`;
  }
}
