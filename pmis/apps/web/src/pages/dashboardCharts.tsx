import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Fig } from "@/components/AnimatedNumber";
import { EChart, type Palette } from "@/components/EChart";
import { Card, num } from "./dashboardBits";
import type { components } from "@/api/schema";

type Dash = components["schemas"]["Dashboard"];
const STATUSES = ["completed", "in_progress", "on_hold", "not_started"] as const;

/** A tile too small for its text shows no label (the tooltip still names it): below this share of all sites. Text that is wider than its tile is cut with an ellipsis. */
export const TREEMAP_MIN_LABEL_SHARE = 0.04;
export const treemapLabelText = (name: string, value: number, total: number): string => (total > 0 && value / total >= TREEMAP_MIN_LABEL_SHARE ? name : "");

/** Treemap (sites by region and status) and funnel (sites per milestone): two views of the numbers the dashboard already returns (no new request). */
export function SitesTreemapCard({ d }: { d: Dash }) {
  const { t } = useTranslation();
  return (
    <Card title={t("dash.charts.treemap_title")} testid="dash-treemap" aside={<span className="text-xs text-mute" title={t("dash.charts.treemap_hint")}>ⓘ</span>}>
      <SitesTreemapBody d={d} />
    </Card>
  );
}

/** The treemap without its card, so it can sit inside Region health as one of its styles (DB-M). */
export function SitesTreemapBody({ d }: { d: Dash }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const regions = d.regions.items.filter((r) => r.sites_total > 0);
  const total = regions.reduce((a, r) => a + r.sites_total, 0);
  const build = useMemo(
    () => (p: Palette) => {
      const colour: Record<(typeof STATUSES)[number], string> = { completed: p.done, in_progress: p.open, on_hold: p.wait, not_started: p.lock };
      return {
        tooltip: { formatter: (i: { name: string; value: number }) => `${i.name}: ${t("dash.charts.sites", { n: i.value })}` },
        series: [{
          type: "treemap", roam: false, nodeClick: false, breadcrumb: { show: false }, width: "100%", height: "100%",
          label: { show: true, color: "#fff", overflow: "truncate", ellipsis: "…", formatter: (i: { name: string; value: number }) => treemapLabelText(i.name, i.value, total) },
          upperLabel: { show: true, height: 20, color: p.ink, overflow: "truncate", ellipsis: "…" },
          itemStyle: { borderColor: p.card, borderWidth: 1, gapWidth: 1 },
          data: regions.map((r) => ({
            name: (ar && r.region_name_ar) || r.region_name,
            children: STATUSES.map((s) => ({ name: t(`dash.charts.status.${s}`), value: r.by_overall_status[s] ?? 0, itemStyle: { color: colour[s] } })).filter((c) => c.value > 0),
          })),
        }],
      };
    },
    [regions, ar, t, total],
  );
  return (
    <>
      {regions.length === 0 ? (
        <p className="text-sm text-mute" data-testid="dash-treemap-empty">{t("dash.charts.empty")}</p>
      ) : (
        <>
          <EChart build={build} height={260} label={t("dash.charts.label_treemap")} testid="dash-treemap-chart" />
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-mute" data-testid="dash-treemap-list">
            {regions.map((r) => (
              <li key={r.region_id} data-testid={`dash-treemap-row-${r.region_id}`}>
                {(ar && r.region_name_ar) || r.region_name}: <span className="tnum"><Fig v={num(r.sites_total)} k="dash-charts-1" /></span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export function PipelineFunnelCard({ d }: { d: Dash }) {
  const { t } = useTranslation();
  return (
    <Card title={t("dash.charts.funnel_title")} testid="dash-funnel" aside={<span className="text-xs text-mute" title={t("dash.charts.funnel_hint")}>ⓘ</span>}>
      <PipelineFunnelBody d={d} />
    </Card>
  );
}

/** The funnel without its card, so it can sit inside the Pipeline card as one of its styles (DB-M). */
export function PipelineFunnelBody({ d }: { d: Dash }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const ms = [...d.headline.milestones].sort((a, b) => a.order - b.order);
  const build = useMemo(
    () => (p: Palette) => ({
      tooltip: { formatter: (i: { name: string; value: number }) => `${i.name}: ${t("dash.charts.sites", { n: i.value })}` },
      series: [{
        type: "funnel", sort: "none", left: "5%", width: "90%", top: 4, bottom: 4, gap: 2, minSize: "8%",
        label: { show: true, position: "inside", color: "#fff", formatter: "{b}: {c}" },
        itemStyle: { borderColor: p.card, borderWidth: 1, color: p.accent },
        data: ms.map((m) => ({ name: (ar && m.name_ar) || m.name_en, value: m.done })),
      }],
    }),
    [ms, ar, t],
  );
  return (
    <>
      {ms.length === 0 ? (
        <p className="text-sm text-mute" data-testid="dash-funnel-empty">{t("dash.charts.empty")}</p>
      ) : (
        <>
          <EChart build={build} height={260} label={t("dash.charts.label_funnel")} testid="dash-funnel-chart" />
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-mute" data-testid="dash-funnel-list">
            {ms.map((m) => (
              <li key={m.code} data-testid={`dash-funnel-row-${m.code}`}>
                {(ar && m.name_ar) || m.name_en}: <span className="tnum"><Fig v={num(m.done)} k="dash-charts-2" /></span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
