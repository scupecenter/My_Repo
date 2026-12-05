/**
 * Contract 0.15.1191: the rule that puts the Site Daily Reports into the progress curve, kept apart from the database reads so it can be tested with numbers.
 * Per site: the latest approved report up to the week date replaces the task-derived progress of that site when the report is dated after the last approved
 * task date of the site (reports fill the gap between task approvals); otherwise the task figure stays. The project figure moves by the mean difference
 * over the sites in scope (each site weighs the same). The result stays between 0 and 100.
 */
export interface CurveSiteRow {
  key: string;
  progress_pct: number | null | undefined;
}

export interface CurveSiteReport {
  code: string;
  pct: string | number;
  /** The report date, yyyy-mm-dd. */
  rdate: string;
  /** The last approved task date of the site up to the week date, yyyy-mm-dd, or null when it has none. */
  last_task: string | null;
}

export function applyReports(progress: number, rows: CurveSiteRow[], reports: CurveSiteReport[]): { progress: number; fed: number } {
  let delta = 0;
  let fed = 0;
  for (const row of rows) {
    const hit = reports.find((x) => x.code === row.key);
    if (!hit || row.progress_pct === null || row.progress_pct === undefined) continue;
    if (hit.last_task !== null && hit.rdate <= hit.last_task) continue;
    delta += Math.min(100, Math.max(0, Number(hit.pct))) - Number(row.progress_pct);
    fed += 1;
  }
  if (rows.length > 0 && fed > 0) return { progress: Math.min(100, Math.max(0, progress + delta / rows.length)), fed };
  return { progress, fed };
}
