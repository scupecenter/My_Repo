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
import { combinedPayableVerdict, paymentGuardSettings } from './payment-guard.rules';
import type { CanonicalPayable, PaymentGuardSettings } from './payment-guard.rules';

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
 * GR-7, finance controls over the existing registers. Derived: no table and no flag stored. The match warns; refusing a Paid invoice whose claimed amount exceeds the server-recalculated payable is ON by default (assertPaymentAllowed, SEC-VIDEO14-P4). Every part reads its registers with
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

  /** SEC-VIDEO14-P4: the payment guard settings, from the one registry key finance.payment_guard. */
  async paymentGuardCfg(): Promise<PaymentGuardSettings> {
    const rows = await this.db.tx.$queryRaw<{ s: unknown }[]>(
      Prisma.sql`SELECT public.payment_guard_settings() AS s`);
    return paymentGuardSettings(rows[0]?.s);
  }

  /**
   * SEC-VIDEO14-P4 (Ahmed decision 957): saving an invoice as Paid recomputes
   * the payable amount server-side from the canonical records -- the contract
   * (pmo_contracts), the purchase order (procurement + contract_boq lines) and
   * the receipt/acceptance (posted warehouse receipts) -- less amounts already
   * paid against the same record. The client amount is a claimed value only.
   * Blocking is ON by default; a Paid invoice with no valid order/contract,
   * no receipt (when required), a currency mismatch, or a claimed amount
   * over the recalculated payable is refused (422, the save rolls back)
   * unless a dual-approved, unexpired exception covers this invoice and
   * amount (consumed strictly once by the trigger at that Paid save; a used
   * exception never pays again). An Approved invoice is stamped, bound to
   * the fields the verdict read, for checkout; leaving Approved/Paid or
   * changing a bound field clears or recomputes the stamp in the trigger,
   * and an ever-Paid invoice never earns a fresh checkout stamp.
   */
  async assertPaymentAllowed(rec: Record<string, unknown>): Promise<void> {
    const cfg = await this.paymentGuardCfg();
    const data = (rec.data ?? {}) as Record<string, unknown>;
    const invState = textOrNull(data.invoice_state);
    const claimed = numOrNull(data.amount);
    const orderId = textOrNull(data.procurement_record_id);
    const contractId = textOrNull(data.contract_id);
    const canonical = await this.canonicalPayable(rec, orderId, contractId, cfg);
    // One combined verdict (main + milestone tranche): the database trigger
    // enforces the same verdict on every writer (API, import, portal,
    // automation, direct register save) and consumes a dual-approved
    // exception strictly once at the Paid save. An Approved invoice is only
    // stamped (bound to every field the verdict read) for checkout; it is
    // never blocked here and its exception is never consumed here. A used
    // exception is never accepted again for a later payment or recheck: the
    // only recognition is the continuous Paid event that consumed it, named
    // by its bound stamp at exactly this amount and currency.
    const link = paymentMilestoneLink(data);
    const pct = cfg.payment_milestones && isPaymentMilestone(link) ? link.pct : null;
    const verdict = combinedPayableVerdict(cfg, claimed, textOrNull(data.currency), canonical, pct);
    const currency = canonical.currency ?? cfg.default_currency;
    const stamp = (code: string, excId: string | null, excStatus: string | null) =>
      this.stampPayable(rec, verdict.payable, currency, code, excId, excStatus);
    if (invState === 'Paid' && data.payment_guard_status === 'exception'
        && data.payment_guard_stamp_exception_status === 'used'
        && textOrNull(data.payment_guard_exception_id) !== null
        && numOrNull(data.payment_guard_stamp_amount) === claimed
        && textOrNull(data.payment_guard_stamp_currency) === (textOrNull(data.currency) ?? currency)
        && textOrNull(data.payment_guard_stamp_state) === 'Paid'
        && textOrNull(data.payment_guard_stamp_order_id) === orderId
        && textOrNull(data.payment_guard_stamp_contract_id) === contractId) {
      return;
    }
    if (!cfg.block_payment || verdict.ok
        || (!cfg.require_order_or_contract && verdict.code === 'no_canonical_record')) {
      await stamp(verdict.code, null, null);
      return;
    }
    if (claimed !== null && rec.entity_id) {
      const covered = await this.db.tx.$queryRaw<{ id: string | null }[]>(Prisma.sql`
        SELECT public.payment_guard_exception_cover_id(${String(rec.entity_id)}::uuid,
          ${claimed}::numeric, ${(textOrNull(data.currency) ?? currency)}::text) AS id`);
      if (covered[0]?.id) {
        await stamp('exception', covered[0].id, 'approved');
        return;
      }
    }
    if (invState === 'Approved') {
      // Stamp the refusal code so checkout refuses; saving Approved itself
      // is not blocked (blocking is the Paid save, by the trigger too).
      await stamp(verdict.code, null, null);
      return;
    }
    throw problems.validation([{
      path: '/data/amount', code: 'payment_blocked',
      message: `Payment blocked (${verdict.code}): the server-recalculated payable is ${verdict.payable ?? 'none'} ${currency}, the claimed amount is ${claimed ?? 'missing'}. Link a valid order or contract with a receipt, correct the amount, or obtain a dual-approved exception with a recorded reason.`,
    }]);
  }

  /**
   * Canonical ordered/received/already-paid figures for one invoice. The
   * ceiling is the lowest legal cap that exists: contract value (less the
   * configured advance/retention deductions), approved purchase-order BOQ
   * value, and the received/accepted value. A named order or contract that
   * is not approved, belongs to another site, or carries another currency
   * invalidates the canonical record instead of being silently ignored.
   * The database function payment_guard_canonical computes the same figures
   * for the enforcement trigger; keep the two in step.
   */
  private async canonicalPayable(
    rec: Record<string, unknown>, orderId: string | null, contractId: string | null,
    cfg: PaymentGuardSettings,
  ): Promise<CanonicalPayable> {
    const data = (rec.data ?? {}) as Record<string, unknown>;
    const siteId = textOrNull(rec.site_id as string | null);
    let contractCap: number | null = null;
    let boqValue: number | null = null;
    let received: number | null = null;
    let currency: string | null = null;
    let invalid = false;
    if (contractId !== null) {
      const c = (await this.db.tx.$queryRaw<{ contract_value: string; advance_amount: string; currency: string; state: string; site_id: string | null }[]>(Prisma.sql`
        SELECT contract_value::text AS contract_value, advance_amount::text AS advance_amount,
               currency, state::text AS state, site_id::text AS site_id
          FROM public.pmo_contracts WHERE id::text = ${contractId}`))[0];
      if (!c || !['awarded', 'active', 'renewal_pending'].includes(c.state)
          || (c.site_id !== null && siteId !== null && c.site_id !== siteId)) {
        invalid = true;
      } else {
        currency = c.currency;
        contractCap = Math.max(0,
          Number(c.contract_value) * (1 - cfg.retention_pct / 100)
          - (cfg.deduct_advance ? Number(c.advance_amount) : 0));
      }
    }
    if (orderId !== null) {
      // LH-6: every canonical read carries the caller's region visibility for
      // that register; a linked record the caller cannot see is unverifiable
      // and invalidates the canonical figure instead of being read blind.
      const pv = await regionVisibility(this.access, 'procurement', 'r');
      const po = pv === null ? undefined : (await this.db.tx.$queryRaw<{ site_id: string | null; state: string; data: Record<string, unknown> }[]>(Prisma.sql`
        SELECT site_id::text AS site_id, state, data FROM public.register_records r
         WHERE r.register_key = 'procurement' AND ${pv} AND r.entity_id::text = ${orderId} AND r.is_current`))[0];
      const poState = String(po?.data?.po_state ?? po?.data?.order_status ?? '').toLowerCase();
      if (!po || po.state !== 'approved'
          || (siteId !== null && po.site_id !== siteId)
          || ['draft', 'cancelled', 'canceled', 'rejected', 'voided'].includes(poState)) {
        invalid = true;
      } else {
        const poCurrency = currencyOf(po.data);
        if (poCurrency !== null) {
          if (currency !== null && currency !== poCurrency) invalid = true;
          currency = currency ?? poCurrency;
        }
        const bv = await regionVisibility(this.access, 'contract_boq', 'r');
        if (bv === null) invalid = true;
        const lines = bv === null ? [] : await this.db.tx.$queryRaw<{ item: string | null; qty: string; price: string | null; data: Record<string, unknown> }[]>(Prisma.sql`
          SELECT nullif(r.data ->> 'warehouse_item_id', '') AS item,
                 coalesce(nullif(r.data ->> 'contract_qty', '')::numeric, 0)::text AS qty,
                 nullif(r.data ->> 'unit_price', '') AS price, r.data
            FROM public.register_records r
           WHERE r.register_key = 'contract_boq' AND ${bv} AND r.is_current AND r.state = 'approved'
             AND r.data ->> 'procurement_record_id' = ${orderId}`);
        const priced = lines.filter((l) => l.price !== null && Number(l.price) > 0 && Number(l.qty) > 0);
        const lineCurrencies = new Set(priced.map((l) => currencyOf(l.data)).filter((v) => v !== null));
        if (lineCurrencies.size > 1) invalid = true;
        for (const l of priced) {
          const lineCurrency = currencyOf(l.data);
          if (lineCurrency !== null) {
            if (currency !== null && currency !== lineCurrency) invalid = true;
            currency = currency ?? lineCurrency;
          }
        }
        if (priced.length) {
          boqValue = priced.reduce((t, l) => t + Number(l.qty) * Number(l.price), 0);
          const qtyOf = new Map<string, number>();
          const priceOf = new Map<string, number>();
          for (const l of priced) {
            if (!l.item) continue;
            qtyOf.set(l.item, (qtyOf.get(l.item) ?? 0) + Number(l.qty));
            priceOf.set(l.item, Number(l.price));
          }
          const wv = await regionVisibility(this.access, 'warehouse', 'r');
          if (wv === null) invalid = true;
          const recv = wv === null ? [] : await this.db.tx.$queryRaw<{ item: string; qty: string }[]>(Prisma.sql`
            SELECT wl.item_id::text AS item, sum(wl.qty)::text AS qty
              FROM public.register_records r
              JOIN public.wh_movements m ON m.entity_id = r.entity_id AND m.status = 'posted' AND m.kind = 'receipt'
              JOIN public.wh_movement_lines wl ON wl.movement_id = m.id
             WHERE r.register_key = 'warehouse' AND ${wv} AND r.is_current AND r.state = 'approved'
               AND coalesce(r.record_type, '') <> 'adj'
               AND r.data ->> 'procurement_order_id' = ${orderId}
             GROUP BY 1`);
          if (recv.length) {
            // Over-receipt never raises the payable beyond the ordered qty.
            received = recv.reduce((t, r) => t
              + Math.min(Number(r.qty), qtyOf.get(r.item) ?? 0) * (priceOf.get(r.item) ?? 0), 0);
          }
        }
      }
    }
    // Acceptance leg (services/contractors): an approved Pass acceptance that
    // is linked to this invoice's contract, order or supplier company, on the
    // same site, accepts only its recorded accepted amount, never the full
    // canonical value by its mere existence.
    const acceptanceId = textOrNull(data.acceptance_record_id);
    if (acceptanceId !== null && !invalid) {
      const av = await regionVisibility(this.access, 'acceptance_tests', 'r');
      const acc = av === null ? undefined : (await this.db.tx.$queryRaw<{ site_id: string | null; data: Record<string, unknown> }[]>(Prisma.sql`
        SELECT site_id::text AS site_id, data FROM public.register_records r
         WHERE r.register_key = 'acceptance_tests' AND ${av} AND r.entity_id::text = ${acceptanceId}
           AND r.is_current AND r.state = 'approved' AND r.data ->> 'result' = 'Pass'`))[0];
      const acceptedAmount = acc ? numOrNull(acc.data.accepted_amount) : null;
      const linked = acc !== undefined && acceptedAmount !== null && acceptedAmount > 0
        && (siteId === null || acc.site_id === siteId)
        && ((contractId !== null && textOrNull(acc.data.contract_id as string | null) === contractId)
          || (orderId !== null && textOrNull(acc.data.procurement_record_id as string | null) === orderId)
          || (textOrNull(data.supplier_party_id) !== null
            && textOrNull(acc.data.contractor_record_id as string | null) === textOrNull(data.supplier_party_id)));
      const accCurrency = acc ? currencyOf(acc.data) : null;
      if (linked && (accCurrency === null || currency === null || accCurrency === currency)) {
        currency = currency ?? accCurrency;
        // Never added on top of the warehouse received value: receipt and
        // acceptance evidence the same delivery, so the greater counts.
        received = received === null ? (acceptedAmount as number)
          : Math.max(received, acceptedAmount as number);
      }
    }
    const iv = await regionVisibility(this.access, 'invoices', 'r');
    if (iv === null) invalid = true;
    const paid = iv === null ? { total: '0' } : (await this.db.tx.$queryRaw<{ total: string }[]>(Prisma.sql`
      SELECT (coalesce((SELECT sum(CASE WHEN r.data ->> 'amount' ~ '^[0-9]+([.][0-9]+)?$'
                               THEN (r.data ->> 'amount')::numeric ELSE 0 END)
        FROM public.register_records r
       WHERE r.register_key = 'invoices' AND ${iv} AND r.is_current
         AND r.entity_id::text <> ${String(rec.entity_id ?? '')}
         AND r.data ->> 'invoice_state' = 'Paid'
         AND ((${orderId}::text IS NOT NULL AND r.data ->> 'procurement_record_id' = ${orderId})
           OR (${contractId}::text IS NOT NULL AND r.data ->> 'contract_id' = ${contractId}))), 0)
      + public.payment_guard_paid_milestones(${orderId}::text, ${String(rec.entity_id ?? '')}))::text AS total`))[0];
    const caps = [contractCap, boqValue].filter((v): v is number => v !== null);
    const ordered = invalid || caps.length === 0 ? null : Math.min(...caps);
    return {
      ordered_value: ordered,
      received_value: invalid || received === null ? null
        : ordered === null ? received : Math.min(received, ordered),
      already_paid: Number(paid?.total ?? 0),
      currency: currency ?? cfg.default_currency,
    };
  }

  /**
   * Stamp the server-recalculated payable on the saved record, bound to
   * every field the verdict read (state, claimed amount, currency, order,
   * contract, acceptance, milestone, supplier, site) plus the covering
   * exception when there is one; the claimed amount stays a claim. The
   * database trigger recomputes or clears this stamp on any later bound
   * change or state return, so a stale stamp can never pay at checkout.
   */
  private async stampPayable(
    rec: Record<string, unknown>, payable: number | null, currency: string, code: string,
    exceptionId: string | null, exceptionStatus: string | null,
  ): Promise<void> {
    if (!rec.entity_id) return;
    const data = (rec.data ?? {}) as Record<string, unknown>;
    const previouslyPaid = data.payment_guard_previously_paid === true
      || textOrNull(data.invoice_state) === 'Paid';
    await this.db.tx.$queryRaw(Prisma.sql`
      UPDATE public.register_records
         SET data = (data - 'server_payable_amount' - 'server_payable_currency'
               - 'payment_guard_status' - 'payment_guard_stamp_state'
               - 'payment_guard_stamp_amount' - 'payment_guard_stamp_currency'
               - 'payment_guard_stamp_order_id' - 'payment_guard_stamp_contract_id'
               - 'payment_guard_stamp_acceptance_id'
               - 'payment_guard_stamp_milestone_code'
               - 'payment_guard_stamp_milestone_pct'
               - 'payment_guard_stamp_supplier_id' - 'payment_guard_stamp_site_id'
               - 'payment_guard_exception_id'
               - 'payment_guard_stamp_exception_status')
             || jsonb_strip_nulls(jsonb_build_object(
               'server_payable_amount', ${payable}::numeric,
               'server_payable_currency', ${currency}::text,
               'payment_guard_status', ${code}::text,
               'payment_guard_stamp_state', ${textOrNull(data.invoice_state)}::text,
               'payment_guard_stamp_amount', ${numOrNull(data.amount)}::numeric,
               'payment_guard_stamp_currency',
                 ${(textOrNull(data.currency) ?? currency)}::text,
               'payment_guard_stamp_order_id',
                 ${textOrNull(data.procurement_record_id)}::text,
               'payment_guard_stamp_contract_id', ${textOrNull(data.contract_id)}::text,
               'payment_guard_stamp_acceptance_id',
                 ${textOrNull(data.acceptance_record_id)}::text,
               'payment_guard_stamp_milestone_code',
                 ${textOrNull(data.milestone_code)}::text,
               'payment_guard_stamp_milestone_pct', ${numOrNull(data.payment_milestone_pct)}::numeric,
               'payment_guard_stamp_supplier_id',
                 ${textOrNull(data.supplier_party_id)}::text,
               'payment_guard_stamp_site_id', ${textOrNull(rec.site_id as string | null)}::text,
               'payment_guard_exception_id', ${exceptionId}::text,
               'payment_guard_stamp_exception_status', ${exceptionStatus}::text,
               'payment_guard_previously_paid', ${previouslyPaid ? true : null}::boolean))
       WHERE register_key = 'invoices' AND entity_id::text = ${String(rec.entity_id)} AND is_current`);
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
    const guard = await this.paymentGuardCfg();
    // SEC-VIDEO14-P4: the milestone guard is ON by default in
    // finance.payment_guard; the legacy ui.features switch can only add the
    // computational-weight option, never silently disable the protection.
    return { ...paymentMilestoneSettings(s), enabled: guard.payment_milestones };
  }

  /**
   * Payment Milestone linked to contract/PO/IPC (999997), optional from Settings
   * (finance.payment_guard.payment_milestones, default ON: tranches are validated
   * and their claimed amount is checked against the recalculated tranche payable). When ON, a saved invoice that claims a payment milestone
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
    // SEC-VIDEO14-P4: the tranche amount itself is enforced by the combined
    // verdict in assertPaymentAllowed and by the database trigger on every
    // writer, so one dual-approved exception is consumed exactly once.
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
}

function round(n: number): number { return Math.round(n * 100) / 100; }
function numOrNull(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}
function textOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}
function currencyOf(data: Record<string, unknown>): string | null {
  for (const k of ['currency', 'order_currency', 'po_currency']) {
    const v = textOrNull(data[k]);
    if (v !== null && /^[A-Z]{3}$/.test(v)) return v;
  }
  return null;
}
