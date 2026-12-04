import { useTranslation } from "react-i18next";
import { NoAccess } from "@/components/NoAccess";
import { Link } from "react-router-dom";
import type { DashboardOps } from "@/api/dashboard";
import { ApiError } from "@/api/client";
import { useCompanyScoreRanking } from "@/api/companyScore";
import { avgTotal, bestFirst, scoreTone } from "@/lib/companyScoreGroups";
import { Card } from "./dashboardBits";
import { NoAccess } from "./dashboardNoAccess";

type Ops = DashboardOps | undefined;
type Scorecard = NonNullable<NonNullable<Ops>["contractor_scorecard"]>;
type Level = "ok" | "amber" | "red" | "insufficient";

const TONE: Record<Level, string> = {
  ok: "bg-card2",
  amber: "bg-lateBg text-lateInk",
  red: "bg-lateBg text-lateInk font-bold",
  insufficient: "bg-card2 text-mute",
};

const pctText = (p: number | null | undefined) =>
  p === null || p === undefined ? "—" : `${p}%`;

/**
 * Item 5 (contract 0.15.202; owner approval 2026-11-26, dashboard proposals): the contractor and supplier scorecard.
 * The aggregate of the contractor performance report, so this card and that screen never disagree: the parties per
 * level, the on-time rectification rate of snags, the average delay and the rejection (quality fail / NCR) rate, and
 * the five worst parties. No amounts anywhere. Answers unavailable without the contractors view right.
 */
export function OpsScorecardCard({ ops }: { ops: Ops }) {
  const { t } = useTranslation();
  if (!ops)
    return (
      <p className="text-mute" role="status" data-testid="dash-scorecard-loading">
        {t("common.loading")}
      </p>
    );
  const s: Scorecard = ops.contractor_scorecard;
  return (
    <Card
      title={t("dash.ops.scorecard_title")}
      testid="dash-ops-scorecard"
      className="xl:col-span-2 print:break-inside-avoid"
      aside={
        <Link to="/companies?tab=ranking" className="text-sm text-accent underline">
          {t("dash.ops.open_performance")}
        </Link>
      }
    >
      <p className="mb-3 text-sm text-mute">{t("dash.ops.scorecard_hint")}</p>
      {!s.available ? (
        <NoAccess testid="dash-scorecard-unavailable" reason={t("dash.ops.unavailable_scorecard")} />
      ) : (
        <div data-testid="dash-scorecard">
          <div className="mb-3 flex flex-wrap gap-2 text-sm">
            <span className="chip border border-line" data-testid="dash-scorecard-parties">
              {t("dash.ops.scorecard_parties")} <b className="ms-1 tnum">{s.parties ?? 0}</b>
            </span>
            {(["ok", "amber", "red", "insufficient"] as Level[]).map((lv) => (
              <span
                key={lv}
                className={`chip ${TONE[lv]}`}
                data-testid={`dash-scorecard-level-${lv}`}
                data-level={lv}
              >
                {t(`dash.ops.scorecard_level_${lv}`)}{" "}
                <b className="ms-1 tnum">{s.by_level?.[lv] ?? 0}</b>
              </span>
            ))}
            <span className="chip border border-line" data-testid="dash-scorecard-on-time">
              {t("dash.ops.scorecard_on_time")}{" "}
              <b className="ms-1 tnum">{pctText(s.on_time_pct)}</b>
            </span>
            <span className="chip border border-line" data-testid="dash-scorecard-avg-delay">
              {t("dash.ops.scorecard_avg_delay")}{" "}
              <b className="ms-1 tnum">
                {s.avg_delay_days ?? "—"} {s.avg_delay_days !== null ? t("dash.ops.days") : ""}
              </b>
            </span>
            <span className="chip border border-line" data-testid="dash-scorecard-late-days" title={t("dash.ops.scorecard_late_days_hint")}>
              {t("dash.ops.scorecard_late_days")}{" "}
              <b className="ms-1 tnum">{s.late_days_total} {t("dash.ops.days")}</b>
            </span>
            <span className="chip border border-line" data-testid="dash-scorecard-quality">
              {t("dash.ops.scorecard_rejection")}{" "}
              <b
                className={`ms-1 tnum ${
                  (s.quality?.failed ?? 0) > 0 ? "text-lateInk" : ""
                }`}
              >
                {pctText(s.quality_fail_pct)}
              </b>
              <span className="ms-1 text-xs text-mute">
                {s.quality?.failed ?? 0} / {s.quality?.total ?? 0}
              </span>
            </span>
            <span className="chip border border-line" data-testid="dash-scorecard-snags">
              {t("dash.ops.scorecard_snags")}{" "}
              <b
                className={`ms-1 tnum ${
                  (s.snags?.overdue ?? 0) > 0 ? "text-lateInk" : ""
                }`}
              >
                {s.snags?.overdue ?? 0}
              </b>
              <span className="ms-1 text-xs text-mute">
                {t("dash.ops.scorecard_snags_note", {
                  open: s.snags?.open ?? 0,
                  total: s.snags?.total ?? 0,
                  returned: s.snags?.returned ?? 0,
                })}
              </span>
            </span>
          </div>
          {s.worst && s.worst.length > 0 && (
            <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={t("dash.ops.scorecard_title")}>
            <table className="w-full text-sm" data-testid="dash-scorecard-worst">
              <thead className="text-mute">
                <tr>
                  <th className="p-1 text-start">{t("dash.ops.scorecard_col_party")}</th>
                  <th className="p-1 text-start">{t("dash.ops.scorecard_col_type")}</th>
                  <th className="p-1 text-start">{t("dash.ops.scorecard_col_level")}</th>
                  <th className="p-1 text-start">{t("dash.ops.scorecard_col_delay")}</th>
                  <th className="p-1 text-start">{t("dash.ops.scorecard_col_snags")}</th>
                  <th className="p-1 text-start">{t("dash.ops.scorecard_col_quality")}</th>
                </tr>
              </thead>
              <tbody>
                {s.worst.map((w) => (
                  <tr key={w.party_id} className="border-t border-line">
                    <td className="p-1" data-testid={`dash-scorecard-worst-${w.name}`}>
                      {w.name}
                    </td>
                    <td className="p-1">{w.type}</td>
                    <td className="p-1">
                      <span className={`chip ${TONE[w.level]}`} data-level={w.level}>
                        {t(`dash.ops.scorecard_level_${w.level}`)}
                      </span>
                    </td>
                    <td className="p-1 tnum">{w.delay_days}</td>
                    <td className="p-1 tnum">{w.snags_overdue}</td>
                    <td className="p-1 tnum">{w.quality_failed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </div>
      )}
      <CompanyScoreBlock />
    </Card>
  );
}

/**
 * K6: the company score (K5) on the scorecard: the average, the three best and the three lowest companies with a total. The same numbers as
 * Reports > Contractors > Company score. Left out without the contractors view or without any total.
 */
function CompanyScoreBlock() {
  const { t } = useTranslation();
  const q = useCompanyScoreRanking();
  if (q.error instanceof ApiError && q.error.status === 403) return null;
  const scored = bestFirst(q.data?.items ?? []).filter((i) => i.total !== null);
  if (!scored.length) return null;
  const best = scored.slice(0, 3);
  const low = scored.length > 3 ? scored.slice(-3).reverse() : [];
  const row = (s: (typeof scored)[number]) => (
    <li key={s.party_id} className="flex items-center gap-2" data-testid={`dash-cscore-${s.name}`}>
      <span className="min-w-0 flex-1 truncate" title={s.name}>{s.name}</span>
      <span className={`chip tnum ${scoreTone(s.total)}`}>{s.total}</span>
      {s.manual && <span className="chip bg-card2 text-xs" title={s.adjustment?.reason}>{t("companyScore.manual")}</span>}
    </li>
  );
  return (
    <div className="mt-4 border-t border-line pt-3" data-testid="dash-company-score">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <b>{t("dash.ops.cscore_title")}</b>
        <span className="chip border border-line" title={t("dash.ops.cscore_avg_hint")} data-testid="dash-cscore-avg">
          {t("companyScore.avg")} <b className="ms-1 tnum">{avgTotal(scored)}</b>
        </span>
        <Link to="/reports/contractors" className="ms-auto text-sm text-accent underline">{t("dash.ops.cscore_open")}</Link>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 text-sm">
        <div><p className="mb-1 text-xs text-mute">{t("dash.ops.cscore_best")}</p><ul className="space-y-1">{best.map(row)}</ul></div>
        {low.length > 0 && <div><p className="mb-1 text-xs text-mute">{t("dash.ops.cscore_low")}</p><ul className="space-y-1">{low.map(row)}</ul></div>}
      </div>
    </div>
  );
}
