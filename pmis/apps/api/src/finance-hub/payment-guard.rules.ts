// SEC-VIDEO14-P4 (Ahmed decision 957): server-side payable recalculation.
// Pure rules. The client-supplied invoice amount is a claimed value only; the
// payable truth is recomputed from the canonical contract / purchase order /
// receipt-acceptance records by FinanceControlsService. Settings live in the
// single registry key finance.payment_guard (settings_registry is the source
// of truth, edited only through the dedicated Settings panel and the
// admin_save_setting door); every field below has a live consumer in the
// guard, the exception doors, or the milestone check.

export interface PaymentGuardSettings {
  /** Refuse saving an invoice as Paid when the recalculation does not cover the claimed amount. Default ON. */
  block_payment: boolean;
  /** An invoice with no valid order (procurement) or contract link is blocked. Default ON. */
  require_order_or_contract: boolean;
  /** The payable ceiling is the received/accepted value, not only the ordered value. Default ON. */
  require_receipt: boolean;
  /** Absolute tolerance added to the recalculated ceiling. */
  tolerance_amount: number;
  /** Percent tolerance added to the recalculated ceiling. */
  tolerance_pct: number;
  /** Rounding allowance in minor units (1 = 0.01 of the currency). */
  rounding_minor_units: number;
  /** The claimed currency must equal the canonical record currency. Default ON. */
  require_currency_match: boolean;
  /** Currency assumed when neither the invoice nor the canonical record names one. */
  default_currency: string;
  /** Payment-milestone/IPC tranches are validated and amount-checked. Default ON (secure). */
  payment_milestones: boolean;
  /** A blocked payment may proceed only through a dual-approved exception. Default ON. */
  exception_enabled: boolean;
  /** Distinct qualified approvers an exception needs; never below 2. */
  exception_required_approvals: number;
  /** Minimum length of the recorded exception reason. */
  exception_reason_min_length: number;
  /** Days an approved exception stays usable, for its one invoice and amount only. */
  exception_expiry_days: number;
  /** Permission module whose approve holders may approve an exception. */
  exception_approver_module: string;
  /** The contract advance is deducted from the contract ceiling. Default ON. */
  deduct_advance: boolean;
  /** Retention percent deducted from the contract ceiling before payment. */
  retention_pct: number;
}

export const PAYMENT_GUARD_DEFAULTS: PaymentGuardSettings = {
  block_payment: true,
  require_order_or_contract: true,
  require_receipt: true,
  tolerance_amount: 0,
  tolerance_pct: 0,
  rounding_minor_units: 1,
  require_currency_match: true,
  default_currency: 'LYD',
  payment_milestones: true,
  exception_enabled: true,
  exception_required_approvals: 2,
  exception_reason_min_length: 10,
  exception_expiry_days: 7,
  exception_approver_module: 'admin.settings',
  deduct_advance: true,
  retention_pct: 0,
};

export const PAYMENT_GUARD_APPROVER_MODULES = ['admin.settings', 'settings'] as const;

const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const num = (v: unknown, d: number, lo: number, hi: number): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : d;
const int = (v: unknown, d: number, lo: number, hi: number): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : d;

/** Stored value over the secure defaults; an absent or malformed field keeps the safe default. */
export function paymentGuardSettings(raw: unknown): PaymentGuardSettings {
  const s = (raw ?? {}) as Record<string, unknown>;
  const d = PAYMENT_GUARD_DEFAULTS;
  return {
    block_payment: bool(s.block_payment, d.block_payment),
    require_order_or_contract: bool(s.require_order_or_contract, d.require_order_or_contract),
    require_receipt: bool(s.require_receipt, d.require_receipt),
    tolerance_amount: num(s.tolerance_amount, d.tolerance_amount, 0, 1_000_000),
    tolerance_pct: num(s.tolerance_pct, d.tolerance_pct, 0, 100),
    rounding_minor_units: int(s.rounding_minor_units, d.rounding_minor_units, 0, 1000),
    require_currency_match: bool(s.require_currency_match, d.require_currency_match),
    default_currency: typeof s.default_currency === 'string' && /^[A-Z]{3}$/.test(s.default_currency)
      ? s.default_currency : d.default_currency,
    payment_milestones: bool(s.payment_milestones, d.payment_milestones),
    exception_enabled: bool(s.exception_enabled, d.exception_enabled),
    exception_required_approvals: int(s.exception_required_approvals, d.exception_required_approvals, 2, 5),
    exception_reason_min_length: int(s.exception_reason_min_length, d.exception_reason_min_length, 3, 500),
    exception_expiry_days: int(s.exception_expiry_days, d.exception_expiry_days, 1, 90),
    exception_approver_module: (PAYMENT_GUARD_APPROVER_MODULES as readonly string[]).includes(String(s.exception_approver_module))
      ? String(s.exception_approver_module) : d.exception_approver_module,
    deduct_advance: bool(s.deduct_advance, d.deduct_advance),
    retention_pct: num(s.retention_pct, d.retention_pct, 0, 100),
  };
}

export interface GuardError { path: string; code: string; message: string }

/** Backend validation of a settings save; the panel mirrors these bounds. */
export function paymentGuardSettingsErrors(raw: unknown): GuardError[] {
  const s = (raw ?? {}) as Record<string, unknown>;
  const errs: GuardError[] = [];
  const known = new Set(Object.keys(PAYMENT_GUARD_DEFAULTS));
  for (const k of Object.keys(s)) {
    if (!known.has(k)) errs.push({ path: `/${k}`, code: 'unknown_key', message: `Unknown payment guard setting ${k}.` });
  }
  for (const k of ['block_payment', 'require_order_or_contract', 'require_receipt', 'require_currency_match', 'payment_milestones', 'exception_enabled', 'deduct_advance'] as const) {
    if (typeof s[k] !== 'boolean') errs.push({ path: `/${k}`, code: 'invalid', message: 'On or off.' });
  }
  const range = (k: string, lo: number, hi: number, integer: boolean) => {
    const v = s[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi || (integer && !Number.isInteger(v))) {
      errs.push({ path: `/${k}`, code: 'invalid', message: `A ${integer ? 'whole ' : ''}number from ${lo} to ${hi}.` });
    }
  };
  range('tolerance_amount', 0, 1_000_000, false);
  range('tolerance_pct', 0, 100, false);
  range('rounding_minor_units', 0, 1000, true);
  range('exception_required_approvals', 2, 5, true);
  range('exception_reason_min_length', 3, 500, true);
  range('exception_expiry_days', 1, 90, true);
  range('retention_pct', 0, 100, false);
  if (typeof s.default_currency !== 'string' || !/^[A-Z]{3}$/.test(s.default_currency)) {
    errs.push({ path: '/default_currency', code: 'invalid', message: 'A three-letter currency code.' });
  }
  if (!(PAYMENT_GUARD_APPROVER_MODULES as readonly string[]).includes(String(s.exception_approver_module))) {
    errs.push({ path: '/exception_approver_module', code: 'invalid', message: 'A known approver permission module.' });
  }
  return errs;
}

export interface CanonicalPayable {
  /** Ordered value of the PO lines, or the contract value; null when no canonical record exists. */
  ordered_value: number | null;
  /** Received/accepted value; null when no receipt exists or receipts are not read. */
  received_value: number | null;
  /** Amount already paid on other invoices against the same canonical record. */
  already_paid: number;
  currency: string | null;
}

export interface PayableVerdict {
  /** Server-recalculated amount still payable; null when nothing canonical backs the invoice. */
  payable: number | null;
  ceiling: number | null;
  ok: boolean;
  code: 'ok' | 'no_canonical_record' | 'no_receipt' | 'amount_over_payable' | 'currency_mismatch' | 'amount_missing';
}

/**
 * The recalculation: ceiling = min(ordered, received) when a receipt is
 * required, else ordered; payable = ceiling - already paid. The claimed
 * amount passes only within tolerance (absolute + percent + rounding).
 */
export function payableVerdict(
  cfg: PaymentGuardSettings,
  claimed: number | null,
  claimedCurrency: string | null,
  canonical: CanonicalPayable,
): PayableVerdict {
  if (claimed === null || !(claimed > 0)) {
    return { payable: null, ceiling: null, ok: false, code: 'amount_missing' };
  }
  if (canonical.ordered_value === null) {
    return { payable: null, ceiling: null, ok: false, code: 'no_canonical_record' };
  }
  // The canonical currency is always known: contract, else purchase order,
  // else the configured default currency (a PO-only invoice is checked too).
  if (cfg.require_currency_match
      && (claimedCurrency ?? cfg.default_currency) !== (canonical.currency ?? cfg.default_currency)) {
    return { payable: null, ceiling: null, ok: false, code: 'currency_mismatch' };
  }
  if (cfg.require_receipt && canonical.received_value === null) {
    return { payable: 0, ceiling: 0, ok: false, code: 'no_receipt' };
  }
  const ceiling = cfg.require_receipt
    ? Math.min(canonical.ordered_value, canonical.received_value ?? 0)
    : canonical.ordered_value;
  const payable = Math.max(0, ceiling - canonical.already_paid);
  const allowance = cfg.tolerance_amount + (payable * cfg.tolerance_pct) / 100
    + cfg.rounding_minor_units / 100;
  return {
    payable: round2(payable),
    ceiling: round2(ceiling),
    ok: claimed <= payable + allowance + 1e-9,
    code: claimed <= payable + allowance + 1e-9 ? 'ok' : 'amount_over_payable',
  };
}

/**
 * One verdict for a Paid invoice, milestone tranche or not: the payable is
 * the lower of the main recalculation and the milestone percent ceiling, so
 * a single dual-approved exception covers the one payment exactly once and
 * is never consumed twice by two separate checks.
 */
export function combinedPayableVerdict(
  cfg: PaymentGuardSettings,
  claimed: number | null,
  claimedCurrency: string | null,
  canonical: CanonicalPayable,
  milestonePct: number | null,
): PayableVerdict {
  const main = payableVerdict(cfg, claimed, claimedCurrency, canonical);
  if (milestonePct === null || !main.ok && main.code !== 'amount_over_payable') return main;
  const tranche = milestonePayable(cfg, claimed, milestonePct, canonical.ordered_value, canonical.already_paid);
  if (tranche.payable === null) return tranche;
  if (main.payable === null) return main;
  const payable = Math.min(main.payable, tranche.payable);
  const allowance = cfg.tolerance_amount + (payable * cfg.tolerance_pct) / 100
    + cfg.rounding_minor_units / 100;
  const ok = claimed !== null && claimed <= payable + allowance + 1e-9;
  return {
    payable: round2(payable),
    ceiling: main.ceiling === null || tranche.ceiling === null ? main.ceiling : round2(Math.min(main.ceiling, tranche.ceiling)),
    ok,
    code: ok ? 'ok' : 'amount_over_payable',
  };
}

/** Milestone tranche ceiling: percent of the canonical contract/order value, less tranches already paid. */
export function milestonePayable(
  cfg: PaymentGuardSettings,
  claimed: number | null,
  pct: number | null,
  canonicalValue: number | null,
  alreadyPaid: number,
): PayableVerdict {
  if (claimed === null || !(claimed > 0)) {
    return { payable: null, ceiling: null, ok: false, code: 'amount_missing' };
  }
  if (canonicalValue === null || pct === null) {
    return { payable: null, ceiling: null, ok: false, code: 'no_canonical_record' };
  }
  const ceiling = (canonicalValue * pct) / 100;
  const payable = Math.max(0, ceiling - alreadyPaid);
  const allowance = cfg.tolerance_amount + (payable * cfg.tolerance_pct) / 100
    + cfg.rounding_minor_units / 100;
  const ok = claimed <= payable + allowance + 1e-9;
  return { payable: round2(payable), ceiling: round2(ceiling), ok, code: ok ? 'ok' : 'amount_over_payable' };
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
