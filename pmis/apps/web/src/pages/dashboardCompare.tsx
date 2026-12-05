import { useTranslation } from "react-i18next";
import type { Dashboard, DashboardOps } from "@/api/dashboard";
import { Card } from "./dashboardBits";
import { StandardTable, type StdCol } from "@/components/StandardTable";

type Ops = DashboardOps | undefined;
type Region = Dashboard["regions"]["items"][number];
type Level = "ok" | "amber" | "red" | "insufficient";

const TONE: Record<Level, string> = {
  ok: "bg-card2",
  amber: "bg-lateBg text-lateInk",
  red: "bg-lateBg text-lateInk font-bold",
  insufficient: "bg-card2 text-mute",
};

/**
 * Item 10 (contract 0.15.207; owner approval 2026-11-26, dashboard proposals): regions and contractors side by side.
 * The regions come from the dashboard regions the page already holds (so the filters and the caller's regions apply),
 * ranked by progress with the late tasks beside them; the contractors are the performance report parties, worst first.
 * No amounts anywhere. Without the contractors view right the contractors half is left out.
 */
export function OpsCompareCard({ ops, regions }: { ops: Ops; regions: Region[] }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === "ar";
  const parties = ops?.compare?.available ? (ops.compare.contractors ?? []) : null;
  if (regions.length === 0 && parties === null) return null;
  const ranked = [...regions].sort((a, b) => b.progress_pct - a.progress_pct);
  const best = ranked[0]?.region_id;
  const worst = ranked.length > 1 ? ranked[ranked.length - 1].region_id : undefined;
  return (
    <Card title={t("dash.ops.compare_title")} testid="dash-ops-compare" className="print:break-inside-avoid">
      <p className="mb-3 text-sm text-mute">{t("dash.ops.compare_hint")}</p>
      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-label={t("dash.ops.compare_regions")}>
          <h4 className="mb-2 text-sm font-semibold">{t("dash.ops.compare_regions")}</h4>
          <div className="overflow-x-auto">
            <StandardTable screen="dash-compare-regions" testid="dash-compare-regions" cols={([
              { id: 'region', label: t("dash.ops.compare_region"), w: 220, cell: (r) => <>{ar && r.region_name_ar ? r.region_name_ar : r.region_name}
                {r.region_id === best && <span className="chip ms-2 border border-line" data-testid="dash-compare-best">{t("dash.ops.compare_best")}</span>}
                {r.region_id === worst && <span className={`chip ms-2 ${TONE.amber}`} data-testid="dash-compare-worst">{t("dash.ops.compare_worst")}</span>}</>, text: (r) => r.region_name },
              { id: 'sites', label: t("dash.ops.compare_sites"), w: 90, cell: (r) => <span className="tnum">{r.sites_total}</span>, text: (r) => String(r.sites_total) },
              { id: 'progress', label: t("dash.ops.compare_progress"), w: 180, cell: (r) => <span className="flex items-center gap-2"><span className="h-2 w-24 rounded bg-card2" aria-hidden="true"><span className="block h-2 rounded bg-teal-700" style={{ width: `${Math.min(100, Math.max(0, r.progress_pct))}%` }} /></span><span className="tnum">{r.progress_pct}%</span></span>, text: (r) => `${r.progress_pct}%` },
              { id: 'late', label: t("dash.ops.compare_late"), w: 90, cell: (r) => <span className="tnum">{r.late ?? 0}</span>, text: (r) => String(r.late ?? 0) },
            ] as StdCol<(typeof ranked)[number]>[])} rows={ranked} rowId={(r) => String(r.region_id)} rowTestId={(r) => `dash-compare-region-${r.region_id}`}
              exportName="dash-compare-regions" noun="records" />
          </div>
        </section>
        {parties !== null && (
          <section aria-label={t("dash.ops.compare_contractors")}>
            <h4 className="mb-2 text-sm font-semibold">{t("dash.ops.compare_contractors")}</h4>
            {parties.length === 0 ? (
              <p className="text-sm text-mute" data-testid="dash-compare-none">{t("dash.ops.compare_none")}</p>
            ) : (
              <div className="overflow-x-auto">
                <StandardTable screen="dash-compare-contractors" testid="dash-compare-contractors" cols={([
                  { id: 'party', label: t("dash.ops.compare_party"), w: 220, cell: (p) => <>{p.name}</>, text: (p) => p.name },
                  { id: 'level', label: t("dash.ops.compare_level"), w: 110, cell: (p) => <span className={`chip ${TONE[p.level as Level]}`}>{t(`dash.ops.compare_level_${p.level}`)}</span>, text: (p) => t(`dash.ops.compare_level_${p.level}`) },
                  { id: 'delay', label: t("dash.ops.compare_delay"), w: 100, cell: (p) => <span className="tnum">{p.delay_days}</span>, text: (p) => String(p.delay_days) },
                  { id: 'snags', label: t("dash.ops.compare_snags"), w: 120, cell: (p) => <span className="tnum">{p.snags_open} / {p.snags_overdue}</span>, text: (p) => `${p.snags_open}/${p.snags_overdue}` },
                  { id: 'quality', label: t("dash.ops.compare_quality"), w: 130, cell: (p) => <span className="tnum">{p.quality_failed}{p.quality_fail_pct !== null ? ` (${p.quality_fail_pct}%)` : ""}</span>, text: (p) => String(p.quality_failed) },
                ] as StdCol<(typeof parties)[number]>[])} rows={parties} rowId={(p) => p.party_id} rowTestId={(p) => `dash-compare-party-${p.party_id}`}
                  exportName="dash-compare-contractors" noun="records" />
              </div>
            )}
          </section>
        )}
      </div>
    </Card>
  );
}
