import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMilestoneFlow, type MilestoneFlow } from "@/api/dashboard";
import { EChart, type Palette } from "@/components/EChart";

const FONT = "Cairo, system-ui, sans-serif";
type Mode = "burnup" | "burndown" | "flow";
type Row = MilestoneFlow["items"][number];
export type FlowPoint = { date: string; applicable: number; done: number; ready: number; waiting: number };

/** One point per snapshot date: the rows of the chosen milestone (or of all of them, added up). Oldest first. */
export function flowPoints(items: Row[], code: string): FlowPoint[] {
  const by = new Map<string, FlowPoint>();
  for (const r of items) {
    if (code !== "" && r.code !== code) continue;
    const p = by.get(r.snapshot_date) ?? { date: r.snapshot_date, applicable: 0, done: 0, ready: 0, waiting: 0 };
    p.applicable += r.applicable;
    p.done += r.done;
    p.ready += r.ready;
    p.waiting += r.waiting;
    by.set(r.snapshot_date, p);
  }
  return [...by.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Milestone codes in their workflow order (first seq seen, then code). */
export function flowCodes(items: Row[]): string[] {
  const seq = new Map<string, number>();
  for (const r of items) if (!seq.has(r.code)) seq.set(r.code, r.seq ?? 9999);
  return [...seq.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)).map(([c]) => c);
}

/**
 * Burnup, burndown and cumulative flow of the milestones (contract 0.15.9521), read from the frozen weekly snapshots through GET /dashboard/milestone-flow.
 * Burnup: done against the applicable sites (the scope line moves when the scope changes). Burndown: applicable minus done. Flow: done, open with the gate open
 * and open with the gate closed, stacked. Nothing is recomputed from live data. Shown inside the progress curve card.
 */
export function MilestoneBurn() {
  const { t } = useTranslation();
  const q = useMilestoneFlow(26);
  const [mode, setMode] = useState<Mode>("burnup");
  const [code, setCode] = useState("");
  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const codes = useMemo(() => flowCodes(items), [items]);
  const pts = useMemo(() => flowPoints(items, code), [items, code]);
  const modeLabel = t(`dash.burn.mode_${mode}`);

  const build = useMemo(
    () => (p: Palette, rtl: boolean) => {
      const line = (name: string, data: number[], color: string, dashed = false) => ({
        name, type: "line", symbol: "circle", symbolSize: 4, data, itemStyle: { color }, lineStyle: { color, width: 2, type: dashed ? "dashed" : "solid" },
      });
      const band = (name: string, data: number[], color: string) => ({ name, type: "line", stack: "flow", symbol: "none", areaStyle: { color, opacity: 0.55 }, lineStyle: { color, width: 1 }, itemStyle: { color }, data });
      const series =
        mode === "burnup"
          ? [line(t("dash.burn.applicable"), pts.map((x) => x.applicable), p.mute, true), line(t("dash.burn.done"), pts.map((x) => x.done), p.done)]
          : mode === "burndown"
            ? [line(t("dash.burn.remaining"), pts.map((x) => x.applicable - x.done), p.accent)]
            : [band(t("dash.burn.done"), pts.map((x) => x.done), p.done), band(t("dash.burn.ready"), pts.map((x) => x.ready), p.open), band(t("dash.burn.waiting"), pts.map((x) => x.waiting), p.wait)];
      return {
        textStyle: { fontFamily: FONT },
        aria: { enabled: true },
        tooltip: { trigger: "axis" },
        legend: { top: 0, textStyle: { color: p.mute } },
        grid: { left: 16, right: 16, top: 32, bottom: 8, containLabel: true },
        xAxis: { type: "category", data: pts.map((x) => x.date), axisLabel: { color: p.mute, hideOverlap: true }, axisLine: { lineStyle: { color: p.line } } },
        yAxis: { type: "value", min: 0, minInterval: 1, position: rtl ? "right" : "left", axisLabel: { color: p.mute }, splitLine: { lineStyle: { color: p.line } } },
        series,
      };
    },
    [pts, mode, t],
  );

  if (q.data && !q.data.available) return null;
  const tab = (m: Mode) => (
    <button key={m} type="button" className={`btn ${mode === m ? "btn-primary" : ""}`} aria-pressed={mode === m} data-testid={`dash-burn-mode-${m}`} onClick={() => setMode(m)}>
      {t(`dash.burn.mode_${m}`)}
    </button>
  );
  return (
    <section className="mt-6 border-t border-line pt-4" data-testid="dash-burn">
      <h3 className="mb-1 text-base font-semibold">{t("dash.burn.title")}</h3>
      <p className="mb-3 text-sm text-mute">{t("dash.burn.hint")}</p>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {(["burnup", "burndown", "flow"] as Mode[]).map(tab)}
        <label className="ms-auto flex items-center gap-2 text-sm">
          {t("dash.burn.milestone")}
          <select className="input" value={code} onChange={(e) => setCode(e.target.value)} data-testid="dash-burn-milestone">
            <option value="">{t("dash.burn.all")}</option>
            {codes.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </label>
      </div>
      {pts.length === 0 ? (
        <p className="py-4 text-center text-sm text-mute" data-testid="dash-burn-empty">{t("dash.burn.empty")}</p>
      ) : (
        <EChart
          build={build}
          height={240}
          label={t("dash.burn.chart_label", { mode: modeLabel, list: pts.map((x) => `${x.date}: ${x.done}/${x.applicable}`).join(", ") })}
          testid="dash-burn-chart"
        />
      )}
    </section>
  );
}
