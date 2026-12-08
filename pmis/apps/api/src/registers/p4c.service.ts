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
import { RegistersService } from './registers.service';

const linksSchema = z.object({ procurement_entity_ids: z.array(z.guid()).max(20) }).strict();
const legacySchema = z.object({ dry_run: z.boolean(), reason: z.string().trim().min(3).max(2000).optional() }).strict();

/**
 * Work package P4c (migration 0063, contract 0.12.11): the HLC record names its purchase requests (Q150), the Dismantle order picker (Q114) and the one-time
 * migration of the legacy HLC requests into Procurement drafts (Q139). The database decides every rule; the API checks the module and the region first.
 */
export const CHAIN_DEPTH = 3;
export const CHAIN_MAX_NODES = 150;
export const CHAIN_MAX_READS = 150;   // record_related calls of one walk
export const CHAIN_MAX_MS = 6000;      // time budget of one walk
export interface OrderChainNode { register_key: string; entity_id: string; record_id: string; record_type: string | null; state: string; site_id: string | null; title: string; depth: number }
export interface OrderChainEdge { from: { register_key: string; entity_id: string }; to: { register_key: string; entity_id: string }; field: string; direction: string }
export interface OrderChain { root: { register_key: string; entity_id: string }; nodes: OrderChainNode[]; edges: OrderChainEdge[]; capped: boolean; capped_reason: 'nodes' | 'reads' | 'time' | null }

@Injectable()
export class P4cService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly registers: RegistersService,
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
   * LNK-S3. GET /registers/procurement/{entity_id}/chain : the chain of one order. The linked records of the order, then the records linked to those (up to 3 steps),
   * each record once, with the link between each pair. Built on record_related, so the view right and region of every register apply inside the database: a record
   * the caller may not read is neither a node nor counted. No table; read only. At most 150 records, 150 reads and 6 s (`capped` says so, `capped_reason` names the limit).
   */
  async orderChain(auth: AuthContext, entityId: string): Promise<OrderChain> {
    if (!uuidSchema.safeParse(entityId).success) throw problems.validation([{ path: '/entity_id', code: 'invalid', message: 'entity_id is a uuid.' }]);
    await this.access.requireRegions('procurement', 'view');
    type Item = { entity_id: string; record_id: string; record_type?: string; state?: string; site_id?: string; title?: string };
    const read = (key: string, id: string) => this.registers.call<{ direction: string; register_key: string; field: string; items: Item[] }[]>(auth, Prisma.sql`SELECT record_related(${key}::text, ${id}::uuid) AS r`);
    const first = await read('procurement', entityId);
    const nodes = new Map<string, OrderChainNode>();
    const edges: OrderChainEdge[] = [];
    const edgeSeen = new Set<string>();
    let capped = false;
    let reason: 'nodes' | 'reads' | 'time' | null = null;
    let reads = 1; // the first read above
    const deadline = Date.now() + CHAIN_MAX_MS;
    const stop = (r: 'nodes' | 'reads' | 'time'): void => { capped = true; reason ??= r; };
    // the order itself: found as a node only when the caller can read it (record_related returns nothing otherwise)
    const rootRows = await this.registers.call<{ record_id: string; record_type: string | null; state: string; site_id: string | null; title: string | null }[]>(auth, Prisma.sql`
      SELECT r.id::text AS record_id, r.record_type, r.state::text AS state, r.site_id::text AS site_id,
             coalesce(nullif(r.data ->> 'po_wo_no', ''), nullif(r.data ->> 'pr_no', ''), left(r.entity_id::text, 8)) AS title
        FROM register_records r WHERE r.register_key = 'procurement' AND r.entity_id = ${entityId}::uuid AND r.is_current AND r.state <> 'voided'`);
    if (rootRows.length === 0) throw problems.notFound();
    const root = rootRows[0]!;
    nodes.set(`procurement:${entityId}`, { register_key: 'procurement', entity_id: entityId, record_id: root.record_id, record_type: root.record_type, state: root.state, site_id: root.site_id, title: root.title ?? entityId.slice(0, 8), depth: 0 });
    let frontier: { key: string; id: string }[] = [{ key: 'procurement', id: entityId }];
    walk: for (let depth = 1; depth <= CHAIN_DEPTH && frontier.length > 0; depth += 1) {
      const next: { key: string; id: string }[] = [];
      for (const f of frontier) {
        const first_ = depth === 1 && f.id === entityId;
        if (!first_) {
          if (reads >= CHAIN_MAX_READS) { stop('reads'); break walk; }
          if (Date.now() > deadline) { stop('time'); break walk; }
          reads += 1;
        }
        const groups = first_ ? first : await read(f.key, f.id);
        for (const g of groups) {
          for (const it of g.items) {
            const nk = `${g.register_key}:${it.entity_id}`;
            const ek = [`${f.key}:${f.id}`, nk].sort().join('|') + `|${g.field}|${g.direction}`;
            if (!nodes.has(nk)) {
              if (nodes.size >= CHAIN_MAX_NODES) { stop('nodes'); continue; }
              nodes.set(nk, { register_key: g.register_key, entity_id: it.entity_id, record_id: it.record_id, record_type: it.record_type ?? null, state: it.state ?? '', site_id: it.site_id ?? null, title: it.title ?? it.entity_id.slice(0, 8), depth });
              next.push({ key: g.register_key, id: it.entity_id });
            }
            if (!edgeSeen.has(ek)) { edgeSeen.add(ek); edges.push({ from: { register_key: f.key, entity_id: f.id }, to: { register_key: g.register_key, entity_id: it.entity_id }, field: g.field, direction: g.direction }); }
          }
        }
      }
      frontier = next;
    }
    return { root: { register_key: 'procurement', entity_id: entityId }, nodes: [...nodes.values()], edges, capped, capped_reason: reason };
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
