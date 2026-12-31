import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { DashboardOps } from "@/api/dashboard";
import { Card } from "./dashboardBits";
import { NoAccess } from "./dashboardNoAccess";
import { LoadingSkeleton } from '@/components/States';
import { ManagementSystemPanel } from '@/components/ManagementSystemPanel'; // FEAT-21

type Ops = DashboardOps | undefined;
type Quality = NonNullable<NonNullable<Ops>["quality"]>;

const pctText = (p: number | null | undefined) =>
  p === null || p === undefined ? "—" : `${p}%`;

/**
 * Item 6 (contract 0.15.203; owner approval 2026-11-26, dashboard proposals): quality, snags and NCR. The open snags
 * and NCRs of the sites in scope, the average closure age of each, and the first-time acceptance rate (Pass over
 * Pass + Fail of the decided inspections). Read only. Answers unavailable without the quality view right.
 * ISDP-05 (migration 1510): the same card shows the KCP/Smart QC control points live — pass/fail, points waiting
 * for a decision, critical failures, blocking points still open, and the Snag/NCR records created at a failure.
 */
export function OpsQualityCard({ ops }: { ops: Ops }) {
  const { t } = useTranslation();
  if (!ops)
    return (
      <LoadingSkeleton rows={3} testid="dash-quality-loading" height={109} />
    );
  const q: Quality = ops.quality;
  return (
    <Card
      title={t("dash.ops.quality_title")}
      testid="dash-ops-quality"
      className="print:break-inside-avoid"
      aside={
        <Link to="/registers/quality" className="text-sm text-accent underline">
          {t("dash.ops.open_quality")}
        </Link>
      }
    >
      <p className="mb-3 text-sm text-mute">{t("dash.ops.quality_hint")}</p>
      <ManagementSystemPanel />
      {!q.available ? (
        <NoAccess testid="dash-quality-unavailable" reason={t("dash.ops.unavailable_quality")} />
      ) : (
        <div className="flex flex-wrap gap-2 text-sm" data-testid="dash-quality">
          <span className="chip border border-line" data-testid="dash-quality-snags-open">
            {t("dash.ops.quality_snags_open")}{" "}
            <b className={`ms-1 tnum ${(q.snags?.open ?? 0) > 0 ? "text-waitInk" : ""}`}>
              {q.snags?.open ?? 0}
            </b>
            <span className="ms-1 text-xs text-mute">
              {t("dash.ops.quality_snags_note", {
                closed: q.snags?.closed ?? 0,
                returned: q.snags?.returned_open ?? 0,
              })}
            </span>
          </span>
          <span className="chip border border-line" data-testid="dash-quality-snags-avg">
            {t("dash.ops.quality_avg_close")}{" "}
            <b className="ms-1 tnum">
              {q.snags?.avg_close_days ?? "—"}{" "}
              {q.snags?.avg_close_days !== null && q.snags?.avg_close_days !== undefined
                ? t("dash.ops.days")
                : ""}
            </b>
          </span>
          <span className="chip border border-line" data-testid="dash-quality-ncrs-open">
            {t("dash.ops.quality_ncrs_open")}{" "}
            <b className={`ms-1 tnum ${(q.ncrs?.open ?? 0) > 0 ? "text-lateInk" : ""}`}>
              {q.ncrs?.open ?? 0}
            </b>
            <span className="ms-1 text-xs text-mute">
              {t("dash.ops.quality_ncrs_note", { closed: q.ncrs?.closed ?? 0 })}
            </span>
          </span>
          <span className="chip border border-line" data-testid="dash-quality-ncrs-avg">
            {t("dash.ops.quality_avg_close")}{" "}
            <b className="ms-1 tnum">
              {q.ncrs?.avg_close_days ?? "—"}{" "}
              {q.ncrs?.avg_close_days !== null && q.ncrs?.avg_close_days !== undefined
                ? t("dash.ops.days")
                : ""}
            </b>
          </span>
          <span className="chip border border-line" data-testid="dash-quality-first-pass">
            {t("dash.ops.quality_first_pass")}{" "}
            <b className="ms-1 tnum">{pctText(q.first_pass_pct)}</b>
          </span>
          {q.qc_points && (
            <span className="flex flex-wrap items-center gap-2" data-testid="dash-quality-qc-points">
              <span className="font-semibold">{t("dash.ops.quality_qc_title")}</span>
              <span className="chip border border-line" data-testid="dash-quality-qc-pass-fail">
                {t("dash.ops.quality_qc_pass_fail", {
                  pass: q.qc_points.pass,
                  fail: q.qc_points.fail,
                  rate: pctText(q.qc_points.pass_rate),
                })}
              </span>
              <span className="chip border border-line" data-testid="dash-quality-qc-pending">
                {t("dash.ops.quality_qc_pending")}{" "}
                <b className={`ms-1 tnum ${q.qc_points.pending > 0 ? "text-waitInk" : ""}`}>
                  {q.qc_points.pending}
                </b>
                <span className="ms-1 text-xs text-mute">
                  {t("dash.ops.quality_qc_kinds", { kcp: q.qc_points.kcp, smart: q.qc_points.smart_qc })}
                </span>
              </span>
              <span className="chip border border-line" data-testid="dash-quality-qc-critical">
                {t("dash.ops.quality_qc_critical")}{" "}
                <b className={`ms-1 tnum ${q.qc_points.critical_failed > 0 ? "text-lateInk" : ""}`}>
                  {q.qc_points.critical_failed}
                </b>
                <span className="ms-1 text-xs text-mute">
                  {t("dash.ops.quality_qc_blocking", { n: q.qc_points.blocking_open })}
                </span>
              </span>
              <span className="chip border border-line" data-testid="dash-quality-qc-created">
                {t("dash.ops.quality_qc_created", {
                  snags: q.qc_points.snags_created,
                  ncrs: q.qc_points.ncrs_created,
                })}
              </span>
            </span>
          )}
        </div>
      )}
    </Card>
  );
}
