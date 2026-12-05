import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';
import { buildGroups, ENTITY_KINDS, regionAllows, unionRegions, validEntityId, type EntityKind, type RawRow, type Regions, type RelatedGroup } from './entity-related.rules';

const ROW_CAP = 200;
type Row = { grp: string; register_key: string | null; region_id: number | null; is_global: boolean | null; id: string; title: string | null; state: string | null; href: string | null };

/**
 * 0.15.904: the records linked to a Site, Company, Task, Snag, Document or Warehouse item, read from the foreign keys that already exist (no table, no
 * new link). Every group is checked with the module view and the region of its own rows; a group the caller may not read is left out whole, with its count, so
 * no id, title or number of it reaches the caller. Register rows are filtered by row-level security as well. The link list of a kind is the CONNECTIONS
 * table below, so a new connection is one entry.
 */
@Injectable()
export class EntityRelatedService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async related(_auth: AuthContext, kind: string, id: string): Promise<{ kind: EntityKind; groups: RelatedGroup[] }> {
    if (!(ENTITY_KINDS as readonly string[]).includes(kind)) throw problems.validation([{ path: '/kind', code: 'invalid', message: 'Not a kind of record.' }]);
    const k = kind as EntityKind;
    if (!validEntityId(k, id)) throw problems.validation([{ path: '/id', code: 'invalid', message: k === 'region' ? 'id is a region number.' : 'id is a uuid.' }]);
    const anchor = await this.anchor(k, id);
    const mods = new Map<string, Regions>();
    const regs = async (m: string): Promise<Regions> => {
      if (!mods.has(m)) mods.set(m, await this.access.regions(m, 'view'));
      return mods.get(m) as Regions;
    };
    const rows = await this.read(k, id, anchor);
    const defs = await this.db.tx.$queryRaw<{ register_key: string; module_key: string }[]>`SELECT register_key, module_key FROM register_definitions`;
    const modOf = new Map(defs.map((d) => [d.register_key, d.module_key]));
    const needed = new Set<string>();
    for (const r of rows) needed.add(r.register_key ? (modOf.get(r.register_key) ?? 'admin') : this.moduleOf(r.grp));
    const have = new Map<string, Regions>();
    for (const m of needed) have.set(m, await regs(m));
    const raw: RawRow[] = rows.map((r) => ({
      group: r.grp, register_key: r.register_key, region_id: r.region_id, is_global: r.is_global === true,
      item: { id: r.id, title: r.title ?? r.id, state: r.state, href: r.href },
    }));
    const groups = buildGroups(raw, (g, rk, region, glob) => {
      const m = rk ? (modOf.get(rk) ?? 'admin') : this.moduleOf(g);
      return regionAllows(have.get(m) ?? [], region, glob);
    }, rows.length >= ROW_CAP);
    return { kind: k, groups };
  }

  private moduleOf(group: string): string {
    if (group === 'snag') return 'quality';
    if (group === 'warehouse_movement') return 'warehouse';
    if (group === 'company') return 'contractors';
    if (group === 'site') return 'sites';
    return 'sites';
  }

  /** The anchor row: it must exist and be readable by the caller, else 404 (a hidden record is not told apart from a missing one). */
  private async anchor(kind: EntityKind, id: string): Promise<{ site_id?: string | null; task_id?: string | null; region_id?: number | null }> {
    const q = async (m: string, rows: { region_id: number | null }[]) => {
      const r = await this.access.requireRegions(m, 'view');
      if (!rows[0] || !regionAllows(r, rows[0].region_id, true)) throw problems.notFound();
      return rows[0];
    };
    switch (kind) {
      case 'site': return q('sites', await this.db.tx.$queryRaw`SELECT id::text AS site_id, region_id FROM sites WHERE id = ${id}::uuid`);
      case 'task': return q('sites', await this.db.tx.$queryRaw`SELECT site_id::text AS site_id, region_id FROM task_instances WHERE id = ${id}::uuid`);
      case 'document': return q('sites', await this.db.tx.$queryRaw`SELECT site_id::text AS site_id, task_id::text AS task_id, region_id FROM document_slots WHERE id = ${id}::uuid`);
      case 'snag': return q('quality', await this.db.tx.$queryRaw`SELECT site_id::text AS site_id, task_id::text AS task_id, region_id FROM snags WHERE id = ${id}::uuid`);
      case 'company': {
        const a = await this.access.regions('contractors', 'view');
        const b = await this.access.regions('procurement', 'view');
        const u = unionRegions(a, b);
        if (u !== null && u.length === 0) throw problems.forbidden('module_forbidden', 'You cannot use Contractors or Procurement.');
        const rows = await this.db.tx.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM external_parties WHERE id = ${id}::uuid`;
        if (!rows[0]) throw problems.notFound();
        return {};
      }
      case 'contract': {
        // a contract of a contractor (Contractors register, record type contract): the same module rights as the company
        const a = await this.access.regions('contractors', 'view');
        const b = await this.access.regions('procurement', 'view');
        const u = unionRegions(a, b);
        if (u !== null && u.length === 0) throw problems.forbidden('module_forbidden', 'You cannot use Contractors or Procurement.');
        const rows = await this.db.tx.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM external_party_contracts WHERE id = ${id}::uuid`;
        if (!rows[0]) throw problems.notFound();
        return {};
      }
      case 'user': {
        await this.access.requireRegions('users', 'view');
        const rows = await this.db.tx.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM users WHERE id = ${id}::uuid`;
        if (!rows[0]) throw problems.notFound();
        return {};
      }
      case 'cluster': return q('sites', await this.db.tx.$queryRaw`SELECT region_id FROM clusters WHERE id = ${id}::uuid`);
      case 'region': {
        const r = await this.access.requireRegions('sites', 'view');
        if (!regionAllows(r, Number(id), false)) throw problems.notFound();
        const rows = await this.db.tx.$queryRaw<{ id: number }[]>`SELECT id FROM regions WHERE id = ${Number(id)}::int`;
        if (!rows[0]) throw problems.notFound();
        return {};
      }
      default: {
        await this.access.requireRegions('warehouse', 'view');
        const rows = await this.db.tx.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM warehouse_items WHERE id = ${id}::uuid`;
        if (!rows[0]) throw problems.notFound();
        return {};
      }
    }
  }

  private async read(kind: EntityKind, id: string, a: { site_id?: string | null; task_id?: string | null }): Promise<Row[]> {
    const parts: Prisma.Sql[] = [];
    const reg = (where: Prisma.Sql) => Prisma.sql`SELECT 'register' AS grp, r.register_key, r.region_id, r.is_global, r.entity_id::text AS id,
        coalesce(nullif(r.data ->> 'record_code', ''), nullif(r.data ->> 'title', ''), r.entity_id::text) AS title, r.state, '/registers/' || r.register_key || '?record=' || r.entity_id::text AS href
      FROM register_records r WHERE r.is_current AND ${where}`;
    const tasks = (where: Prisma.Sql) => Prisma.sql`SELECT 'task' AS grp, NULL::text AS register_key, t.region_id, false AS is_global, t.id::text AS id,
        coalesce(d.code || ' ' || d.name_en, t.id::text) AS title, t.state::text AS state, '/sites/' || t.site_id::text || '?task=' || t.id::text AS href
      FROM task_instances t JOIN task_definitions d ON d.id = t.task_def_id WHERE ${where}`;
    const snags = (where: Prisma.Sql) => Prisma.sql`SELECT 'snag' AS grp, NULL::text AS register_key, s.region_id, false AS is_global, s.id::text AS id,
        s.title, s.status::text AS state, '/sites/' || s.site_id::text || '?snag=' || s.id::text AS href FROM snags s WHERE ${where}`;
    const docs = (where: Prisma.Sql) => Prisma.sql`SELECT 'document' AS grp, NULL::text AS register_key, x.region_id, false AS is_global, x.id::text AS id,
        coalesce(dt.name_en, x.id::text) AS title, x.status::text AS state, '/sites/' || x.site_id::text || '?doc=' || x.id::text AS href
      FROM document_slots x JOIN document_types dt ON dt.id = x.doc_type_id WHERE ${where}`;
    switch (kind) {
      case 'site':
        parts.push(reg(Prisma.sql`r.site_id = ${id}::uuid`), tasks(Prisma.sql`t.site_id = ${id}::uuid`), snags(Prisma.sql`s.site_id = ${id}::uuid`), docs(Prisma.sql`x.site_id = ${id}::uuid`),
          Prisma.sql`SELECT 'warehouse_movement' AS grp, NULL::text AS register_key, m.region_id, m.is_global, m.id::text AS id, m.record_type || ' ' || m.id::text AS title, m.status AS state,
            '/warehouse?movement=' || m.id::text AS href FROM wh_movements m WHERE m.site_id = ${id}::uuid`);
        break;
      case 'task':
        parts.push(reg(Prisma.sql`r.task_id = ${id}::uuid`), snags(Prisma.sql`s.task_id = ${id}::uuid`), docs(Prisma.sql`x.task_id = ${id}::uuid`));
        break;
      case 'snag':
        if (a.task_id) parts.push(tasks(Prisma.sql`t.id = ${a.task_id}::uuid`));
        parts.push(reg(Prisma.sql`r.entity_id = (SELECT register_entity_id FROM snags WHERE id = ${id}::uuid)`));
        break;
      case 'document':
        if (a.task_id) parts.push(tasks(Prisma.sql`t.id = ${a.task_id}::uuid`));
        break;
      case 'company':
        parts.push(tasks(Prisma.sql`t.external_party_id = ${id}::uuid`), snags(Prisma.sql`s.responsible_party_id = ${id}::uuid`),
          reg(Prisma.sql`EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = r.register_key AND (f.field_type = 'external_team' OR f.code = 'supplier_party_id') AND r.data ->> f.code = ${id})`));
        break;
      case 'contract':
        // the contract record itself, the record of its company, and any record that holds the contract id in one of its fields
        parts.push(reg(Prisma.sql`(r.entity_id = ${id}::uuid OR r.entity_id = (SELECT party_id FROM external_party_contracts WHERE id = ${id}::uuid)
          OR EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = r.register_key AND r.data ->> f.code = ${id}))`));
        break;
      case 'user':
        // the person named on a record (a user or multi-user field), holding its ball, or holding a task or snag
        parts.push(reg(Prisma.sql`(r.ball_in_court_user_id = ${id}::uuid OR EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = r.register_key AND (
            (f.field_type = 'user' AND r.data ->> f.code = ${id}) OR (f.field_type = 'multi_user' AND jsonb_typeof(r.data -> f.code) = 'array' AND (r.data -> f.code) ? ${id}))))`),
          tasks(Prisma.sql`t.ball_in_court_user_id = ${id}::uuid`), snags(Prisma.sql`s.ball_in_court_user_id = ${id}::uuid`));
        break;
      case 'cluster':
        parts.push(Prisma.sql`SELECT 'site' AS grp, NULL::text AS register_key, x.region_id, false AS is_global, x.id::text AS id, x.site_code || ' ' || x.name AS title, NULL::text AS state,
          '/sites/' || x.id::text AS href FROM sites x WHERE x.cluster_id = ${id}::uuid`);
        break;
      case 'region':
        parts.push(Prisma.sql`SELECT 'site' AS grp, NULL::text AS register_key, x.region_id, false AS is_global, x.id::text AS id, x.site_code || ' ' || x.name AS title, NULL::text AS state,
          '/sites/' || x.id::text AS href FROM sites x WHERE x.region_id = ${Number(id)}::int`);
        break;
      default:
        parts.push(Prisma.sql`SELECT 'warehouse_movement' AS grp, NULL::text AS register_key, m.region_id, m.is_global, m.id::text AS id, m.record_type || ' ' || m.id::text AS title, m.status AS state,
          '/warehouse?movement=' || m.id::text AS href FROM wh_movements m JOIN wh_movement_lines l ON l.movement_id = m.id WHERE l.item_id = ${id}::uuid`);
    }
    const out: Row[] = [];
    for (const p of parts) {
      const rows = await this.db.tx.$queryRaw<Row[]>(Prisma.sql`SELECT * FROM (${p}) q LIMIT ${ROW_CAP}`);
      out.push(...rows);
    }
    return out;
  }
}
