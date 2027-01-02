import { regionVisibility } from '../platform/region-visibility';
import { fileLimit } from '../file-limits/file-limits';
import { problems } from '../common/problem';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import {
  cumulativePctError, isPaymentMilestone, paymentMilestoneLink, paymentMilestoneSettings,
  paymentMilestoneShapeErrors, summarizePaymentMilestones,
} from './payment-milestone.rules';
import type { PaymentMilestoneRow } from './payment-milestone.rules';
import {
  cumulativeRetentionError, dlpRoutingErrors, facContractErrors, facReleaseLink,
  facReleaseShapeErrors, isFacRelease, omFacSettings, retentionHeld, summarizeOmFac,
} from './om-fac-retention.rules';
import type { OmFacSummary } from './om-fac-retention.rules';

interface MatchRow {
  order_id: string; po_wo_no: string | null; ordered_qty: number; received_qty: number | null; ordered_value: number; received_value: number | null; invoiced: number | null;
  flags: ('over_received' | 'invoiced_over_received' | 'invoiced_over_ordered')[];
}
interface DuplicateGroup { supplier: string; invoice_no: string; count: number; invoice_ids: string[] }
interface CustodyRow { custodian_user_id: string; name: string | null; open_advances: number; overdue_advances: number; oldest_days: number | null; open_balance: number | null }
export interface FinanceControls {
  tolerance_pct: number; grace_days: number; currency: string;
  match: { orders_checked: number; flagged: number; rows: MatchRow[]; truncated: boolean } | null;
  duplicates: { groups: number; rows: DuplicateGroup[]; truncated: boolean } | null;
  custody: { people: number; rows: CustodyRow[] } | null;
}

/**
 * GR-7, finance controls over the existing registers. Derived: no table and no flag stored. The match warns; refusing a Paid invoice is a separate switch, off by default (assertPaymentAllowed). Every part reads its registers with
 * the region visibility of their own screens and is null when the caller cannot view the register. (a) The 3-way match compares, per order, the quantity
 * of its Contract Quantities lines with the quantity of its posted warehouse receipts and the invoiced amount with the received and ordered values, beyond a
 * tolerance percent (finance_hub.match_tolerance_pct of ui.features). (b) The duplicate check groups invoices (not Cancelled) by supplier and invoice number.
 * (c) The custody report totals the open advances per custodian; the balance follows fin_amounts_visible (the rule of the advances screen), and an advance is
 * overdue after the grace days (finance_hub.settle_warn_days). Approval limits by amount are not part of it.
 */
@Injectable()
export class FinanceControlsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async controls(): Promise<FinanceControls> {
    const s = (await this.db.tx.$queryRaw<{ s: { match_tolerance_pct?: number; settle_warn_days?: number } | null }[]>(
      Prisma.sql`SELECT ui_features_json() -> 'sections' -> 'finance_hub' AS s`))[0]?.s ?? null;
    const tol = typeof s?.match_tolerance_pct === 'number' && s.match_tolerance_pct >= 0 ? s.match_tolerance_pct : 5;
    const grace = typeof s?.settle_warn_days === 'number' && s.settle_warn_days >= 1 ? s.settle_warn_days : 30;
    const [match, duplicates, custody] = await Promise.all([this.match(tol, null), this.duplicates(), this.custody(grace)]);
    return { tolerance_pct: tol, grace_days: grace, currency: 'LYD', match, duplicates, custody };
  }

  /**
   * The payment switch (finance_hub.block_payment of ui.features, default OFF). When it is on and the 3-way match flags the order an invoice bills, saving
   * that invoice as Paid is refused with a reason. Off, or no order on the invoice, or the match not readable by the caller: nothing is refused.
   */
  async assertPaymentAllowed(order: string | null | undefined): Promise<void> {
    if (!order) return;
    const s = (await this.db.tx.$queryRaw<{ s: { match_tolerance_pct?: number; block_payment?: boolean } | null }[]>(
      Prisma.sql`SELECT ui_features_json() -> 'sections' -> 'finance_hub' AS s`))[0]?.s ?? null;
    if (s?.block_payment !== true) return;
    const tol = typeof s.match_tolerance_pct === 'number' && s.match_tolerance_pct >= 0 ? s.match_tolerance_pct : 5;
    const m = await this.match(tol, order);
    const row = m?.rows.find((r) => r.order_id === order);
    if (row) throw problems.validation([{ path: '/data/invoice_state', code: 'payment_blocked', message: `The 3-way match flags this order (${row.flags.join(', ')}). Fix the quantities or amounts, or ask an admin to switch the payment block off.` }]);
  }

  private vis(key: string, alias: string): Promise<Prisma.Sql | null> {
    return regionVisibility(this.access, key, alias);
  }

  /**
   * 12730 (contractors/vendors portal): the same 3-way match, for the PO/WO
   * orders of one company only. The portal service has already proven the
   * orders belong to the caller's party, so the internal register-region
   * visibility does not apply; the comparison itself is this one logic.
   */
  async portalMatch(orderIds: string[]): Promise<FinanceControls['match']> {
    if (orderIds.length === 0) return { orders_checked: 0, flagged: 0, rows: [], truncated: false };
    const s = (await this.db.tx.$queryRaw<{ s: { match_tolerance_pct?: number } | null }[]>(
      Prisma.sql`SELECT ui_features_json() -> 'sections' -> 'finance_hub' AS s`))[0]?.s ?? null;
    const tol = typeof s?.match_tolerance_pct === 'number' && s.match_tolerance_pct >= 0 ? s.match_tolerance_pct : 5;
    const rows: MatchRow[] = [];
    let checked = 0;
    for (const id of [...new Set(orderIds)].slice(0, 200)) {
      const m = await this.match(tol, id, true);
      if (!m) continue;
      checked += m.orders_checked;
      rows.push(...m.rows);
    }
    return { orders_checked: checked, flagged: rows.length, rows, truncated: orderIds.length > 200 };
  }

  private async match(tol: number, only: string | null, portalScope = false): Promise<FinanceControls['match']> {
    const one = (col: string) => (only === null ? Prisma.sql`true` : Prisma.sql`${Prisma.raw(col)} = ${only}`);
    const bv = portalScope ? Prisma.sql`true` : await this.vis('contract_boq', 'r');
    const iv = portalScope ? Prisma.sql`true` : await this.vis('invoices', 'r');
    const wv = portalScope ? Prisma.sql`true` : await this.vis('warehouse', 'r');
    if (bv === null || iv === null) return null;
    const lines = await this.db.tx.$queryRaw<{ po: string; item: string | null; qty: string; price: string | null }[]>(Prisma.sql`
      SELECT r.data ->> 'procurement_record_id' AS po, nullif(r.data ->> 'warehouse_item_id', '') AS item,
             coalesce(nullif(r.data ->> 'contract_qty', '')::numeric, 0) AS qty, nullif(r.data ->> 'unit_price', '') AS price
      FROM public.register_records r
      WHERE r.register_key = 'contract_boq' AND ${bv} AND nullif(r.data ->> 'procurement_record_id', '') IS NOT NULL AND ${one("r.data ->> 'procurement_record_id'")}
        AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)`);
    const recv = wv === null ? [] : await this.db.tx.$queryRaw<{ po: string; item: string; qty: string }[]>(Prisma.sql`
      SELECT r.data ->> 'procurement_order_id' AS po, wl.item_id::text AS item, sum(wl.qty) AS qty
      FROM public.register_records r JOIN public.wh_movements m ON m.entity_id = r.entity_id AND m.status = 'posted' AND m.kind = 'receipt'
        JOIN public.wh_movement_lines wl ON wl.movement_id = m.id
      WHERE r.register_key = 'warehouse' AND ${wv} AND r.is_current AND r.state <> 'voided' AND r.record_type IN ('pl', 'open')
        AND nullif(r.data ->> 'procurement_order_id', '') IS NOT NULL AND ${one("r.data ->> 'procurement_order_id'")}
      GROUP BY 1, 2`);
    const invs = await this.db.tx.$queryRaw<{ po: string; amount: string }[]>(Prisma.sql`
      SELECT r.data ->> 'procurement_record_id' AS po, sum(coalesce(nullif(r.data ->> 'amount', '')::numeric, 0)) AS amount
      FROM public.register_records r
      WHERE r.register_key = 'invoices' AND ${iv} AND nullif(r.data ->> 'procurement_record_id', '') IS NOT NULL AND coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled' AND ${one("r.data ->> 'procurement_record_id'")}
        AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
      GROUP BY 1`);
    const k = 1 + tol / 100;
    const got = new Map(recv.map((x) => [`${x.po}|${x.item}`, Number(x.qty)]));
    const inv = new Map(invs.map((x) => [x.po, Number(x.amount)]));
    const orders = new Map<string, { qty: number; value: number; items: Map<string, { qty: number; price: number }> }>();
    for (const l of lines) {
      const o = orders.get(l.po) ?? { qty: 0, value: 0, items: new Map() };
      const qty = Number(l.qty), price = Number(l.price ?? 0);
      o.qty += qty; o.value += qty * price;
      if (l.item) { const it = o.items.get(l.item) ?? { qty: 0, price }; it.qty += qty; if (price > 0) it.price = price; o.items.set(l.item, it); }
      orders.set(l.po, o);
    }
    const poNos = orders.size === 0 ? [] : await this.db.tx.$queryRaw<{ id: string; po: string | null }[]>(Prisma.sql`
      SELECT r.entity_id::text AS id, r.data ->> 'po_wo_no' AS po FROM public.register_records r
      WHERE r.register_key = 'procurement' AND r.is_current AND r.entity_id::text = ANY(${[...orders.keys()]}::text[])`);
    const no = new Map(poNos.map((p) => [p.id, p.po]));
    const rows: MatchRow[] = [];
    for (const [po, o] of orders) {
      const flags: MatchRow['flags'] = [];
      let receivedQty = 0, receivedValue = 0, over = false;
      for (const [item, it] of o.items) {
        const g = got.get(`${po}|${item}`) ?? 0;
        receivedQty += g; receivedValue += g * it.price;
        if (g > it.qty * k) over = true;
      }
      if (over) flags.push('over_received');
      const invoiced = inv.has(po) ? inv.get(po)! : 0;
      if (wv !== null && invoiced > receivedValue * k && invoiced > 0) flags.push('invoiced_over_received');
      if (invoiced > o.value * k && invoiced > 0) flags.push('invoiced_over_ordered');
      if (flags.length) rows.push({ order_id: po, po_wo_no: no.get(po) ?? null, ordered_qty: o.qty, received_qty: wv === null ? null : receivedQty, ordered_value: round(o.value),
        received_value: wv === null ? null : round(receivedValue), invoiced: round(invoiced), flags });
    }
    rows.sort((a, b) => b.flags.length - a.flags.length || a.order_id.localeCompare(b.order_id));
    return { orders_checked: orders.size, flagged: rows.length, rows: rows.slice(0, fileLimit('finance_scan_max_rows')), truncated: rows.length > fileLimit('finance_scan_max_rows') };
  }

  private async duplicates(): Promise<FinanceControls['duplicates']> {
    const iv = await this.vis('invoices', 'r');
    if (iv === null) return null;
    const rows = await this.db.tx.$queryRaw<{ supplier: string; invoice_no: string; n: number; ids: string[] }[]>(Prisma.sql`
      SELECT min(coalesce(nullif(btrim(r.data ->> 'supplier'), ''), r.data ->> 'supplier_party_id')) AS supplier, min(btrim(r.data ->> 'invoice_no')) AS invoice_no,
             count(*)::int AS n, array_agg(r.entity_id::text ORDER BY r.entity_id) AS ids
      FROM public.register_records r
      WHERE r.register_key = 'invoices' AND ${iv} AND coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled' AND nullif(btrim(r.data ->> 'invoice_no'), '') IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
      GROUP BY coalesce(nullif(r.data ->> 'supplier_party_id', ''), lower(btrim(r.data ->> 'supplier')), ''), lower(btrim(r.data ->> 'invoice_no'))
      HAVING count(*) > 1 ORDER BY count(*) DESC, 2 LIMIT ${fileLimit('finance_scan_max_rows') + 1}`);
    return { groups: rows.length, rows: rows.slice(0, fileLimit('finance_scan_max_rows')).map((r) => ({ supplier: r.supplier, invoice_no: r.invoice_no, count: r.n, invoice_ids: r.ids })), truncated: rows.length > fileLimit('finance_scan_max_rows') };
  }

  private async custody(grace: number): Promise<FinanceControls['custody']> {
    const av = await this.vis('financial_advances', 'r');
    if (av === null) return null;
    const rows = await this.db.tx.$queryRaw<{ uid: string; name: string | null; open: number; overdue: number; oldest: number | null; bal: string | null }[]>(Prisma.sql`
      SELECT r.data ->> 'custodian_user_id' AS uid, max(u.display_name) AS name, count(*)::int AS open,
             (count(*) FILTER (WHERE r.data ->> 'advance_state' IN ('disbursed', 'settlement_in_progress') AND nullif(r.data ->> 'disbursed_date', '')::date < public.cal_today() - ${grace}::int))::int AS overdue,
             (max(public.cal_today() - nullif(r.data ->> 'disbursed_date', '')::date) FILTER (WHERE r.data ->> 'advance_state' IN ('disbursed', 'settlement_in_progress')))::int AS oldest,
             (SELECT b.balance FROM public.finance_custody_balances() b WHERE b.custodian_user_id = max(r.data ->> 'custodian_user_id')) AS bal
      FROM public.register_records r LEFT JOIN public.users u ON u.id::text = r.data ->> 'custodian_user_id'
      WHERE r.register_key = 'financial_advances' AND r.record_type = 'advance' AND ${av} AND nullif(r.data ->> 'custodian_user_id', '') IS NOT NULL
        AND coalesce(r.data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')
        AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
      GROUP BY 1 ORDER BY 5 DESC NULLS LAST, 2`);
    return { people: rows.length, rows: rows.map((r) => ({ custodian_user_id: r.uid, name: r.name, open_advances: r.open, overdue_advances: r.overdue, oldest_days: r.oldest, open_balance: r.bal == null ? null : round(Number(r.bal)) })) };
  }
  private async paymentMilestoneCfg() {
    const s = (await this.db.tx.$queryRaw<{ s: Record<string, unknown> | null }[]>(
      Prisma.sql`SELECT ui_features_json() -> 'sections' -> 'finance_hub' AS s`))[0]?.s ?? null;
    return paymentMilestoneSettings(s);
  }

  /**
   * Payment Milestone linked to contract/PO/IPC (999997), optional from Settings
   * (finance_hub.payment_milestones, default OFF: the fields are inert and nothing is
   * validated or emitted). When ON, a saved invoice that claims a payment milestone
   * (milestone_code / payment_milestone_pct / invoice_kind IPC) is refused with 422 --
   * the save rolls back with the request, as assertPaymentAllowed -- unless the milestone
   * exists in a published workflow version, the linked order (procurement register) or
   * contract (pmo_contracts) exists, the percent is in (0,100] and the cumulative percent
   * for the milestone on the order stays within 100. A valid tranche emits one deduped
   * event through the existing automation_emit_event intake into automation_event_outbox;
   * no parallel table, register or engine.
   */
  async assertPaymentMilestoneLink(rec: Record<string, unknown>): Promise<void> {
    const cfg = await this.paymentMilestoneCfg();
    if (!cfg.enabled) return;
    const data = (rec.data ?? {}) as Record<string, unknown>;
    const link = paymentMilestoneLink(data);
    if (!isPaymentMilestone(link)) return;
    const errors = paymentMilestoneShapeErrors(link);
    if (errors.length) throw problems.validation(errors);
    const milestone = (await this.db.tx.$queryRaw<{ weight_value: string | null }[]>(Prisma.sql`
      SELECT s.weight_value::text AS weight_value
        FROM public.stage_definitions s
        JOIN public.workflow_definitions w ON w.id = s.workflow_id AND w.status = 'published'
       WHERE s.code = ${link.milestoneCode} AND s.is_active
       ORDER BY w.version DESC LIMIT 1`))[0];
    if (!milestone) throw problems.validation([{ path: '/data/milestone_code', code: 'payment_milestone_unknown', message: `Milestone ${link.milestoneCode} does not exist in a published workflow version.` }]);
    if (link.procurementRecordId !== null) {
      const pv = await regionVisibility(this.access, 'procurement', 'r');
      const order = pv === null ? undefined : (await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`
        SELECT EXISTS (SELECT 1 FROM public.register_records r
                        WHERE r.register_key = 'procurement' AND ${pv} AND r.entity_id::text = ${link.procurementRecordId}
                          AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)) AS ok`))[0];
      if (!order?.ok) throw problems.validation([{ path: '/data/procurement_record_id', code: 'payment_milestone_unknown_order', message: 'The linked order (PO) does not exist in the Procurement register.' }]);
    }
    if (link.contractId !== null) {
      const contract = (await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`
        SELECT EXISTS (SELECT 1 FROM public.pmo_contracts c WHERE c.id::text = ${link.contractId}) AS ok`))[0];
      if (!contract?.ok) throw problems.validation([{ path: '/data/contract_id', code: 'payment_milestone_unknown_contract', message: 'The linked contract does not exist.' }]);
    }
    if (!link.cancelled) {
      const iv = await regionVisibility(this.access, 'invoices', 'r');
      if (iv === null) throw problems.validation([{ path: '/data/payment_milestone_pct', code: 'payment_milestone_unverifiable', message: 'The cumulative payment milestone percent cannot be verified without view access to the Invoices register.' }]);
      const others = (await this.db.tx.$queryRaw<{ total: string }[]>(Prisma.sql`
        SELECT coalesce(sum(CASE WHEN r.data ->> 'payment_milestone_pct' ~ '^[0-9]+([.][0-9]+)?$'
                                 THEN (r.data ->> 'payment_milestone_pct')::numeric ELSE 0 END), 0)::text AS total
          FROM public.register_records r
         WHERE r.register_key = 'invoices' AND ${iv} AND r.entity_id::text <> ${String(rec.entity_id ?? '')}
           AND r.data ->> 'milestone_code' = ${link.milestoneCode}
           AND coalesce(r.data ->> 'procurement_record_id', '') = ${link.procurementRecordId ?? ''}
           AND coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled'
           AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)`))[0];
      const over = cumulativePctError(link, Number(others?.total ?? 0));
      if (over) throw problems.validation([over]);
    }
    if (link.cancelled) return;
    const subject = {
      invoice_entity_id: rec.entity_id ?? null, invoice_id: rec.id ?? null,
      milestone_code: link.milestoneCode, procurement_record_id: link.procurementRecordId,
      contract_id: link.contractId, payment_milestone_pct: link.pct,
      invoice_kind: data.invoice_kind ?? null, ipc_no: data.ipc_no ?? null,
      amount: data.amount ?? null, invoice_state: data.invoice_state ?? null,
    };
    await this.db.tx.$queryRaw(Prisma.sql`
      SELECT public.automation_emit_event('finance', 'payment_milestone_ipc',
        ${JSON.stringify(subject)}::jsonb,
        ${`payment-milestone-ipc:${String(rec.entity_id ?? rec.id ?? '')}:v${String(rec.version_no ?? 1)}`}::text) AS j`);
  }

  /**
   * The payment-milestone summary (999997), derived and read only over the Invoices
   * register with its own visibility. Rows are null when the caller cannot view invoices.
   * The milestone weight counts computationally (earned_weight_pct) only while
   * finance_hub.payment_milestone_weight_computational is ON; OFF it stays display only.
   */
  async paymentMilestones(): Promise<{ enabled: boolean; weight_computational: boolean; currency: string; rows: PaymentMilestoneRow[] | null }> {
    const cfg = await this.paymentMilestoneCfg();
    const iv = await regionVisibility(this.access, 'invoices', 'r');
    if (iv === null) return { enabled: cfg.enabled, weight_computational: cfg.weightComputational, currency: 'LYD', rows: null };
    const rows = await this.db.tx.$queryRaw<{ milestone_code: string; pct: string; amount: string; approved: boolean; is_ipc: boolean; weight_value: string | null }[]>(Prisma.sql`
      SELECT r.data ->> 'milestone_code' AS milestone_code,
             (r.data ->> 'payment_milestone_pct')::numeric::text AS pct,
             coalesce(nullif(r.data ->> 'amount', '')::numeric, 0)::text AS amount,
             coalesce(r.data ->> 'invoice_state', '') IN ('Approved', 'Paid') AS approved,
             coalesce(r.data ->> 'invoice_kind', '') = 'IPC' AS is_ipc,
             (SELECT s.weight_value::text FROM public.stage_definitions s
                JOIN public.workflow_definitions w ON w.id = s.workflow_id AND w.status = 'published'
               WHERE s.code = r.data ->> 'milestone_code' AND s.is_active AND s.counts_in_weight
               ORDER BY w.version DESC LIMIT 1) AS weight_value
        FROM public.register_records r
       WHERE r.register_key = 'invoices' AND ${iv}
         AND nullif(btrim(r.data ->> 'milestone_code'), '') IS NOT NULL
         AND r.data ->> 'payment_milestone_pct' ~ '^[0-9]+([.][0-9]+)?$'
         AND coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled'
         AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)`);
    return {
      enabled: cfg.enabled, weight_computational: cfg.weightComputational, currency: 'LYD',
      rows: summarizePaymentMilestones(rows.map((r) => ({
        milestone_code: r.milestone_code, pct: Number(r.pct), amount: Number(r.amount),
        approved: r.approved, is_ipc: r.is_ipc,
        weight_value: r.weight_value == null ? null : Number(r.weight_value),
      })), cfg),
    };
  }

  private async omFacCfg() {
    const s = (await this.db.tx.$queryRaw<{ s: Record<string, unknown> | null }[]>(
      Prisma.sql`SELECT value AS s FROM public.settings WHERE key = 'om.fac'`))[0]?.s ?? null;
    return omFacSettings(s);
  }

  private async omContract(contractId: string) {
    return (await this.db.tx.$queryRaw<{
      role: string | null; cost_class: string | null; contract_value: string;
      retention_pct: string | null; fac_ref: string | null; fac_date: string | null;
      bond_amount: string | null; bond_released_date: string | null;
      final_account_amount: string | null; final_account_date: string | null;
      contractor_record_id: string | null;
      om_recommendation_ref: string | null; om_recommendation_date: string | null;
      delivery_financial_approved_at: string | null;
      contractor_access_withdrawn_at: string | null; origin_project_id: string | null;
    }[]>(Prisma.sql`
      SELECT c.contract_role AS role, c.cost_class, c.contract_value::text AS contract_value,
             c.retention_pct::text AS retention_pct, c.fac_ref, c.fac_date::text AS fac_date,
             c.bond_amount::text AS bond_amount, c.bond_released_date::text AS bond_released_date,
             c.final_account_amount::text AS final_account_amount,
             c.final_account_date::text AS final_account_date,
             c.contractor_record_id::text AS contractor_record_id,
             c.om_recommendation_ref, c.om_recommendation_date::text AS om_recommendation_date,
             c.delivery_financial_approved_at::text AS delivery_financial_approved_at,
             c.contractor_access_withdrawn_at::text AS contractor_access_withdrawn_at,
             c.origin_project_id::text AS origin_project_id
        FROM public.pmo_contracts c WHERE c.id::text = ${contractId}`))[0];
  }

  /**
   * O&M 7/8 (999737), optional from Settings (om.fac enabled,
   * default OFF: fields inert, nothing validated or emitted). When ON, a saved
   * invoice that claims a FAC retention release / final account
   * (invoice_kind RetentionRelease / FinalAccount, the #4452 pattern over the
   * existing Invoices register) is refused with 422 -- the save rolls back --
   * unless it links to a delivery contract (contract_role delivery; an O&M
   * contract never releases alone), names that contract's recorded FAC,
   * follows its CAPEX/OPEX class, stays within the retention held
   * (retention_pct of contract value, cumulative), and, for a final account,
   * settles after the bond is released. A valid release emits one deduped
   * event through the existing automation_emit_event Outbox; no parallel
   * table, register or engine.
   */
  async assertOmFacRetention(rec: Record<string, unknown>): Promise<void> {
    const cfg = await this.omFacCfg();
    if (!cfg.enabled) return;
    const data = (rec.data ?? {}) as Record<string, unknown>;
    const link = facReleaseLink(data);
    if (!isFacRelease(link)) return;
    const errors = facReleaseShapeErrors(link);
    if (errors.length) throw problems.validation(errors);
    const contract = await this.omContract(link.contractId as string);
    if (!contract) throw problems.validation([{ path: '/data/contract_id', code: 'fac_unknown_contract', message: 'The linked contract does not exist.' }]);
    const held = retentionHeld(Number(contract.contract_value),
      contract.retention_pct == null ? null : Number(contract.retention_pct));
    const contractErrors = facContractErrors(link, {
      omRecommendationRef: contract.om_recommendation_ref,
      omRecommendationDate: contract.om_recommendation_date,
      deliveryFinancialApprovedAt: contract.delivery_financial_approved_at,
      contractorAccessWithdrawnAt: contract.contractor_access_withdrawn_at,
      role: contract.role, costClass: contract.cost_class,
      contractValue: Number(contract.contract_value),
      retentionPct: contract.retention_pct == null ? null : Number(contract.retention_pct),
      facRef: contract.fac_ref, facDate: contract.fac_date,
      bondAmount: contract.bond_amount == null ? null : Number(contract.bond_amount),
      bondReleasedDate: contract.bond_released_date,
      finalAccountAmount: contract.final_account_amount == null ? null : Number(contract.final_account_amount),
      finalAccountDate: contract.final_account_date,
    });
    if (contractErrors.length) throw problems.validation(contractErrors);
    if (link.kind === 'RetentionRelease' && !link.cancelled) {
      const iv = await regionVisibility(this.access, 'invoices', 'r');
      if (iv === null) throw problems.validation([{ path: '/data/amount', code: 'retention_unverifiable', message: 'The cumulative retention release cannot be verified without view access to the Invoices register.' }]);
      const others = (await this.db.tx.$queryRaw<{ total: string }[]>(Prisma.sql`
        SELECT coalesce(sum(CASE WHEN r.data ->> 'amount' ~ '^[0-9]+([.][0-9]+)?$'
                                 THEN (r.data ->> 'amount')::numeric ELSE 0 END), 0)::text AS total
          FROM public.register_records r
         WHERE r.register_key = 'invoices' AND ${iv} AND r.entity_id::text <> ${String(rec.entity_id ?? '')}
           AND r.data ->> 'invoice_kind' = 'RetentionRelease'
           AND r.data ->> 'contract_id' = ${link.contractId}
           AND coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled'
           AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)`))[0];
      const over = cumulativeRetentionError(link, Number(others?.total ?? 0), held);
      if (over) throw problems.validation([over]);
    }
    if (link.cancelled) return;
    const subject = {
      invoice_entity_id: rec.entity_id ?? null, invoice_id: rec.id ?? null,
      invoice_kind: link.kind, contract_id: link.contractId,
      contract_role: contract.role, fac_ref: link.facRef, fac_date: link.facDate,
      cost_class: link.costClass, amount: link.amount,
      retention_held: held, invoice_state: data.invoice_state ?? null,
    };
    await this.db.tx.$queryRaw(Prisma.sql`
      SELECT public.automation_emit_event('finance',
        ${link.kind === 'FinalAccount' ? 'fac_final_account' : 'fac_retention_release'}::text,
        ${JSON.stringify(subject)}::jsonb,
        ${`om-fac:${String(rec.entity_id ?? rec.id ?? '')}:v${String(rec.version_no ?? 1)}`}::text) AS j`);
  }

  /**
   * O&M 7/8 (999737): DLP fault routing, same Settings switch. A warranty_dlp
   * claim Raised/Accepted links to its delivery contract and carries that
   * contract's executing contractor (never O&M); a corrective work order
   * opened from a warranty claim (source_register warranty_dlp, the 999999
   * register effect) or naming dlp_contract_id carries the same executing
   * contractor. Refusal is 422 and rolls the save back.
   */
  async assertDlpRouting(key: string, rec: Record<string, unknown>): Promise<void> {
    if (key !== 'warranty_dlp' && key !== 'corrective_work_orders') return;
    const cfg = await this.omFacCfg();
    if (!cfg.enabled) return;
    const data = (rec.data ?? {}) as Record<string, unknown>;
    const text = (v: unknown): string | null =>
      typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
    if (key === 'warranty_dlp') {
      const claimStatus = text(data.claim_status);
      if (claimStatus !== 'Raised' && claimStatus !== 'Accepted') return;
      const contractId = text(data.contract_id);
      const contract = contractId ? await this.omContract(contractId) : undefined;
      const assetId = text(data.asset_id);
      const asset = assetId ? (await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`
        SELECT EXISTS (SELECT 1 FROM public.warehouse_serials WHERE id::text = ${assetId}) AS ok`))[0] : undefined;
      const errors = dlpRoutingErrors({
        claimStatus,
        contractorRecordId: text(data.contractor_record_id),
        contractRole: contract?.role ?? null,
        executingContractorId: contract?.contractor_record_id ?? null,
        hasContract: contract !== undefined,
        originProjectId: text(data.origin_project_id),
        contractOriginProjectId: contract?.origin_project_id ?? null,
        assetId, assetExists: asset ? asset.ok : null,
      });
      if (errors.length) throw problems.validation(errors);
      return;
    }
    const fromWarranty = data.source_register === 'warranty_dlp';
    const contractId = text(data.dlp_contract_id);
    if (!fromWarranty && contractId === null) return;
    if (contractId === null) {
      throw problems.validation([{ path: '/data/dlp_contract_id', code: 'dlp_contract_required', message: 'A corrective work order from a DLP fault names its delivery contract (dlp_contract_id) so it routes to the executing contractor.' }]);
    }
    const contract = await this.omContract(contractId);
    const assetId = text(data.asset_id);
    const asset = assetId ? (await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`
      SELECT EXISTS (SELECT 1 FROM public.warehouse_serials WHERE id::text = ${assetId}) AS ok`))[0] : undefined;
    const errors = dlpRoutingErrors({
      claimStatus: 'Raised',
      contractorRecordId: text(data.contractor_record_id),
      contractRole: contract?.role ?? null,
      executingContractorId: contract?.contractor_record_id ?? null,
      hasContract: contract !== undefined,
      originProjectId: text(data.origin_project_id),
      contractOriginProjectId: contract?.origin_project_id ?? null,
      assetId, assetExists: asset ? asset.ok : null,
    });
    if (errors.length) throw problems.validation(errors);
  }

  /**
   * The O&M FAC summary (999737), derived and read only: CAPEX/OPEX contract
   * value by contract_role/cost_class, retention held/released/remaining
   * against FAC, bonds held/released, final accounts, capitalized
   * warehouse_serials assets and open DLP faults routed to the executing
   * contractor. Null summary when the caller cannot view invoices. Every
   * part is read inside the caller's own scope: invoices and warranty_dlp
   * by register region visibility, contracts by contract_lifecycle regions
   * over the contract site, capitalized serials by warehouse region
   * visibility; a part the caller cannot view contributes zero, never a
   * cross-scope total.
   */
  async omFacSummary(): Promise<{ enabled: boolean; currency: string; summary: OmFacSummary | null }> {
    const cfg = await this.omFacCfg();
    const iv = await regionVisibility(this.access, 'invoices', 'r');
    if (iv === null) return { enabled: cfg.enabled, currency: 'LYD', summary: null };
    const contractRegs = await this.access.regions('contract_lifecycle', 'view');
    const contractVis = contractRegs === null ? Prisma.sql`true`
      : contractRegs.length === 0 ? Prisma.sql`false`
      : Prisma.sql`(c.site_id IS NULL OR s.region_id = ANY(${contractRegs}::int[]))`;
    const wv = await regionVisibility(this.access, 'warehouse', 'ws');
    const dv = await regionVisibility(this.access, 'warranty_dlp', 'r');
    const contracts = await this.db.tx.$queryRaw<{
      role: string | null; cost_class: string | null; contract_value: string;
      retention_pct: string | null; bond_amount: string | null; bond_released: boolean;
      fac_recorded: boolean; final_account_amount: string | null;
    }[]>(Prisma.sql`
      SELECT c.contract_role AS role, c.cost_class, c.contract_value::text AS contract_value,
             c.retention_pct::text AS retention_pct, c.bond_amount::text AS bond_amount,
             c.bond_released_date IS NOT NULL AS bond_released,
             c.fac_date IS NOT NULL AS fac_recorded,
             c.final_account_amount::text AS final_account_amount
        FROM public.pmo_contracts c LEFT JOIN public.sites s ON s.id = c.site_id
       WHERE c.state <> 'terminated' AND ${contractVis}`);
    const released = (await this.db.tx.$queryRaw<{ total: string }[]>(Prisma.sql`
      SELECT coalesce(sum(CASE WHEN r.data ->> 'amount' ~ '^[0-9]+([.][0-9]+)?$'
                               THEN (r.data ->> 'amount')::numeric ELSE 0 END), 0)::text AS total
        FROM public.register_records r
       WHERE r.register_key = 'invoices' AND ${iv}
         AND r.data ->> 'invoice_kind' = 'RetentionRelease'
         AND coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled'
         AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)`))[0];
    const assets = wv === null ? undefined : (await this.db.tx.$queryRaw<{ n: number; total: string }[]>(Prisma.sql`
      SELECT count(*)::int AS n, coalesce(sum(ws.capitalized_value), 0)::text AS total
        FROM public.warehouse_serials ws WHERE ws.capitalized_at IS NOT NULL AND ${wv}`))[0];
    const dlp = dv === null ? undefined : (await this.db.tx.$queryRaw<{ open: number; routed: number }[]>(Prisma.sql`
      SELECT count(*)::int AS open,
             count(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM public.pmo_contracts c
                WHERE c.id::text = r.data ->> 'contract_id' AND c.contract_role = 'delivery'
                  AND c.contractor_record_id::text = r.data ->> 'contractor_record_id'))::int AS routed
        FROM public.register_records r
       WHERE r.register_key = 'warranty_dlp' AND ${dv} AND r.is_current AND r.state <> 'voided'
         AND r.data ->> 'claim_status' IN ('Raised', 'Accepted')`))[0];
    return {
      enabled: cfg.enabled, currency: 'LYD',
      summary: summarizeOmFac({
        contracts: contracts.map((c) => ({
          role: c.role, cost_class: c.cost_class, contract_value: Number(c.contract_value),
          retention_pct: c.retention_pct == null ? null : Number(c.retention_pct),
          bond_amount: c.bond_amount == null ? null : Number(c.bond_amount),
          bond_released: c.bond_released, fac_recorded: c.fac_recorded,
          final_account_amount: c.final_account_amount == null ? null : Number(c.final_account_amount),
        })),
        retentionReleased: Number(released?.total ?? 0),
        capitalizedAssets: assets?.n ?? 0,
        capitalizedValue: Number(assets?.total ?? 0),
        dlpOpenFaults: dlp?.open ?? 0,
        dlpRoutedToExecuting: dlp?.routed ?? 0,
      }),
    };
  }

  private uuid(value: string | undefined, path: string): string {
    if (!value || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
      throw problems.validation([{ path, code: 'uuid_required', message: 'A UUID is required.' }]);
    }
    return value;
  }

  private reason(value: string | undefined): string {
    if (!value?.trim()) {
      throw problems.validation([{ path: '/reason', code: 'reason_required', message: 'A reason is required.' }]);
    }
    return value.trim();
  }

  async facRetentionStatus(contractId: string): Promise<Record<string, unknown>> {
    const id = this.uuid(contractId, '/contractId');
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(
      Prisma.sql`SELECT public.om_fac_retention_status(${id}::uuid) AS j`);
    return rows[0]!.j;
  }

  async facRecommend(
    contractId: string,
    reason: string | undefined,
    exceptionRef?: string | null,
  ): Promise<Record<string, unknown>> {
    const id = this.uuid(contractId, '/contractId');
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(
      Prisma.sql`SELECT public.om_fac_recommend(${id}::uuid, ${this.reason(reason)}::text,
        ${exceptionRef?.trim() || null}::text) AS j`);
    return rows[0]!.j;
  }

  async facApprove(contractId: string, reason: string | undefined): Promise<Record<string, unknown>> {
    const id = this.uuid(contractId, '/contractId');
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(
      Prisma.sql`SELECT public.om_fac_approve(${id}::uuid, ${this.reason(reason)}::text) AS j`);
    return rows[0]!.j;
  }

  async retentionRelease(contractId: string, reason: string | undefined): Promise<Record<string, unknown>> {
    const id = this.uuid(contractId, '/contractId');
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(
      Prisma.sql`SELECT public.om_retention_release(${id}::uuid, ${this.reason(reason)}::text) AS j`);
    return rows[0]!.j;
  }

  async warrantyFaultRoute(
    warrantyEntityId: string | undefined,
    faultDate?: string,
  ): Promise<Record<string, unknown>> {
    const id = this.uuid(warrantyEntityId, '/warranty_entity_id');
    if (faultDate && !/^\d{4}-\d{2}-\d{2}$/.test(faultDate)) {
      throw problems.validation([{
        path: '/fault_date', code: 'date_required', message: 'fault_date must be YYYY-MM-DD.',
      }]);
    }
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(
      Prisma.sql`SELECT public.om_warranty_fault_route(${id}::uuid,
        coalesce(${faultDate ?? null}::date, CURRENT_DATE)) AS j`);
    return rows[0]!.j;
  }
}

function round(n: number): number { return Math.round(n * 100) / 100; }
