// EVM control accounts (migration 9923): pure variance analysis, mirroring pmo_evm_analysis in SQL.
export type EacMethod = 'cpi' | 'cpi_spi' | 'budget_rate' | 'bottom_up';
export interface EvmInput { bac: number; pv: number; ev: number; ac: number; bottomUpEtc?: number | null }

export function evmAnalysis(input: EvmInput, method: EacMethod = 'cpi_spi') {
  const { bac, pv, ev, ac } = input;
  const cpi = ac > 0 ? ev / ac : null;
  const spi = pv > 0 ? ev / pv : null;
  let eac: number | null = null;
  if (method === 'cpi') eac = cpi && cpi > 0 ? bac / cpi : null;
  else if (method === 'budget_rate') eac = ac + (bac - ev);
  else if (method === 'bottom_up') eac = input.bottomUpEtc != null ? ac + input.bottomUpEtc : null;
  else eac = cpi && spi && cpi > 0 && spi > 0 ? ac + (bac - ev) / (cpi * spi) : null;
  const r2 = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
  const r4 = (v: number | null) => (v === null ? null : Math.round(v * 10000) / 10000);
  return {
    cost_variance: ev - ac,
    schedule_variance: ev - pv,
    cost_variance_pct: ev > 0 ? r2(((ev - ac) / ev) * 100) : null,
    schedule_variance_pct: pv > 0 ? r2(((ev - pv) / pv) * 100) : null,
    cpi: r4(cpi), spi: r4(spi),
    percent_complete: bac > 0 ? r2((ev / bac) * 100) : null,
    percent_spent: bac > 0 ? r2((ac / bac) * 100) : null,
    eac_method: method,
    estimate_at_completion: r2(eac),
    estimate_to_complete: eac === null ? null : r2(eac - ac),
    variance_at_completion: eac === null ? null : r2(bac - eac),
    tcpi_bac: bac - ac !== 0 ? r4((bac - ev) / (bac - ac)) : null,
    tcpi_eac: eac !== null && eac - ac !== 0 ? r4((bac - ev) / (eac - ac)) : null,
  };
}

export function varianceBreach(input: EvmInput, thresholdPct: number): boolean {
  const cv = input.ev > 0 ? Math.abs(((input.ev - input.ac) / input.ev) * 100) : 0;
  const sv = input.pv > 0 ? Math.abs(((input.ev - input.pv) / input.pv) * 100) : 0;
  return cv > thresholdPct || sv > thresholdPct;
}
