import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems, type FieldError } from '../common/problem';
import { oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { IMPACT_MAX_DEPTH, siteSpread, successorsOf, walkImpact, type RelatedGroupRow } from './link-impact';
import { EntityRelatedService } from '../relations/entity-related.service';
import { RegistersService } from './registers.service';

const linksSchema = z.object({ procurement_entity_ids: z.array(z.guid()).max(20) }).strict();
const legacySchema = z.object({ dry_run: z.boolean(), reason: z.string().trim().min(3).max(2000).optional() }).strict();

/**
 * Work package P4c (migration 0063, contract 0.12.11): the HLC record names its purchase requests (Q150), the Dismantle order picker (Q114) and the one-time
 * migration of the legacy HLC requests into Procurement drafts (Q139). The database decides every rule; the API checks the module and the region first.
 */
@Injectable()
export class P4cService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly registers: RegistersService,
    private readonly entityRelated: EntityRelatedService,
  ) {}

  /** PUT /registers/hlc/records/{id}/purchase-requests (If-Match): replaces the list; an empty list = every submitted request of the site. */
  async setHlcPurchaseRequests(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const version = parseIfMatch(ifMatch);
    const body = parse(linksSchema, raw);
    await this.registers.get(auth, 'hlc', id);   // 404 unless the caller may see the record in the HLC module
    await this.registers.call<unknown>(auth, Prisma.sql`SELECT hlc_set_pr_links(${id}::uuid, ${version}::int, ${body.procurement_entity_ids}::uuid[]) AS r`);
    return this.registers.get(auth, 'hlc', id);
  }

  /** GET /registers/dismantle/order-options?site_id=&record_type= : the approved, active orders of the site for the part (CW Dismantle / TE Dismantle). */
  async dismantleOrderOptions(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: unknown[] }> {
    await this.access.requireRegions('dismantle', 'view');
    const site = oneParam(q, 'site_id');
    const part = oneParam(q, 'record_type');
    const errs: FieldError[] = [];
    if (!site || !uuidSchema.safeParse(site).success) errs.push({ path: '/site_id', code: 'invalid', message: 'site_id is a uuid.' });
    if (part !== 'cw' && part !== 'te') errs.push({ path: '/record_type', code: 'invalid', message: 'record_type is cw or te.' });
    if (errs.length) throw problems.validation(errs);
    const items = await this.registers.call<unknown[]>(auth, Prisma.sql`SELECT dismantle_order_options(${site}::uuid, ${part}::text) AS r`);
    return { items };
  }

  /** GET /registers/dismantle/rn-options?site_id=&record_type= : the received Warehouse RNs of the part (CW / TE) on the site that close a Dismantle part (0321). */
  async dismantleRnOptions(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: unknown[] }> {
    await this.access.requireRegions('dismantle', 'view');
    const site = oneParam(q, 'site_id');
    const part = oneParam(q, 'record_type');
    const errs: FieldError[] = [];
    if (!site || !uuidSchema.safeParse(site).success) errs.push({ path: '/site_id', code: 'invalid', message: 'site_id is a uuid.' });
    if (part !== 'cw' && part !== 'te') errs.push({ path: '/record_type', code: 'invalid', message: 'record_type is cw or te.' });
    if (errs.length) throw problems.validation(errs);
    const items = await this.registers.call<unknown[]>(auth, Prisma.sql`SELECT dismantle_rn_options(${site}::uuid, ${part}::text) AS r`);
    return { items };
  }

  /** GET /registers/warehouse/order-options?site_id= : the approved, active Procurement orders a PL / OPEN receipt may name (row-level security applies). */
  async warehouseOrderOptions(auth: AuthContext, q: Record<string, unknown>, module = 'warehouse'): Promise<{ items: unknown[] }> {
    await this.access.requireRegions(module, 'view');
    const site = oneParam(q, 'site_id');
    if (site && !uuidSchema.safeParse(site).success) throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'site_id is a uuid.' }]);
    const items = await this.registers.call<unknown[]>(auth, Prisma.sql`SELECT wh_order_options(${site ?? null}::uuid) AS r`);
    return { items };
  }

  /** GET /registers/financial_advances/advance-options?site_id= : the advances an expense or settlement may name (row-level security applies). */
  async advanceOptions(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: unknown[] }> {
    await this.access.requireRegions('financial_advances', 'view');
    const site = oneParam(q, 'site_id');
    if (site && !uuidSchema.safeParse(site).success) throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'site_id is a uuid.' }]);
    const items = await this.registers.call<unknown[]>(auth, Prisma.sql`SELECT fa_advance_options(${site ?? null}::uuid) AS r`);
    return { items };
  }

  /** GET /registers/site-linked/{site_id} (D60 phase 3): the records of a site per register with the records they point to; each register is filtered by the caller's rights. */
  async siteLinked(auth: AuthContext, siteId: string): Promise<{ items: unknown[] }> {
    if (!uuidSchema.safeParse(siteId).success) throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'site_id is a uuid.' }]);
    const items = await this.registers.call<unknown[]>(auth, Prisma.sql`SELECT site_linked_records(${siteId}::uuid) AS r`);
    return { items };
  }

  /** GET /registers/site-relations/{site_id} (L8): the relations map of a site, nodes (registers with records) and edges (declared links with exact counts). Read only. */
  async siteRelations(auth: AuthContext, siteId: string): Promise<{ nodes: unknown[]; edges: unknown[] }> {
    if (!uuidSchema.safeParse(siteId).success) throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'site_id is a uuid.' }]);
    return this.registers.call<{ nodes: unknown[]; edges: unknown[] }>(auth, Prisma.sql`SELECT site_relations_map(${siteId}::uuid) AS r`);
  }

  /** GET /registers/{key}/links (D60): the declared links of the register (field, target register, check on or off). Needs the register view. */
  async registerLinks(auth: AuthContext, key: string): Promise<{ items: unknown[] }> {
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(key)) throw problems.validation([{ path: '/key', code: 'invalid', message: 'A register key.' }]);
    await this.access.requireRegions(key, 'view');
    const items = await this.registers.call<unknown[]>(auth, Prisma.sql`SELECT register_links_of(${key}::text) AS r`);
    return { items };
  }

  /** GET /registers/links/orphans (D60 follow-up, 0660): per declared link, the rows that hold an id that is not a current record of the target. System Admin only (the database checks). */
  async registerLinkOrphans(auth: AuthContext): Promise<{ items: unknown[] }> {
    const r = await this.registers.call<{ items: unknown[] }>(auth, Prisma.sql`SELECT register_link_orphans_report() AS r`);
    return { items: r.items ?? [] };
  }

  /** GET /registers/{key}/link-options/{field}?site_id=&q= (D60): the one generic picker of a declared link; needs the view of the target register. */
  async registerLinkOptions(auth: AuthContext, key: string, field: string, q: Record<string, unknown>): Promise<{ items: unknown[] }> {
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(key)) throw problems.validation([{ path: '/key', code: 'invalid', message: 'A register key.' }]);
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(field)) throw problems.validation([{ path: '/field', code: 'invalid', message: 'A field code.' }]);
    const site = oneParam(q, 'site_id');
    if (site && !uuidSchema.safeParse(site).success) throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'site_id is a uuid.' }]);
    const text = oneParam(q, 'q');
    if (text && text.length > 100) throw problems.validation([{ path: '/q', code: 'invalid', message: 'q is up to 100 characters.' }]);
    await this.access.requireRegions(key, 'view');
    const links = await this.registers.call<{ field: string; target_register: string; target_source?: string }[]>(auth, Prisma.sql`SELECT register_links_of(${key}::text) AS r`);
    const link = links.find((l) => l.field === field);
    if (!link) throw problems.notFound('link');
    // migration 1088: a table link (target_source) names the view register of its source, or '' when the region rule alone decides
    if (link.target_register) await this.access.requireRegions(link.target_register, 'view');
    const items = await this.registers.call<unknown[]>(auth, Prisma.sql`SELECT register_link_options(${key}::text, ${field}::text, ${site ?? null}::uuid, ${text ?? null}::text) AS r`);
    return { items };
  }

  /** GET /registers/{key}/link-suggest/{field}?site_id=&hint= (L2): up to 3 closest records to propose for an empty link field; the same rights as the picker. */
  async registerLinkSuggest(auth: AuthContext, key: string, field: string, q: Record<string, unknown>): Promise<{ items: unknown[] }> {
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(key)) throw problems.validation([{ path: '/key', code: 'invalid', message: 'A register key.' }]);
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(field)) throw problems.validation([{ path: '/field', code: 'invalid', message: 'A field code.' }]);
    const site = oneParam(q, 'site_id');
    if (site && !uuidSchema.safeParse(site).success) throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'site_id is a uuid.' }]);
    const hint = oneParam(q, 'hint');
    if (hint && hint.length > 100) throw problems.validation([{ path: '/hint', code: 'invalid', message: 'hint is up to 100 characters.' }]);
    await this.access.requireRegions(key, 'view');
    const links = await this.registers.call<{ field: string; target_register: string }[]>(auth, Prisma.sql`SELECT register_links_of(${key}::text) AS r`);
    const link = links.find((l) => l.field === field);
    if (!link) throw problems.notFound('link');
    await this.access.requireRegions(link.target_register, 'view');
    const items = await this.registers.call<unknown[]>(auth, Prisma.sql`SELECT register_link_suggest(${key}::text, ${field}::text, ${site ?? null}::uuid, ${hint ?? null}::text) AS r`);
    return { items };
  }

  /** GET /registers/{key}/save-warnings?site_id= with the draft as `data` JSON (L7): the conflicts the record would meet later. A warning only, never a block; same view right as the register. */
  async registerSaveWarnings(auth: AuthContext, key: string, q: Record<string, unknown>): Promise<{ warnings: unknown[] }> {
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(key)) throw problems.validation([{ path: '/key', code: 'invalid', message: 'A register key.' }]);
    const site = oneParam(q, 'site_id');
    if (site && !uuidSchema.safeParse(site).success) throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'site_id is a uuid.' }]);
    const raw = oneParam(q, 'data') ?? '{}';
    let data: Record<string, unknown>;
    try { const v: unknown = JSON.parse(raw); if (!v || typeof v !== 'object' || Array.isArray(v) || raw.length > 4000) throw new Error('x'); data = v as Record<string, unknown>; }
    catch { throw problems.validation([{ path: '/data', code: 'invalid', message: 'data is a JSON object of up to 4000 characters.' }]); }
    await this.access.requireRegions(key, 'view');
    const r = await this.registers.call<{ warnings: unknown[] }>(auth, Prisma.sql`SELECT register_save_warnings(${key}::text, ${site ?? null}::uuid, ${JSON.stringify(data)}::jsonb) AS r`);
    return { warnings: r.warnings ?? [] };
  }

  /** GET /registers/invoices/supplier-options : the active companies of the Contractors list. */
  async invoiceSupplierOptions(auth: AuthContext): Promise<{ items: unknown[] }> {
    await this.access.requireRegions('invoices', 'view');
    const items = await this.registers.call<unknown[]>(auth, Prisma.sql`SELECT invoice_supplier_options() AS r`);
    return { items };
  }

  /** GET /registers/issues/risk-options : the risks an Issue may name as realised (Issues view plus Risks view; the matrix decides the regions). */
  async issueRiskOptions(auth: AuthContext): Promise<{ items: unknown[] }> {
    await this.access.requireRegions('issues', 'view');
    const items = await this.registers.call<unknown[]>(auth, Prisma.sql`SELECT issue_risk_options() AS r`);
    return { items };
  }

  /** GET /registers/risks/{entity_id}/issues : the issues that realise one risk. */
  async riskIssues(auth: AuthContext, entityId: string): Promise<{ items: unknown[] }> {
    await this.access.requireRegions('risks', 'view');
    await this.access.requireRegions('issues', 'view');
    if (!uuidSchema.safeParse(entityId).success) throw problems.validation([{ path: '/entity_id', code: 'invalid', message: 'entity_id is a uuid.' }]);
    const items = await this.registers.call<unknown[]>(auth, Prisma.sql`SELECT risk_realised_issues(${entityId}::uuid) AS r`);
    return { items };
  }

  /**
   * POST /registers/risks/{entity_id}/create-issues (AUD-RG-RSK-CREATE-ISSUE, migration 5139): "Create issue" on a Materialized risk. One Issue draft per affected site that has none
   * yet, made through the normal register save as the caller (the Issues create right, the Matrix and the required fields apply); the issue names the risk. A second press creates nothing.
   */
  async riskCreateIssues(auth: AuthContext, entityId: string): Promise<{ created: { entity_id: string; record_id: string; site_id: string; site_code: string }[]; existing: { site_id: string; site_code: string; entity_id: string | null }[] }> {
    await this.access.requireRegions('risks', 'view');
    await this.access.requireRegions('issues', 'view');
    if (!uuidSchema.safeParse(entityId).success) throw problems.validation([{ path: '/entity_id', code: 'invalid', message: 'entity_id is a uuid.' }]);
    const plan = await this.registers.call<{ risk: { risk_id: string | null; statement: string | null; mitigation_action: string | null; action_owner: string | null }; sites: { site_id: string; site_code: string; exists: boolean; existing_issue_entity_id: string | null }[] }>(
      auth, Prisma.sql`SELECT risk_issue_plan(${entityId}::uuid) AS r`);
    const created: { entity_id: string; record_id: string; site_id: string; site_code: string }[] = [];
    const existing: { site_id: string; site_code: string; entity_id: string | null }[] = [];
    const today = new Date().toISOString().slice(0, 10);
    for (const s of plan.sites) {
      if (s.exists) { existing.push({ site_id: s.site_id, site_code: s.site_code, entity_id: s.existing_issue_entity_id }); continue; }
      const text = [plan.risk.risk_id, plan.risk.statement].filter((x) => x && x.trim() !== '').join(': ') || 'Materialized risk';
      const made = await this.registers.create(auth, 'issues', {
        site_id: s.site_id,
        data: {
          pending_issue: text.slice(0, 2000),
          raised_date: today,
          issue_status: 'Open',
          risk_entity_id: entityId,
          ...(plan.risk.mitigation_action ? { corrective_action: plan.risk.mitigation_action } : {}),
          ...(plan.risk.action_owner ? { owner_user: plan.risk.action_owner } : {}),
        },
      });
      created.push({ entity_id: made.entity_id as string, record_id: made.id as string, site_id: s.site_id, site_code: s.site_code });
    }
    return { created, existing };
  }

  /** GET /registers/procurement/{entity_id}/receipts : the warehouse receipts against an order. */
  async orderReceipts(auth: AuthContext, entityId: string): Promise<{ items: unknown[] }> {
    await this.access.requireRegions('procurement', 'view');
    await this.access.requireRegions('warehouse', 'view');
    if (!uuidSchema.safeParse(entityId).success) throw problems.validation([{ path: '/entity_id', code: 'invalid', message: 'entity_id is a uuid.' }]);
    const items = await this.registers.call<unknown[]>(auth, Prisma.sql`SELECT proc_order_receipts(${entityId}::uuid) AS r`);
    return { items };
  }

  /**
   * GET /registers/{register_key}/{entity_id}/related : the records linked to this one (the database applies the view right of each register and region).
   * LH-2 (0.15.1000): paged with counts. Each group carries `total` (what the caller may read, counted before paging; the database reader returns at most 200
   * per group, `capped` says so), `offset` and the page of `items`. `limit` (1..100, default 10) is the page size; with `group` (`direction:register_key:field`) only
   * that group is returned, from `offset`. The visibility filter runs inside the database reader, before any counting or paging: a record the caller may not read
   * is neither shown nor counted.
   */
  async relatedRecords(auth: AuthContext, key: string, entityId: string, q: Record<string, unknown> = {}): Promise<{ groups: unknown[] }> {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(key)) throw problems.validation([{ path: '/register_key', code: 'invalid', message: 'Not a register key.' }]);
    if (!uuidSchema.safeParse(entityId).success) throw problems.validation([{ path: '/entity_id', code: 'invalid', message: 'entity_id is a uuid.' }]);
    const num = (name: string, min: number, max: number, dflt: number): number => {
      const raw = oneParam(q, name);
      if (raw === undefined || raw === '') return dflt;
      const n = Number(raw);
      if (!Number.isInteger(n) || n < min || n > max) throw problems.validation([{ path: `/${name}`, code: 'invalid', message: `${name} is a whole number from ${min} to ${max}.` }]);
      return n;
    };
    const limit = num('limit', 1, 100, 10), offset = num('offset', 0, 100000, 0);
    const group = oneParam(q, 'group');
    if (group !== undefined && !/^(to|from):[a-z][a-z0-9_]{0,63}:[a-z][a-z0-9_]{0,63}$/.test(group)) throw problems.validation([{ path: '/group', code: 'invalid', message: 'group is direction:register_key:field.' }]);
    await this.access.requireRegions(key, 'view');
    const all = await this.registers.call<{ direction: string; register_key: string; field: string; items: unknown[] }[]>(auth, Prisma.sql`SELECT record_related(${key}::text, ${entityId}::uuid) AS r`);
    const groups = all
      .filter((g) => !group || `${g.direction}:${g.register_key}:${g.field}` === group)
      .map((g) => {
        const start = group ? offset : 0;
        return { ...g, items: g.items.slice(start, start + limit), total: g.items.length, offset: start, capped: g.items.length >= 200 };
      });
    return { groups };
  }

  /**
   * GET /registers/{register_key}/{entity_id}/impact?direction=from|to&depth=1..3 (L-A6): the records a change here can reach through the register links, up to three
   * steps, with the sites they sit on (so the impact across sites is visible). It walks the existing related-records reader, so rights and region rules are the same.
   */
  async linkImpact(auth: AuthContext, key: string, entityId: string, q: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(key)) throw problems.validation([{ path: '/register_key', code: 'invalid', message: 'Not a register key.' }]);
    if (!uuidSchema.safeParse(entityId).success) throw problems.validation([{ path: '/entity_id', code: 'invalid', message: 'entity_id is a uuid.' }]);
    const dir = oneParam(q, 'direction') ?? 'from';
    if (dir !== 'from' && dir !== 'to') throw problems.validation([{ path: '/direction', code: 'invalid', message: 'direction is from or to.' }]);
    const depth = Number(oneParam(q, 'depth') ?? '2');
    if (!Number.isInteger(depth) || depth < 1 || depth > IMPACT_MAX_DEPTH) throw problems.validation([{ path: '/depth', code: 'invalid', message: `depth is 1 to ${IMPACT_MAX_DEPTH}.` }]);
    await this.access.requireRegions(key, 'view');
    const rec = await this.db.tx.$queryRaw<{ site_id: string | null }[]>(Prisma.sql`SELECT site_id::text AS site_id FROM register_records WHERE register_key = ${key} AND entity_id = ${entityId}::uuid AND is_current LIMIT 1`);
    if (!rec[0]) throw problems.notFound();
    const rootSite = rec[0].site_id;
    const related = (k: string, e: string) => this.registers.call<RelatedGroupRow[]>(auth, Prisma.sql`SELECT record_related(${k}::text, ${e}::uuid) AS r`);
    const { nodes, truncated } = await walkImpact({ register_key: key, entity_id: entityId }, dir, depth, related);
    const spread = siteSpread(rootSite, nodes);
    const ids = spread.map((x) => x.site_id).filter((x): x is string => !!x);
    const regions = await this.access.regions('sites', 'view');
    const reach = regions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regions}::int[])`;
    const codes = ids.length === 0 || (regions !== null && regions.length === 0) ? [] : await this.db.tx.$queryRaw<{ id: string; site_code: string }[]>(
      Prisma.sql`SELECT s.id::text AS id, s.site_code FROM sites s WHERE s.id = ANY(${ids}::uuid[]) ${reach}`);
    const codeOf = new Map(codes.map((c) => [c.id, c.site_code]));
    return {
      register_key: key, entity_id: entityId, direction: dir, depth, truncated, site_id: rootSite, crosses_site: spread.crosses_site === true,
      sites: spread.map((x) => ({ site_id: x.site_id, site_code: x.site_id ? (codeOf.get(x.site_id) ?? null) : null, count: x.count })),
      nodes,
    };
  }

  /**
   * GET /registers/site-graph/{site_id} (L-A6): the sites that share a contractor company (a task of the same company) or a purchase / work order number (a Procurement record
   * with the same PO/WO number) with this site. Other sites only within the caller's Site Register reach; company names only with the Contractors view; Procurement records
   * only within the Procurement reach (row-level security applies inside the queries). Read only.
   */
  async siteGraph(auth: AuthContext, siteId: string): Promise<Record<string, unknown>> {
    if (!uuidSchema.safeParse(siteId).success) throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'site_id is a uuid.' }]);
    const regions = await this.access.requireRegions('sites', 'view');
    const reach = regions === null ? Prisma.empty : Prisma.sql`AND o.region_id = ANY(${regions}::int[])`;
    const home = await this.db.tx.$queryRaw<{ region_id: number }[]>(Prisma.sql`SELECT region_id FROM sites o WHERE o.id = ${siteId}::uuid ${reach}`);
    if (!home[0]) throw problems.notFound();
    const names = await this.access.hasGrant(auth, 'contractors', 'view');
    const companies = await this.db.tx.$queryRaw<{ party_id: string; name: string; site_id: string; site_code: string; tasks: number }[]>(Prisma.sql`
      SELECT p.id::text AS party_id, p.name, o.id::text AS site_id, o.site_code, count(*)::int AS tasks
      FROM task_instances mine JOIN task_instances t ON t.external_party_id = mine.external_party_id AND t.site_id <> mine.site_id
      JOIN sites o ON o.id = t.site_id AND o.is_active ${reach} JOIN external_parties p ON p.id = mine.external_party_id
      WHERE mine.site_id = ${siteId}::uuid AND mine.external_party_id IS NOT NULL GROUP BY p.id, p.name, o.id, o.site_code ORDER BY p.name, o.site_code LIMIT 300`);
    const orders: { order_no: string; site_id: string; site_code: string; records: number }[] = [];
    const procR = await this.access.regions('procurement', 'view');
    if (procR === null || procR.length > 0) {
      const procReach = procR === null ? Prisma.empty : Prisma.sql`AND (y.is_global OR y.region_id = ANY(${procR}::int[]))`;
      orders.push(...await this.db.tx.$queryRaw<{ order_no: string; site_id: string; site_code: string; records: number }[]>(Prisma.sql`
        SELECT x.data ->> 'po_wo_no' AS order_no, o.id::text AS site_id, o.site_code, count(DISTINCT y.entity_id)::int AS records
        FROM register_records x JOIN register_records y ON y.register_key = 'procurement' AND y.is_current AND y.voided_at IS NULL AND y.data ->> 'po_wo_no' = x.data ->> 'po_wo_no' AND y.site_id <> x.site_id ${procReach}
        JOIN sites o ON o.id = y.site_id AND o.is_active ${reach}
        WHERE x.register_key = 'procurement' AND x.is_current AND x.voided_at IS NULL AND x.site_id = ${siteId}::uuid AND coalesce(x.data ->> 'po_wo_no', '') <> ''
        GROUP BY x.data ->> 'po_wo_no', o.id, o.site_code ORDER BY 1, o.site_code LIMIT 300`));
    }
    const by = <T extends { site_id: string; site_code: string }>(rows: T[], key: (r: T) => string, label: (r: T) => string | null, count: (r: T) => number) => {
      const m = new Map<string, { key: string; label: string | null; sites: { site_id: string; site_code: string; count: number }[] }>();
      for (const r of rows) {
        const g = m.get(key(r)) ?? { key: key(r), label: label(r), sites: [] };
        g.sites.push({ site_id: r.site_id, site_code: r.site_code, count: count(r) });
        m.set(key(r), g);
      }
      return [...m.values()];
    };
    return {
      site_id: siteId,
      companies: by(companies, (r) => r.party_id, (r) => (names ? r.name : null), (r) => r.tasks).map((g) => ({ company_id: g.key, name: g.label, sites: g.sites })),
      orders: by(orders, (r) => r.order_no, () => null, (r) => r.records).map((g) => ({ order_no: g.key, sites: g.sites })),
    };
  }

  /**
   * GET /registers/task-delay/{task_id} (L-A6): what is affected if this task is late: the later tasks of the same site (task predecessors, transitively), and the register
   * records and snags named on the task. Read only; the site's Site Register region applies, the records and snags are filtered as the related panel does.
   */
  async taskDelay(auth: AuthContext, taskId: string): Promise<Record<string, unknown>> {
    if (!uuidSchema.safeParse(taskId).success) throw problems.validation([{ path: '/task_id', code: 'invalid', message: 'task_id is a uuid.' }]);
    const regions = await this.access.requireRegions('sites', 'view');
    const reach = regions === null ? Prisma.empty : Prisma.sql`AND t.region_id = ANY(${regions}::int[])`;
    const me = await this.db.tx.$queryRaw<{ site_id: string; task_def_id: string; state: string }[]>(Prisma.sql`SELECT t.site_id::text AS site_id, t.task_def_id::text AS task_def_id, t.state::text AS state FROM task_instances t WHERE t.id = ${taskId}::uuid ${reach}`);
    if (!me[0]) throw problems.notFound();
    const edges = (await this.db.tx.$queryRaw<{ d: string; p: string }[]>`SELECT task_def_id::text AS d, predecessor_id::text AS p FROM task_predecessors`).map((e): [string, string] => [e.d, e.p]);
    const later = successorsOf(edges, me[0].task_def_id);
    const depthOf = new Map(later.map((x) => [x.def, x.depth]));
    const defIds = later.map((x) => x.def);
    const tasks = defIds.length === 0 ? [] : await this.db.tx.$queryRaw<{ id: string; code: string; name: string; state: string; def: string }[]>(Prisma.sql`
      SELECT t.id::text AS id, d.code, d.name_en AS name, t.state::text AS state, d.id::text AS def FROM task_instances t JOIN task_definitions d ON d.id = t.task_def_id
      WHERE t.site_id = ${me[0].site_id}::uuid AND t.task_def_id = ANY(${defIds}::uuid[]) ${reach} ORDER BY d.sort_order`);
    const related = await this.entityRelated.related(auth, 'task', taskId);
    return {
      task_id: taskId, site_id: me[0].site_id, state: me[0].state,
      later_tasks: tasks.map((x) => ({ id: x.id, code: x.code, name: x.name, state: x.state, depth: depthOf.get(x.def) ?? 1, href: `/sites/${me[0]!.site_id}?task=${x.id}` })),
      related: related.groups,
    };
  }

  /**
   * POST /registers/{key}/link-counts {entity_ids} (L-A7): for the records of one page, how many declared links each fills (`out`) and how many current records of other
   * registers name it (`in`): the roll-up column of the register table. Only records the caller may read in that register are counted for, and the records that name
   * them are counted with row-level security, so a hidden record is not in the number. Read only.
   */
  async linkCounts(auth: AuthContext, key: string, raw: unknown): Promise<{ counts: Record<string, { out: number; in: number }> }> {
    void auth;
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(key)) throw problems.validation([{ path: '/register_key', code: 'invalid', message: 'Not a register key.' }]);
    const body = parse(z.object({ entity_ids: z.array(z.guid()).min(1).max(200) }).strict(), raw);
    const regs = await this.access.requireRegions(key, 'view');
    const reach = regs === null ? Prisma.empty : Prisma.sql`AND (r.is_global OR r.region_id = ANY(${regs}::int[]))`;
    const rows = await this.db.tx.$queryRaw<{ entity_id: string; out: number; inn: number }[]>(Prisma.sql`
      SELECT r.entity_id::text AS entity_id,
        (SELECT count(*) FROM register_links l WHERE l.is_active AND l.register_key = r.register_key AND coalesce(r.data ->> l.field_code, '') <> '')::int AS out,
        (SELECT count(DISTINCT x.entity_id) FROM register_links l JOIN register_records x ON x.register_key = l.register_key AND x.is_current AND x.voided_at IS NULL
           AND (x.data ->> l.field_code) IN (r.entity_id::text, r.id::text) WHERE l.is_active AND l.target_register = r.register_key)::int AS inn
      FROM register_records r WHERE r.register_key = ${key} AND r.is_current AND r.entity_id = ANY(${body.entity_ids}::uuid[]) ${reach}`);
    return { counts: Object.fromEntries(rows.map((r) => [r.entity_id, { out: r.out, in: r.inn }])) };
  }

  /** POST /registers/hlc/legacy-migration: the preview (dry_run) or the run (reason and step-up). */
  async legacyMigration(auth: AuthContext, raw: unknown): Promise<unknown> {
    const body = parse(legacySchema, raw);
    await this.access.requireAdmin('procurement', 'administer');
    if (!body.dry_run) {
      if (!body.reason) throw problems.validation([{ path: '/reason', code: 'required', message: 'A reason of at least 3 characters is required.' }]);
      await this.stepUp.require(auth);
    }
    return this.registers.call<unknown>(auth, Prisma.sql`SELECT hlc_legacy_to_drafts(${body.dry_run}::boolean, ${body.reason ?? null}::text) AS r`);
  }
}
