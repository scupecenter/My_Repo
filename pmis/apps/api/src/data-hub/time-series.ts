// FEAT-27: time-series store rules. Pure mirrors of the SQL doors:
// monthly partition naming, hourly/daily roll-up, retention by tier and
// the chart tier choice (a one-year chart reads daily roll-ups only).

export interface TsPoint {
  seriesCode: string; subjectRef: string; observedAt: string;
  value: number; quality?: string;
}
export interface TsBucket {
  seriesCode: string; subjectRef: string; bucket: string;
  count: number; sum: number; min: number; max: number; avg: number;
}

export function partitionName(observedAt: string): string {
  return `ts_points_${observedAt.slice(0, 4)}${observedAt.slice(5, 7)}`;
}

export function monthPartitions(fromIso: string, toIso: string): string[] {
  const out: string[] = [];
  const cur = new Date(`${fromIso.slice(0, 7)}-01T00:00:00Z`);
  const end = new Date(`${toIso.slice(0, 7)}-01T00:00:00Z`);
  while (cur <= end) {
    out.push(partitionName(cur.toISOString()));
    cur.setUTCMonth(cur.getUTCMonth() + 1);
  }
  return out;
}

export function rollup(points: TsPoint[], tier: 'hourly' | 'daily'): TsBucket[] {
  const map = new Map<string, TsBucket>();
  for (const p of points) {
    if (p.quality === 'bad') continue;
    const bucket = tier === 'daily' ? p.observedAt.slice(0, 10)
      : `${p.observedAt.slice(0, 13)}:00`;
    const key = `${p.seriesCode}|${p.subjectRef}|${bucket}`;
    const b = map.get(key) ?? {
      seriesCode: p.seriesCode, subjectRef: p.subjectRef, bucket,
      count: 0, sum: 0, min: p.value, max: p.value, avg: 0,
    };
    b.count += 1; b.sum += p.value;
    b.min = Math.min(b.min, p.value); b.max = Math.max(b.max, p.value);
    b.avg = b.sum / b.count;
    map.set(key, b);
  }
  return [...map.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));
}

/** A partition drops only when its whole month is past the raw tier. */
export function isPartitionDroppable(
  name: string, todayIso: string, rawRetentionDays: number,
): boolean {
  const m = /^ts_points_(\d{4})(\d{2})$/.exec(name);
  if (!m) return false;
  const monthEnd = new Date(Date.UTC(Number(m[1]), Number(m[2]), 1));
  const cutoff = new Date(`${todayIso.slice(0, 10)}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - rawRetentionDays);
  return monthEnd <= cutoff;
}

export function chartTier(rangeDays: number): 'hourly' | 'daily' {
  return rangeDays > 31 ? 'daily' : 'hourly';
}
