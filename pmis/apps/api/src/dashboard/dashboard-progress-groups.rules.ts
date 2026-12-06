/**
 * R2-3: planned against earned progress per group (region or contractor). Pure rules, no database.
 *
 * Unit = one milestone of one site that has an approved baseline date. A unit is planned by its baseline date and
 * earned by its actual date (the approved milestone task). Every unit weighs the weight of its milestone (equal by
 * default). planned_pct(d) = weight of units with baseline <= d over the weight of all units of the group;
 * earned_pct(d) = weight of units with actual <= d over the same total. Units without a baseline are not counted
 * (they are reported as `unbaselined`), so the planned line always ends at 100 %.
 */
export interface ProgressUnit {
  group_key: string;
  site_id: string;
  milestone_code: string;
  baseline_date: string | null; // YYYY-MM-DD
  actual_date: string | null; // YYYY-MM-DD
}

export interface ProgressPoint {
  date: string;
  planned_pct: number;
  earned_pct: number;
}

export interface ProgressGroupResult {
  group_key: string;
  sites: number;
  units: number;
  unbaselined: number;
  planned_pct: number | null;
  earned_pct: number | null;
  spi: number | null;
  points: ProgressPoint[];
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Weekly axis: the Monday of the week of `from`, then every 7 days, ending with `to` itself. */
export function weekAxis(from: string, to: string): string[] {
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) return [to];
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  const out: string[] = [];
  const d = new Date(start);
  while (d < end && out.length < 520) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 7);
  }
  out.push(to);
  return out;
}

export function progressByGroup(
  units: ProgressUnit[],
  weights: Record<string, number>,
  refDate: string,
  maxPoints = 60,
): ProgressGroupResult[] {
  const w = (code: string): number => {
    const x = weights[code];
    return typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 1;
  };
  const groups = new Map<string, ProgressUnit[]>();
  for (const u of units) {
    const list = groups.get(u.group_key) ?? [];
    list.push(u);
    groups.set(u.group_key, list);
  }
  const results: ProgressGroupResult[] = [];
  for (const [group_key, list] of groups) {
    const based = list.filter((u) => u.baseline_date !== null);
    const total = based.reduce((s, u) => s + w(u.milestone_code), 0);
    const sites = new Set(list.map((u) => u.site_id)).size;
    const unbaselined = list.length - based.length;
    if (total === 0) {
      results.push({ group_key, sites, units: 0, unbaselined, planned_pct: null, earned_pct: null, spi: null, points: [] });
      continue;
    }
    const dates = based.map((u) => u.baseline_date as string).concat(based.flatMap((u) => (u.actual_date ? [u.actual_date] : []))).sort();
    let axis = weekAxis(dates[0]!, refDate > dates[dates.length - 1]! ? refDate : dates[dates.length - 1]!);
    if (axis.length > maxPoints) {
      const step = Math.ceil(axis.length / maxPoints);
      axis = axis.filter((_, i) => i % step === 0 || i === axis.length - 1);
    }
    const at = (d: string): { planned_pct: number; earned_pct: number } => {
      let p = 0;
      let e = 0;
      for (const u of based) {
        const wt = w(u.milestone_code);
        if ((u.baseline_date as string) <= d) p += wt;
        if (u.actual_date !== null && u.actual_date <= d) e += wt;
      }
      return { planned_pct: round1((p / total) * 100), earned_pct: round1((e / total) * 100) };
    };
    const points = axis.filter((d) => d <= refDate || d === axis[axis.length - 1]).map((date) => ({ date, ...at(date) }));
    const now = at(refDate);
    results.push({
      group_key, sites, units: based.length, unbaselined,
      planned_pct: now.planned_pct, earned_pct: now.earned_pct,
      spi: now.planned_pct > 0 ? Math.round((now.earned_pct / now.planned_pct) * 100) / 100 : null,
      points,
    });
  }
  return results.sort((a, b) => (a.spi ?? 99) - (b.spi ?? 99) || a.group_key.localeCompare(b.group_key));
}
