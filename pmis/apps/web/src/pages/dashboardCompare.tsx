import { useTranslation } from "react-i18next";
import type { Dashboard, DashboardOps } from "@/api/dashboard";
import { Card } from "./dashboardBits";
import { StandardTable } from "@/components/StandardTable";

type Ops = DashboardOps | undefined;
type Region = Dashboard["regions"]["items"][number];
type Party = NonNullable<NonNullable<NonNullable<Ops>["compare"]>["contractors"]>[number];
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
          <StandardTable<Region> screen="dash-compare-regions" testid="dash-compare-regions" ariaLabel={t("dash.ops.compare_regions")} search={false} export={false} exportName="dash-compare-regions" noun="items"
            cols={[
              { id: "region", label: t("dash.ops.compare_region"), w: 190, pinned: true, text: (r) => (ar && r.region_name_ar ? r.region_name_ar : r.region_name), cell: (r) => (
                <>
                  {ar && r.region_name_ar ? r.region_name_ar : r.region_name}
                  {r.region_id === best && <span className="chip ms-2 border border-line" data-testid="dash-compare-best">{t("dash.ops.compare_best")}</span>}
                  {r.region_id === worst && <span className={`chip ms-2 ${TONE.amber}`} data-testid="dash-compare-worst">{t("dash.ops.compare_worst")}</span>}
                </>
              ) },
              { id: "sites", label: t("dash.ops.compare_sites"), w: 90, text: (r) => String(r.sites_total), cell: (r) => <span className="tnum">{r.sites_total}</span> },
              { id: "progress", label: t("dash.ops.compare_progress"), w: 170, text: (r) => String(r.progress_pct), cell: (r) => (
                <div className="flex items-center gap-2">
                  <div className="h-2 w-24 rounded bg-card2" aria-hidden="true">
                    <div className="h-2 rounded bg-teal-700" style={{ width: `${Math.min(100, Math.max(0, r.progress_pct))}%` }} />
                  </div>
                  <span className="tnum">{r.progress_pct}%</span>
                </div>
              ) },
              { id: "late", label: t("dash.ops.compare_late"), w: 90, text: (r) => String(r.late ?? 0), cell: (r) => <span className="tnum">{r.late ?? 0}</span> },
            ]}
            rows={ranked} rowId={(r) => String(r.region_id)} rowTestId={(r) => `dash-compare-region-${r.region_id}`} />
        </section>
        {parties !== null && (
          <section aria-label={t("dash.ops.compare_contractors")}>
            <h4 className="mb-2 text-sm font-semibold">{t("dash.ops.compare_contractors")}</h4>
            {parties.length === 0 ? (
              <p className="text-sm text-mute" data-testid="dash-compare-none">{t("dash.ops.compare_none")}</p>
            ) : (
              <StandardTable<Party> screen="dash-compare-contractors" testid="dash-compare-contractors" ariaLabel={t("dash.ops.compare_contractors")} search={false} export={false} exportName="dash-compare-contractors" noun="items"
                cols={[
                  { id: "party", label: t("dash.ops.compare_party"), w: 190, pinned: true, text: (p) => p.name, cell: (p) => p.name },
                  { id: "level", label: t("dash.ops.compare_level"), w: 130, text: (p) => t(`dash.ops.compare_level_${p.level}`), cell: (p) => <span className={`chip ${TONE[p.level as Level]}`}>{t(`dash.ops.compare_level_${p.level}`)}</span> },
                  { id: "delay", label: t("dash.ops.compare_delay"), w: 100, text: (p) => String(p.delay_days), cell: (p) => <span className="tnum">{p.delay_days}</span> },
                  { id: "snags", label: t("dash.ops.compare_snags"), w: 110, text: (p) => `${p.snags_open} / ${p.snags_overdue}`, cell: (p) => <span className="tnum">{p.snags_open} / {p.snags_overdue}</span> },
                  { id: "quality", label: t("dash.ops.compare_quality"), w: 130, text: (p) => `${p.quality_failed}${p.quality_fail_pct !== null ? ` (${p.quality_fail_pct}%)` : ""}`, cell: (p) => <span className="tnum">{p.quality_failed}{p.quality_fail_pct !== null ? ` (${p.quality_fail_pct}%)` : ""}</span> },
                ]}
                rows={parties} rowId={(p) => String(p.party_id)} rowTestId={(p) => `dash-compare-party-${p.party_id}`} />
            )}
          </section>
        )}
      </div>
    </Card>
  );
}
