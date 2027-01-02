type Json = Record<string, unknown>;

/**
 * Contract 0.15.1220: the Project Status figure of a dashboard tab. `codes` are the activities the tab counts (Settings > Dashboard). The figure is the weighted
 * mean of the listed activities that could be measured, with their own weights. Plan figures belong to the whole activity set, so they are left empty for a tab.
 * Without activities in the figure, or without a list, the figure is returned unchanged.
 */
export function tabProjectStatus(ps: unknown, codes: string[] | null): unknown {
  if (!codes || !ps || typeof ps !== 'object') return ps;
  const src = ps as Json;
  if (!Array.isArray(src.activities)) return ps;
  const kept = (src.activities as Json[]).filter((a) => codes.includes(String(a.code)));
  let w = 0;
  let sum = 0;
  for (const a of kept) {
    if (a.measured === false) continue;
    const wt = Number(a.weight ?? 0);
    w += wt;
    sum += wt * Number(a.progress_pct ?? 0);
  }
  return {
    ...src,
    activities: kept,
    progress_pct: w > 0 ? Math.round((sum / w) * 100) / 100 : 0,
    planned_pct: null,
    progress_vs_plan_index: null,
    spi: null,
    partial_index: null,
    plan_coverage_pct: 0,
    tab_activities: codes,
  };
}

/** The activity codes of a tab: CW and TE read the setting, every other view (PMO) counts all. */
export function tabCodes(view: string | undefined, setting: { cw?: unknown; te?: unknown }): string[] | null {
  const list = view === 'CW' ? setting.cw : view === 'TE' ? setting.te : null;
  return Array.isArray(list) ? list.map(String) : null;
}
