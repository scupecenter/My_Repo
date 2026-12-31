/**
 * FEAT-14 contract securities: pure rules mirrored by the definer
 * doors of 202612312352_contract_securities, so the accept cases are
 * provable without a DB: an advance payment is refused with an expired
 * guarantee, and two guarantees on one contract are both tracked.
 */
export type SecurityKind = 'bid' | 'performance' | 'advance' | 'retention' | 'insurance';
export interface ContractSecurity {
  id: string; contract_id: string; kind: SecurityKind;
  amount: number; currency: string;
  valid_to: string | null;
  state: 'held' | 'extended' | 'claimed' | 'released';
}
export interface SecuritiesSettings {
  enabled: boolean; warn_days: number[]; advance_cover_pct: number;
  performance_min_value: number; required_kinds: SecurityKind[];
}
export const DEFAULT_SETTINGS: SecuritiesSettings = {
  enabled: true, warn_days: [60, 30], advance_cover_pct: 100,
  performance_min_value: 0, required_kinds: ['performance'],
};

export function isValidNow(s: ContractSecurity, at: Date): boolean {
  return (s.state === 'held' || s.state === 'extended')
    && (s.valid_to === null || new Date(s.valid_to) >= at);
}

export function requiredKinds(
  contractValue: number, advanceAmount: number, cfg: SecuritiesSettings,
): SecurityKind[] {
  const required = cfg.required_kinds.filter(
    (k) => k !== 'performance' || contractValue >= cfg.performance_min_value);
  if (advanceAmount > 0 && !required.includes('advance')) required.push('advance');
  return required;
}

export function securitiesCheck(
  securities: ContractSecurity[],
  contract: { value: number; advance_amount: number },
  cfg: SecuritiesSettings,
  purpose: 'general' | 'advance',
  amount: number | null,
  at: Date,
): { allowed: boolean; reasons: string[]; missing_kinds: SecurityKind[];
     expired_in_force: number; advance_cover: number; secured_pct: number | null } {
  const required = requiredKinds(contract.value, contract.advance_amount, cfg);
  const missing = required.filter(
    (k) => !securities.some((s) => s.kind === k && isValidNow(s, at)));
  const expired = securities.filter(
    (s) => (s.state === 'held' || s.state === 'extended')
      && s.valid_to !== null && new Date(s.valid_to) < at).length;
  const advanceCover = securities
    .filter((s) => s.kind === 'advance' && isValidNow(s, at))
    .reduce((sum, s) => sum + s.amount, 0);
  const reasons: string[] = [];
  if (cfg.enabled && missing.length > 0) {
    reasons.push(`missing or expired required securities: ${missing.join(', ')}`);
  }
  if (cfg.enabled && purpose === 'advance'
      && advanceCover < (amount ?? contract.advance_amount) * cfg.advance_cover_pct / 100) {
    reasons.push('advance payment refused: no valid advance guarantee covering it');
  }
  const secured = securities.filter((s) => isValidNow(s, at))
    .reduce((sum, s) => sum + s.amount, 0);
  return {
    allowed: reasons.length === 0, reasons, missing_kinds: missing,
    expired_in_force: expired, advance_cover: advanceCover,
    secured_pct: contract.value > 0
      ? Math.round(10000 * secured / contract.value) / 100 : null,
  };
}

export function expiringWithin(
  securities: ContractSecurity[], days: number, at: Date,
): (ContractSecurity & { days_to_expiry: number; letter_due: number })[] {
  return securities
    .filter((s) => (s.state === 'held' || s.state === 'extended') && s.valid_to)
    .map((s) => ({
      ...s,
      days_to_expiry: Math.floor(
        (new Date(s.valid_to!).getTime() - at.getTime()) / 86_400_000),
    }))
    .filter((s) => s.days_to_expiry < days)
    .map((s) => ({ ...s, letter_due: s.days_to_expiry <= 30 ? 30 : 60 }))
    .sort((a, b) => a.days_to_expiry - b.days_to_expiry);
}
