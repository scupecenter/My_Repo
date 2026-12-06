export interface Item { key: string; value: unknown; default: unknown }
export interface RiskConfig { enabled: boolean; iterations: number; optimistic_pct: number; pessimistic_pct: number; default_duration_days: number; confidence_pct: number }

/** The Settings > System values group `schedule_risk` (migration 8601). A key that is missing falls back to its catalogue default. */
export function configOf(items: Item[]): RiskConfig {
  const v = (k: string, d: number): number => {
    const x = items.find((i) => i.key === `schedule_risk.${k}`)?.value;
    return typeof x === "number" && Number.isFinite(x) ? x : d;
  };
  const en = items.find((i) => i.key === "schedule_risk.enabled")?.value;
  return {
    enabled: en === true,
    iterations: v("iterations", 2000),
    optimistic_pct: v("optimistic_pct", 80),
    pessimistic_pct: v("pessimistic_pct", 150),
    default_duration_days: v("default_duration_days", 5),
    confidence_pct: v("confidence_pct", 80),
  };
}
