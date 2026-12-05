import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { DashboardOps } from "@/api/dashboard";
import { Card } from "./dashboardBits";
import { DataTable } from '@/components/DataTable';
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
            <DataTable
  testid="dash-scorecard-worst"
  headClass="text-mute"
  rows={s.worst}
  rowKey={(w) => w.party_id}
  rowClass="border-t border-line"
  thClass="p-1 text-start"
  tdClass="p-1"
  cols={[
    { id: 'c0', head: t("dash.ops.scorecard_col_party"), tdAttrs: (w) => ({ 'data-testid': `dash-scorecard-worst-${w.name}` }), cell: (w) => w.name },
    { id: 'c1', head: t("dash.ops.scorecard_col_type"), cell: (w) => w.type },
    { id: 'c2', head: t("dash.ops.scorecard_col_level"), cell: (w) => (
<span className={`chip ${TONE[w.level]}`} data-level={w.level}>
                        {t(`dash.ops.scorecard_level_${w.level}`)}
                      </span>
) },
    { id: 'c3', head: t("dash.ops.scorecard_col_delay"), td: 'tnum', cell: (w) => w.delay_days },
    { id: 'c4', head: t("dash.ops.scorecard_col_snags"), td: 'tnum', cell: (w) => w.snags_overdue },
    { id: 'c5', head: t("dash.ops.scorecard_col_quality"), td: 'tnum', cell: (w) => w.quality_failed },
  ]}
/>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
