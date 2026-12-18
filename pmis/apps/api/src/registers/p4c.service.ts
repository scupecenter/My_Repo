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
import { DbDoorService } from "../platform/db-door";
import { RegistersService } from './registers.service';

const linksSchema = z.object({ procurement_entity_ids: z.array(z.guid()).max(20) }).strict();
const legacySchema = z.object({ dry_run: z.boolean(), reason: z.string().trim().min(3).max(2000).optional() }).strict();
// WH-2 (migration 1484): the order lines; extra keys (a later unit cost) pass through untouched.
const orderLineSchema = z.object({ item_code: z.string().trim().min(1).max(60), qty: z.number().positive(), unit: z.string().trim().max(40).optional(), name: z.string().trim().max(200).optional() }).passthrough();
const orderLinesSchema = z.object({ reason: z.string().trim().min(3).max(1000), lines: z.array(orderLineSchema).max(40) }).strict();

/**
 * Work package P4c (migration 0063, contract 0.12.11): the HLC record names its purchase requests (Q150), the Dismantle order picker (Q114) and the one-time
 * migration of the legacy fiber requests into Procurement drafts (Q139). The database decides every rule; the API checks the module and the region first.
 */
@Injectable()
export class P4cService {
  constructor(
    private readonly door: DbDoorService,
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

  /** The dismantle options query: dismantle view, a site uuid and the part (cw or te). */
  private async dismantleQuery(q: Record<string, unknown>): Promise<{ site: string; part: string }> {
    await this.access.requireRegions('dismantle', 'view');
    const site = oneParam(q, 'site_id');
    const part = oneParam(q, 'record_type');
    const errs: FieldError[] = [];
    if (!site || !uuidSchema.safeParse(site).success) errs.push({ path: '/site_id', code: 'invalid', message: 'site_id is a uuid.' });
    if (part !== 'cw' && part !== 'te') errs.push({ path: '/record_type', code: 'invalid', message: 'record_type is cw or te.' });
    if (errs.length) throw problems.validation(errs);
    return { site: site as string, part: part as string };
  }

  /** GET /registers/dismantle/order-options?site_id=&record_type= : the approved, active orders of the site for the part (CW Dismantle / TE Dismantle). */
  async dismantleOrderOptions(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: unknown[] }> {
    const { site, part } = await this.dismantleQuery(q);
    const items = await this.registers.call<unknown[]>(auth, Prisma.sql`SELECT dismantle_order_options(${site}::uuid, ${part}::text) AS r`);
    return { items };
  }

  /** GET /registers/dismantle/rn-options?site_id=&record_type= : the received Warehouse RNs of the part (CW / TE) on the site that close a Dismantle part (0321). */
  async dismantleRnOptions(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: unknown[] }> {
    const { site, part } = await this.dismantleQuery(q);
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

  /** GET /registers/links/health (L3, 8019): per declared link the rows, the dangling ids and the rows with no value, with example records. System Admin only (the database checks). */
  async registerLinkHealth(auth: AuthContext): Promise<{ items: unknown[] }> {
    const r = await this.registers.call<{ items: unknown[] }>(auth, Prisma.sql`SELECT register_link_health(20) AS r`);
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
   * GET /registers/procurement/{entity_id}/order-lines (WH-2, migration 1484, contract 0.15.1484): the order lines with ordered / received (posted) /
   * pending / open, the derived read-only received status, and the record version and state (the editor needs them). NULL from the reader = not visible.
   */
  async orderLineStatus(auth: AuthContext, entityId: string): Promise<Record<string, unknown>> {
    await this.access.requireRegions('procurement', 'view');
    await this.access.requireRegions('warehouse', 'view');
    if (!uuidSchema.safeParse(entityId).success) throw problems.validation([{ path: '/entity_id', code: 'invalid', message: 'entity_id is a uuid.' }]);
    const r = await this.door.queryRows<{ j: Record<string, unknown> | null }[]>(Prisma.sql`SELECT proc_order_line_status(${entityId}::uuid) AS j`);
    if (!r[0]?.j) throw problems.notFound('The order does not exist or is not visible to you.');
    const meta = await this.door.queryRows<{ version: number; state: string }[]>(Prisma.sql`
      SELECT version, state FROM register_records WHERE register_key = 'procurement' AND entity_id = ${entityId}::uuid AND is_current AND state <> 'voided'`);
    return { ...r[0].j, version: meta[0]?.version ?? 0, state: meta[0]?.state ?? 'entry' };
  }

  /** PUT /registers/procurement/{entity_id}/order-lines (If-Match): replaces the lines of a draft order; an approved order is never rewritten. */
  async saveOrderLines(auth: AuthContext, entityId: string, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    await this.access.requireRegions('procurement', 'edit');
    if (!uuidSchema.safeParse(entityId).success) throw problems.validation([{ path: '/entity_id', code: 'invalid', message: 'entity_id is a uuid.' }]);
    const version = parseIfMatch(ifMatch);
    const body = parse(orderLinesSchema, raw);
    await this.registers.call<unknown>(auth, Prisma.sql`SELECT proc_save_order_lines(${entityId}::uuid, ${JSON.stringify(body.lines)}::jsonb, ${version}::int, ${body.reason}::text) AS r`);
    return this.orderLineStatus(auth, entityId);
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

  /** GET /registers/{key}/link-derive/{field}?entity_id= (L1, 8020): the values to copy from the picked record into empty fields, by the rules of Settings. Same rights as the picker. */
  async registerLinkDerive(auth: AuthContext, key: string, field: string, q: Record<string, unknown>): Promise<{ fills: { to_field: string; value: string }[] }> {
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(key)) throw problems.validation([{ path: '/key', code: 'invalid', message: 'A register key.' }]);
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(field)) throw problems.validation([{ path: '/field', code: 'invalid', message: 'A field code.' }]);
    const entity = oneParam(q, 'entity_id');
    if (!entity || !uuidSchema.safeParse(entity).success) throw problems.validation([{ path: '/entity_id', code: 'invalid', message: 'entity_id is a uuid.' }]);
    await this.access.requireRegions(key, 'view');
    const links = await this.registers.call<{ field: string; target_register: string }[]>(auth, Prisma.sql`SELECT register_links_of(${key}::text) AS r`);
    const link = links.find((l) => l.field === field);
    if (!link) throw problems.notFound('link');
    await this.access.requireRegions(link.target_register, 'view');
    return this.registers.call<{ fills: { to_field: string; value: string }[] }>(auth, Prisma.sql`SELECT register_link_derive(${key}::text, ${field}::text, ${entity}::uuid) AS r`);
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
