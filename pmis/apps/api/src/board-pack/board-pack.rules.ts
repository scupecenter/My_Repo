/**
 * Telecom compute keys and the governance board pack (migration 11722,
 * programme71 points 14 and 19). The twelve dictionary keys of 9647 compute
 * through pmo_telecom_metrics_compute into the one pmo_metric_values store;
 * cost_per_on_air stays unavailable until finance cost lands, never invented.
 * The board pack renders from Report Center sections and schedules by cadence.
 */
export const TELECOM_COMPUTE_KEYS = ["on_air_planned", "on_air_actual", "on_air_rate_pct", "on_air_forecast",
  "grid_power_ready_pct", "optical_fiber_ready_pct", "cw_complete_pct", "te_complete_pct", "hoto_complete_pct",
  "cost_per_on_air", "contractor_on_air_share_pct", "contractor_late_pct"] as const;
export const BOARD_PACK_SETTINGS = {
  enabled: false, cadence: "monthly", day_of_month: 1, hour_utc: 6, format: "markdown",
  sections: ["portfolio", "finance", "risk", "benefits", "decisions"], recipients: [] as string[],
  labels: { en: "Governance board pack", ar: "حزمة مجلس الحوكمة" },
} as const;
export interface BoardPackSection { key: string; title_en: string; title_ar?: string | null; lines: string[] }
export function renderBoardPack(input: { title_en: string; title_ar?: string | null; period: string; sections: BoardPackSection[]; generated_at: string }): string {
  const out = [`# ${input.title_en}`, input.title_ar ? `## ${input.title_ar}` : "", `Period: ${input.period} · Generated: ${input.generated_at}`, ""];
  for (const s of input.sections) {
    out.push(`## ${s.title_en}${s.title_ar ? ` / ${s.title_ar}` : ""}`);
    out.push(...(s.lines.length ? s.lines.map((l) => `- ${l}`) : ["- No data in scope."]), "");
  }
  return out.filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
}
/** Next scheduled run (UTC) for a monthly/weekly cadence; strictly after `fromIso`. */
export function nextBoardPackRun(fromIso: string, cfg: { cadence: string; day_of_month: number; hour_utc: number }): string {
  const from = new Date(fromIso);
  if (cfg.cadence === "weekly") {
    const next = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), cfg.hour_utc));
    do { next.setUTCDate(next.getUTCDate() + 1); } while (next.getUTCDay() !== 1 || next <= from);
    return next.toISOString();
  }
  let next = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), Math.min(28, Math.max(1, cfg.day_of_month)), cfg.hour_utc));
  if (next <= from) next = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, Math.min(28, Math.max(1, cfg.day_of_month)), cfg.hour_utc));
  return next.toISOString();
}
export function boardPackDue(lastRunIso: string | null, nowIso: string, cfg: { cadence: string; day_of_month: number; hour_utc: number }): boolean {
  if (!lastRunIso) return true;
  return nextBoardPackRun(lastRunIso, cfg) <= nowIso;
}
