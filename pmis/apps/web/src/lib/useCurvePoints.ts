import { useMemo } from "react";
import type { ProjectStatusSnapshot } from "@/api/dashboard";
import { useCurveSource, useProgressCurve } from "@/api/dashboardSettings";
import type { ScurvePoint } from "@/lib/scurve";

/**
 * The points of the progress curve card: the weekly values computed from task data when the curve source is tasks (or tasks plus daily reports), else the saved Project Status snapshots
 * (region rows left out). One place, so the card and the forecast-window preview read the same points.
 */
export function useCurvePoints(snaps: { items?: ProjectStatusSnapshot[] } | undefined): ScurvePoint[] {
  const source = useCurveSource().data?.source;
  const fromTasks = source === "tasks" || source === "tasks_reports";
  const computed = useProgressCurve(fromTasks).data;
  return useMemo(
    () =>
      fromTasks && computed && computed.points.length > 0
        ? computed.points.map((p) => ({ date: p.date, actual: p.progress_pct, planned: p.planned_pct }))
        : (snaps?.items ?? [])
            .filter((s) => s.scope !== "region")
            .map((s) => ({ date: s.taken_on, actual: s.progress_pct ?? null, planned: s.planned_pct ?? null })),
    [snaps, fromTasks, computed],
  );
}
