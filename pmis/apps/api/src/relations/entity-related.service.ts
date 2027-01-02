import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { affectedFlows, affectedTriggers, buildGroups, buildImpactPaths, clampImpactDepth, crossControlCard, ENTITY_KINDS, regionAllows, traceValue, unionRegions, type EntityKind, type ImpactFlow, type ImpactNode, type ImpactTrigger, type RawRow, type Regions, type RelatedGroup } from './entity-related.rules';

const ROW_CAP = 200;
type Row = { grp: string; register_key: string | null; record_type?: string | null; region_id: number | null; is_global: boolean | null; site_id: string | null; id: string; title: string | null; state: string | null; href: string | null; task_id?: string | null; order_ref?: string | null };

/**
 * 0.15.904: the records linked to a Site, Company, Task, Snag, Document or Warehouse item, read from the foreign keys that already exist (no table, no
 * new link). Every group is checked with the module view and the region of its own rows; a group the caller may not read is left out whole, with its count, so
 * no id, title or number of it reaches the caller. Register rows are filtered by row-level security as well. The link list of a kind is the CONNECTIONS
 * table below, so a new connection is one entry.
 */
@Injectable()
export class EntityRelatedService implements OnModuleInit {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  /** 999629 (REL-17/25): bind the QR asset CHECK/branch and steering union
   * views once 999685 and the steering tables have landed (fresh install:
   * 999629 replayed before them). */
  async onModuleInit(): Promise<void> {
    try {
      await this.db.tx.$queryRaw`SELECT rel_tail_bind() AS j`;
    } catch {
      // Migrations not applied yet in this boot; the next boot binds.
    }
  }

  /** REL-25 (999629): live family-vs-union parity proof. */
  async engineParity(): Promise<unknown> {
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT engine_family_parity() AS j`;
    return rows[0]?.j;
  }

  /** REL-17 (999630): asset detail + linked register counts; absent O&M asset
   * table answers present=false with the named blocker, never an error. */
  async assetDetail(id: string): Promise<unknown> {
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid', message: 'id is a uuid.' }]);
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT asset_detail_json(${id}::uuid) AS j`;
    return rows[0]?.j;
  }

  /** REL-20 (999630): delete-impact preview counts before any void/delete. */
  async deleteImpact(table: string, id: string): Promise<unknown> {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(table) || !uuidSchema.safeParse(id).success) {
      throw problems.validation([{ path: '/table', code: 'invalid', message: 'table is a table name and id is a uuid.' }]);
    }
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT rel_delete_impact_json(${table}::text, ${id}::uuid) AS j`;
    return rows[0]?.j;
  }

  /** REL-25 (999630): one-family physical copy step with row-count proof. */
  async engineMergeStep(raw: unknown): Promise<unknown> {
    await this.access.requireAdmin('settings', 'edit');
    const b = (raw ?? {}) as { family?: unknown; reason?: unknown };
    const family = typeof b.family === 'string' ? b.family : '';
    const reason = typeof b.reason === 'string' ? b.reason : '';
    if (!['ai48', 'perf57', 'plc15', 'plc22', 'plc28'].includes(family) || reason.trim().length < 3) {
      throw problems.validation([{ path: '/family', code: 'invalid', message: 'family and reason are required.' }]);
    }
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT engine_family_merge_step_json(${family}::text, ${reason}::text) AS j`;
    return rows[0]?.j;
  }

  async related(_auth: AuthContext, kind: string, id: string): Promise<{ kind: EntityKind; groups: RelatedGroup[] }> {
    if (!(ENTITY_KINDS as readonly string[]).includes(kind)) throw problems.validation([{ path: '/kind', code: 'invalid', message: 'Not a kind of record.' }]);
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid', message: 'id is a uuid.' }]);
    const k = kind as EntityKind;
    const anchor = await this.anchor(k, id);
    const mods = new Map<string, Regions>();
    const regs = async (m: string): Promise<Regions> => {
      if (!mods.has(m)) mods.set(m, await this.access.regions(m, 'view'));
      return mods.get(m) as Regions;
    };
    const rows = await this.read(k, id, anchor);
    const defs = await this.db.tx.$queryRaw<{ register_key: string; module_key: string }[]>`SELECT register_key, module_key FROM register_definitions`;
    const modOf = new Map(defs.map((d) => [d.register_key, d.module_key]));
    // daily_plan is its own Matrix module (daily-plan.service), not a register:
    // routing it through the register fallback sent it to 'admin', whose scope
    // refused the whole entity page (403) instead of filtering the group.
    const moduleFor = (grp: string, rk: string | null): string =>
      rk === 'daily_plan' ? 'daily_plan' : rk ? (modOf.get(rk) ?? 'admin') : this.moduleOf(grp);
    const needed = new Set<string>();
    for (const r of rows) needed.add(moduleFor(r.grp, r.register_key));
    const have = new Map<string, Regions>();
    for (const m of needed) have.set(m, await regs(m));
    // Project door (12312), per row module: a linked record of an excluded project is
    // absent from the groups and their counts, exactly as in its own register list.
    const projsOf = new Map<string, string[] | null>();
    for (const m of needed) projsOf.set(m, await this.access.projects(m, 'view'));
    const siteIds = [...new Set(rows.map((r) => r.site_id).filter((x): x is string => !!x))];
    const siteProject = new Map<string, string | null>(siteIds.length
      ? (await this.db.tx.$queryRaw<{ id: string; project_id: string | null }[]>`SELECT id::text AS id, project_id::text AS project_id FROM sites WHERE id = ANY(${siteIds}::uuid[])`).map((s) => [s.id, s.project_id])
      : []);
    const visibleRows = rows.filter((r) => {
      const m = moduleFor(r.grp, r.register_key);
      const projs = projsOf.get(m);
      if (projs === undefined) return false;
      if (projs === null || !r.site_id) return true;
      const projectId = siteProject.get(r.site_id) ?? null;
      return r.is_global === true || (projectId !== null && projs.includes(projectId));
    });
    const raw: RawRow[] = visibleRows.map((r) => ({
      group: r.grp, register_key: r.register_key, region_id: r.region_id, is_global: r.is_global === true,
      item: { id: r.id, title: r.title ?? r.id, state: r.state, href: r.href },
    }));
    const groups = buildGroups(raw, (g, rk, region, glob) => {
      const m = moduleFor(g, rk);
      return regionAllows(have.get(m) ?? [], region, glob);
    }, rows.length >= ROW_CAP);
    return { kind: k, groups };
  }

  /**
   * 12730 (contractors/vendors portal): the related records of ONE company for
   * its own portal member. Same CONNECTIONS read as the internal company
   * anchor, without the internal module/region gates. The party anchor alone
   * is NOT the scope: each row carries its task/order linkage and the caller
   * (portal service) filters to the member's visible scope (live assignment
   * + work actually started, portal_visible_scope) before anything is
   * shown, so company membership alone reveals no record. Hrefs are
   * stripped: internal screens are not portal destinations.
   */
  async relatedForParty(partyId: string): Promise<{ group: string; register_key: string | null; record_type: string | null; id: string; title: string; state: string | null; site_id: string | null; task_id: string | null; order_ref: string | null }[]> {
    if (!uuidSchema.safeParse(partyId).success) throw problems.notFound();
    const rows = await this.read('company', partyId, {});
    return rows.map((r) => ({
      group: r.grp, register_key: r.register_key, record_type: r.record_type ?? null,
      id: r.id, title: r.title ?? r.id, state: r.state,
      site_id: r.site_id, task_id: r.task_id ?? null, order_ref: r.order_ref ?? null,
    }));
  }

  /**
   * Relationship & Trigger Impact View: before editing a record, the multi-level relationship paths around it (existing related readers only,
   * cycle-safe, depth 1-5), the link_triggers and automation_flows that touch the involved registers, and an optional value trace
   * (field+value) from source field through triggers to flows. Read only; no table, no second engine; permissions are inherited from
   * related()/record_related, so a record the caller may not read never appears, with its paths.
   */
  /**
   * REL-17 (999624): the typed link graph of one record of ANY entity kind in
   * the catalogue (asset, warehouse_serial, om_ticket, pm_plan, contract,
   * portfolio, programme, handover_batch, meeting included), read through
   * entity_graph() over record_links. Row-level security of both link ends
   * applies in the database; an unknown kind is a 422, a kind whose source
   * table has not landed yet answers present=false with no edges.
   */
  async graph(_auth: AuthContext, kind: string, id: string): Promise<unknown> {
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(kind)) throw problems.validation([{ path: '/kind', code: 'invalid', message: 'Not a kind of record.' }]);
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid', message: 'id is a uuid.' }]);
    const rows = await this.db.tx.$queryRaw<{ j: { known: boolean } }[]>`SELECT entity_graph(${kind}::text, ${id}::uuid) AS j`;
    const j = rows[0]?.j;
    if (!j || j.known !== true) throw problems.validation([{ path: '/kind', code: 'invalid', message: 'Not a kind of record.' }]);
    return j;
  }

  async impact(auth: AuthContext, kind: string, id: string, q: Record<string, unknown>) {
    const depth = clampImpactDepth(q.depth);
    const field = typeof q.field === 'string' && /^[a-z][a-z0-9_]{0,40}$/.test(q.field) ? q.field : null;
    const value = typeof q.value === 'string' && q.value.length <= 200 ? q.value : null;
    const start: ImpactNode = { key: `${kind}:${id}`, kind, id, title: id, register_key: null, href: null };
    const adjacency = new Map<string, ImpactNode[]>();
    const registers = new Set<string>();
    const expandable = new Map<string, { kind: EntityKind; id: string }>([[start.key, { kind: kind as EntityKind, id }]]);
    const regNodes = new Map<string, { register_key: string; entity_id: string }>();
    let frontier = [start.key];
    for (let d = 0; d < depth && frontier.length; d++) {
      const next: string[] = [];
      for (const key of frontier) {
        const nodes: ImpactNode[] = [];
        const ent = expandable.get(key);
        if (ent) {
          const { groups } = await this.related(auth, ent.kind, ent.id);
          for (const g of groups) {
            if (g.register_key) registers.add(g.register_key);
            for (const item of g.items) {
              const nk = `${g.group}:${g.register_key ?? ''}:${item.id}`;
              nodes.push({ key: nk, kind: g.group, id: item.id, title: item.title, register_key: g.register_key, href: item.href });
              if ((g.group === 'task' || g.group === 'snag' || g.group === 'document') && !expandable.has(nk)) { expandable.set(nk, { kind: g.group, id: item.id }); next.push(nk); }
              if (g.group === 'register' && g.register_key && !regNodes.has(nk)) { regNodes.set(nk, { register_key: g.register_key, entity_id: item.id }); next.push(nk); }
            }
          }
        }
        const reg = regNodes.get(key);
        if (reg) {
          const rows = await this.db.tx.$queryRaw<{ j: { direction: string; register_key: string; field: string; items: { entity_id: string; title: string; state: string }[] }[] }[]>`
            SELECT record_related(${reg.register_key}::text, ${reg.entity_id}::uuid) AS j`;
          for (const g of rows[0]?.j ?? []) {
            registers.add(g.register_key);
            for (const item of g.items ?? []) {
              const nk = `register:${g.register_key}:${item.entity_id}`;
              nodes.push({ key: nk, kind: 'register', id: item.entity_id, title: item.title, register_key: g.register_key, href: `/registers/${g.register_key}?record=${item.entity_id}` });
              if (!regNodes.has(nk)) { regNodes.set(nk, { register_key: g.register_key, entity_id: item.entity_id }); next.push(nk); }
            }
          }
        }
        adjacency.set(key, nodes);
      }
      frontier = [...new Set(next)];
    }
    const { paths, truncated } = buildImpactPaths(start, adjacency, depth);
    const regs = [...registers];
    const impact = regs.length
      ? (await this.db.tx.$queryRaw<{ j: { triggers: ImpactTrigger[]; flows: (ImpactFlow & { link_trigger_ids: string[] })[] } }[]>`
          SELECT automation_impact_json(${regs}::text[], ${[] as string[]}::text[]) AS j`)[0]!.j
      : { triggers: [] as ImpactTrigger[], flows: [] as (ImpactFlow & { link_trigger_ids: string[] })[] };
    const triggers: ImpactTrigger[] = impact.triggers;
    const trig = affectedTriggers(registers, triggers);
    const flowRows = regs.length
      ? (await this.db.tx.$queryRaw<{ j: { triggers: ImpactTrigger[]; flows: (ImpactFlow & { link_trigger_ids: string[] })[] } }[]>`
          SELECT automation_impact_json(${regs}::text[], ${trig.map((t) => t.id)}::text[]) AS j`)[0]!.j.flows
      : [];
    const flows = affectedFlows(registers, new Set(trig.map((t) => t.id)), flowRows);
    return {
      kind, id, depth, truncated,
      registers: regs.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      paths,
      link_triggers: trig,
      automation_flows: flows,
      cross_control: await (async () => {
        const card = crossControlCard(paths, { truncated });
        // Audit the pre-approval card view itself (who saw which sources,
        // including explicit missing sources) through the one audit door.
        await this.db.tx.$queryRaw`SELECT log_audit_write('cross_control_card_view', 'entity', ${id}::text, NULL, ${JSON.stringify({ kind, baseline: card.baseline.length, risk: card.risk.length, allocation: card.allocation.length, missing_sources: card.missing_sources, complete: card.complete, truncated: card.truncated, approval_required: card.approval_required })}::jsonb, NULL)`;
        return card;
      })(),
      trace: field !== null && value !== null ? traceValue(field, value, trig, flows) : [],
    };
  }

  private moduleOf(group: string): string {
    if (group === 'snag') return 'quality';
    if (group === 'warehouse_movement') return 'warehouse';
    if (group === 'company') return 'contractors';
    return 'sites';
  }

  /** The anchor row: it must exist and be readable by the caller, else 404 (a hidden record is not told apart from a missing one). */
  private async anchor(kind: EntityKind, id: string): Promise<{ site_id?: string | null; task_id?: string | null; region_id?: number | null }> {
    const q = async (m: string, rows: { region_id: number | null; site_id?: string | null }[]) => {
      const r = await this.access.requireRegions(m, 'view');
      if (!rows[0] || !regionAllows(r, rows[0].region_id, true)) throw problems.notFound();
      // The anchor itself passes the project door (12312): an excluded project's
      // site/task/snag/document answers 404, never its linked records.
      if (rows[0].site_id) {
        const projs = await this.access.projects(m, 'view');
        if (projs !== null) {
          const s = await this.db.tx.$queryRaw<{ project_id: string | null }[]>`SELECT project_id::text AS project_id FROM sites WHERE id = ${rows[0].site_id}::uuid`;
          const projectId = s[0]?.project_id ?? null;
          if (projectId !== null && !projs.includes(projectId)) throw problems.notFound();
        }
      }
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
    const reg = (where: Prisma.Sql) => Prisma.sql`SELECT 'register' AS grp, r.register_key, r.record_type, r.region_id, r.is_global, r.site_id::text AS site_id, r.task_id::text AS task_id, coalesce(nullif(r.data ->> 'procurement_record_id', ''), nullif(r.data ->> 'procurement_order_id', '')) AS order_ref, r.entity_id::text AS id,
        coalesce(nullif(r.data ->> 'record_code', ''), nullif(r.data ->> 'title', ''), r.entity_id::text) AS title, r.state, '/registers/' || r.register_key || '?record=' || r.entity_id::text AS href
      FROM register_records r WHERE r.is_current AND r.state <> 'voided' AND ${where}`;
    const tasks = (where: Prisma.Sql) => Prisma.sql`SELECT 'task' AS grp, NULL::text AS register_key, NULL::text AS record_type, t.region_id, false AS is_global, t.site_id::text AS site_id, t.id::text AS task_id, NULL::text AS order_ref, t.id::text AS id,
        coalesce(d.code || ' ' || d.name_en, t.id::text) AS title, t.state::text AS state, '/sites/' || t.site_id::text || '?task=' || t.id::text AS href
      FROM task_instances t JOIN task_definitions d ON d.id = t.task_def_id WHERE ${where}`;
    const snags = (where: Prisma.Sql) => Prisma.sql`SELECT 'snag' AS grp, NULL::text AS register_key, NULL::text AS record_type, s.region_id, false AS is_global, s.site_id::text AS site_id, s.task_id::text AS task_id, NULL::text AS order_ref, s.id::text AS id,
        s.title, s.status::text AS state, '/sites/' || s.site_id::text || '?snag=' || s.id::text AS href FROM snags s WHERE ${where}`;
    const docs = (where: Prisma.Sql) => Prisma.sql`SELECT 'document' AS grp, NULL::text AS register_key, NULL::text AS record_type, x.region_id, false AS is_global, x.site_id::text AS site_id, x.task_id::text AS task_id, NULL::text AS order_ref, x.id::text AS id,
        coalesce(dt.name_en, x.id::text) AS title, x.status::text AS state, '/sites/' || x.site_id::text || '?doc=' || x.id::text AS href
      FROM document_slots x JOIN document_types dt ON dt.id = x.doc_type_id WHERE ${where}`;
    // daily_plan is not a register_records register (own daily_plans/daily_plan_rows
    // tables), so it never appeared beside car_dispatcher/financial_advances
    // register rows for the same site. Surface the plans containing the site
    // through the 12707 read door only: app_grants.sql revokes every grant on
    // those tables from the app role (0149), so reading them directly answers
    // permission denied (403) for every caller, admins included.
    // register_key 'daily_plan' routes permission/region checks to its own Matrix module (see moduleFor).
    const plans = (siteId: string) => Prisma.sql`SELECT grp, register_key, region_id, is_global, site_id, id, title, state, href
      FROM daily_plan_related_plans(${siteId}::uuid)`;
    switch (kind) {
      case 'site':
        parts.push(reg(Prisma.sql`r.site_id = ${id}::uuid`), tasks(Prisma.sql`t.site_id = ${id}::uuid`), snags(Prisma.sql`s.site_id = ${id}::uuid`), docs(Prisma.sql`x.site_id = ${id}::uuid`), plans(id),
          Prisma.sql`SELECT 'warehouse_movement' AS grp, NULL::text AS register_key, m.record_type, m.region_id, m.is_global, m.site_id::text AS site_id, m.id::text AS id, m.record_type || ' ' || m.id::text AS title, m.status AS state,
            '/warehouse?movement=' || m.id::text AS href FROM wh_movements m WHERE m.site_id = ${id}::uuid`);
        break;
      case 'task':
        parts.push(reg(Prisma.sql`r.task_id = ${id}::uuid`), snags(Prisma.sql`s.task_id = ${id}::uuid`), docs(Prisma.sql`x.task_id = ${id}::uuid`));
        if (a.site_id) parts.push(plans(a.site_id));
        parts.push(reg(Prisma.sql`r.task_id = ${id}::uuid`), snags(Prisma.sql`s.task_id = ${id}::uuid`), docs(Prisma.sql`x.task_id = ${id}::uuid`),
          // WH-10 (1592): a warehouse document can name its task in its own data (no workflow link)
          reg(Prisma.sql`r.register_key = 'warehouse' AND r.data ->> 'task_id' = ${id}::text`));
        break;
      case 'snag':
        if (a.task_id) parts.push(tasks(Prisma.sql`t.id = ${a.task_id}::uuid`));
        parts.push(reg(Prisma.sql`r.entity_id = (SELECT register_entity_id FROM snags WHERE id = ${id}::uuid)`),
          // WH-10 (1592): a warehouse document can name its snag in its own data
          reg(Prisma.sql`r.register_key = 'warehouse' AND r.data ->> 'snag_id' = ${id}::text`));
        break;
      case 'document':
        if (a.task_id) parts.push(tasks(Prisma.sql`t.id = ${a.task_id}::uuid`));
        break;
      case 'company':
        parts.push(tasks(Prisma.sql`t.external_party_id = ${id}::uuid`), snags(Prisma.sql`s.responsible_party_id = ${id}::uuid`),
          reg(Prisma.sql`(r.external_party_id = ${id}::uuid
            OR EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = r.register_key AND (f.field_type = 'external_team' OR f.code = 'supplier_party_id') AND r.data ->> f.code = ${id})
            OR r.data ->> 'procurement_record_id' IN (SELECT po.entity_id::text FROM register_records po
                 WHERE po.register_key = 'procurement' AND po.is_current AND po.external_party_id = ${id}::uuid)
            OR r.data ->> 'procurement_order_id' IN (SELECT po.entity_id::text FROM register_records po
                 WHERE po.register_key = 'procurement' AND po.is_current AND po.external_party_id = ${id}::uuid))`));
        break;
      default:
        parts.push(Prisma.sql`SELECT 'warehouse_movement' AS grp, NULL::text AS register_key, m.record_type, m.region_id, m.is_global, m.site_id::text AS site_id, m.id::text AS id, m.record_type || ' ' || m.id::text AS title, m.status AS state,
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
