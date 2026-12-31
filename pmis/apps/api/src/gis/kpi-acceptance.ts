/** FEAT-07 measured KPI acceptance rules (pure; SQL door mirrors them). */

export interface KpiTarget {
  kpi_code: string;
  min_value: number | null;
  max_value: number | null;
}

export interface KpiMeasurement {
  kpi_code: string;
  sector_no: number | null;
  value: number;
  sample_count: number;
}

export interface KpiException {
  kpi_code: string;
  sector_no: number | null;
  measured: number | null;
  samples: number;
  target_min: number | null;
  target_max: number | null;
  reason: 'no_measurement' | 'below_minimum_sample' | 'out_of_target';
}

/** SSV sheet per sector: one failing sector fails the whole run. */
export function evaluateSheet(
  targets: KpiTarget[],
  measurements: KpiMeasurement[],
  minimumSample = 1,
): { result: 'pass' | 'fail'; exceptions: KpiException[]; pac_blocked: boolean } {
  const exceptions: KpiException[] = [];
  for (const t of targets) {
    const rows = measurements.filter((m) => m.kpi_code === t.kpi_code);
    const sectors = rows.length
      ? [...new Set(rows.map((m) => m.sector_no))]
      : [null];
    for (const sector of sectors) {
      const own = rows.filter((m) => m.sector_no === sector);
      const samples = own.reduce((s, m) => s + m.sample_count, 0);
      const measured = own.length
        ? own.reduce((s, m) => s + m.value * m.sample_count, 0) /
          Math.max(1, samples)
        : null;
      const fail =
        measured === null ||
        samples < minimumSample ||
        (t.min_value !== null && measured < t.min_value) ||
        (t.max_value !== null && measured > t.max_value);
      if (fail) {
        exceptions.push({
          kpi_code: t.kpi_code,
          sector_no: sector,
          measured,
          samples,
          target_min: t.min_value,
          target_max: t.max_value,
          reason:
            measured === null
              ? 'no_measurement'
              : samples < minimumSample
                ? 'below_minimum_sample'
                : 'out_of_target',
        });
      }
    }
  }
  return {
    result: exceptions.length ? 'fail' : 'pass',
    exceptions,
    pac_blocked: exceptions.length > 0,
  };
}

/** Post-launch trend: did the site get worse, by KPI direction? */
export function trendVerdict(
  direction: 'higher' | 'lower',
  series: number[],
): { first: number | null; last: number | null; got_worse: boolean } {
  if (!series.length) return { first: null, last: null, got_worse: false };
  const first = series[0]!;
  const last = series[series.length - 1]!;
  return {
    first,
    last,
    got_worse: direction === 'higher' ? last < first : last > first,
  };
}

/** Capacity watch: load above the limit for N consecutive weeks. */
export function capacityDemandDue(
  weeklyLoad: number[],
  limit: number,
  weeks: number,
): boolean {
  if (weeklyLoad.length < weeks) return false;
  return weeklyLoad.slice(-weeks).every((v) => v > limit);
}

/** Excel paste: kpi_code, sector_no, value, sample_count per line. */
export function parseKpiImport(text: string): KpiMeasurement[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [kpi, sector, value, samples] = line.split(/[\t,;]/).map((s) => s.trim());
      return {
        kpi_code: kpi ?? '',
        sector_no: sector ? Number(sector) : null,
        value: Number(value),
        sample_count: samples ? Number(samples) : 1,
      };
    })
    .filter((r) => r.kpi_code && Number.isFinite(r.value));
}
