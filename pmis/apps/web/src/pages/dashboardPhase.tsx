import { useTranslation } from "react-i18next";
import type { DashboardOps } from "@/api/dashboard";
import { Bar, Card, pct } from "./dashboardBits";
import { StandardTable } from "@/components/StandardTable";

type Ops = DashboardOps | undefined;
type PhaseRow = NonNullable<NonNullable<NonNullable<Ops>["phase_scope"]>["phases"]>[number];

/**
 * Phase scope (contract 0.15.367; approved by Ahmed 2026-11-27): the registered, not cancelled sites per project phase, how many are on air, and the
 * target derived from the scope (all its sites; the monthly On-Air target from the planned dates). Read only; nothing here is typed by anyone.
 */
export function OpsPhaseCard({ ops }: { ops: Ops }) {
  const { t } = useTranslation();
  if (!ops)
    return (
      <p className="text-mute" role="status" data-testid="dash-phase-loading">
        {t("common.loading")}
      </p>
    );
  const p = ops.phase_scope;
  const label = (phase: string | null) => phase ?? t("dash.phase.none");
  return (
    <Card title={t("dash.phase.title")} testid="dash-ops-phase" className="print:break-inside-avoid">
      <p className="mb-3 text-sm text-mute">{t("dash.phase.hint")}</p>
      {!p.available || !p.total || !p.phases ? (
        <p className="text-mute" data-testid="dash-phase-unavailable">{t("dash.phase.unavailable")}</p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-2 text-sm">
            <span className="chip border border-line" data-testid="dash-phase-total" title={t("dash.phase.total_hint")}>
              {t("dash.phase.total")} <b className="ms-1 tnum">{p.total.sites}</b>
            </span>
            <span className="chip border border-line" data-testid="dash-phase-onair" title={t("dash.phase.onair_hint")}>
              {t("dash.phase.on_air")} <b className="ms-1 tnum">{p.total.on_air}</b> ({pct(p.total.progress_pct)})
            </span>
            <span className="chip border border-line" data-testid="dash-phase-monthly" title={t("dash.phase.monthly_hint")}>
              {t("dash.phase.monthly")}{" "}
              <b className="ms-1 tnum">{p.monthly_on_air_auto?.value ?? t("dash.phase.no_target")}</b>
              {p.monthly_on_air_auto?.source === "manual" && (
                <span className="chip ms-1 border border-line text-xs" data-testid="dash-phase-manual">{t("dash.phase.manual")}</span>
              )}
              {p.monthly_on_air_auto?.source !== "manual" && p.monthly_on_air_auto?.planned_end && (
                <span className="ms-1 text-xs text-mute">
                  {t("dash.phase.monthly_basis", { n: p.monthly_on_air_auto.remaining, m: p.monthly_on_air_auto.months_left, d: p.monthly_on_air_auto.planned_end })}
                </span>
              )}
            </span>
          </div>
          <StandardTable<PhaseRow & { id: string }> screen="dash-phase" testid="dash-phase-table" ariaLabel={t("dash.phase.title")} search={false} export={false} exportName="dash-phase" noun="items"
            cols={[
              { id: "phase", label: t("dash.phase.col_phase"), w: 170, pinned: true, text: (r) => label(r.phase), cell: (r) => <span className="font-semibold">{label(r.phase)}</span> },
              { id: "sites", label: t("dash.phase.col_sites"), w: 90, text: (r) => String(r.sites), cell: (r) => <span className="tnum">{r.sites}</span> },
              { id: "on_air", label: t("dash.phase.col_on_air"), w: 90, text: (r) => String(r.on_air), cell: (r) => <span className="tnum">{r.on_air}</span> },
              { id: "progress", label: t("dash.phase.col_progress"), w: 220, text: (r) => String(r.progress_pct ?? ""), cell: (r) => (
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1"><Bar value={r.progress_pct ?? 0} tone="bg-open" /></span>
                  <b className="tnum w-14 text-end">{pct(r.progress_pct)}</b>
                </div>
              ) },
              { id: "target", label: t("dash.phase.col_target"), w: 110, text: (r) => String(r.target_sites), cell: (r) => <span className="tnum">{r.target_sites}</span> },
            ]}
            rows={p.phases.map((r, i) => ({ ...r, id: String(i) }))} rowId={(r) => r.id} rowTestId={(r) => `dash-phase-row-${r.id}`} />
        </>
      )}
    </Card>
  );
}
