import { Link } from "react-router-dom";
import { LoadingSkeleton, QueryError } from "@/components/States";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDashboardBaselineVariance, type DashboardQuery } from "@/api/dashboard";
import { Card, num } from "./dashboardBits";

/**
 * R2-2 (contract 0.15.1440): baseline against actual per region or contractor and milestone, in working days. Reads
 * GET /dashboard/baseline-variance only (the plan as frozen when the baseline version was approved). Shown, hidden and
 * ordered per tab from Settings > Dashboard (card code ops_baseline_variance).
 */
export function OpsBaselineVarianceCard({ q }: { q: DashboardQuery }) {
  const { t, i18n } = useTranslation();
  const [pick, setPick] = useState<"region" | "contractor" | null>(null);
  const [version, setVersion] = useState('');
  const [detail, setDetail] = useState<{ group_key: string; milestone_code: string }>();
  const [page, setPage] = useState(1);
  const result = useDashboardBaselineVariance(q, pick, { ...(version ? { baseline_version: version } : {}), ...detail, page });
  const { data } = result;
  if (result.isLoading) return <LoadingSkeleton testid="dash-baseline-variance-loading" />;
  if (result.isError) return <QueryError error={result.error} onRetry={() => void result.refetch()} testid="dash-baseline-variance-error" />;
  const group = pick ?? data?.group ?? "region";
  const groups = data?.groups ?? [];
  const base = data?.baseline ?? null;
  const date = base?.approved_at ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(new Date(base.approved_at)) : "–";
  const nameOf = (g: { name: string; name_ar: string | null }) => (g.name === "" && group === "contractor" ? t("dash.baseline_variance.no_contractor") : (i18n.language === "ar" && g.name_ar) || g.name);
  return (
    <Card
      title={t("dash.baseline_variance.title")}
      testid="dash-baseline-variance"
      aside={
        <div className="flex gap-1" role="group" aria-label={t("dash.baseline_variance.group")}>
          {(["region", "contractor"] as const).map((g) => (
            <button
              key={g}
              type="button"
              className={`rounded border px-2 py-0.5 text-sm ${group === g ? "border-accent text-accent" : "border-line text-mute"}`}
              aria-pressed={group === g}
              onClick={() => { setPick(g); setDetail(undefined); setPage(1); }}
              data-testid={`dash-baseline-variance-${g}`}
            >
              {t(g === "region" ? "dash.progress_groups.by_region" : "dash.progress_groups.by_contractor")}
            </button>
          ))}
        </div>
      }
      className="print:break-inside-avoid"
    >
      <label className="flex flex-wrap items-center gap-2 mb-2">{t('dash.baseline_variance.version')}
        <select className="input" data-testid="dash-baseline-version" value={version || String(base?.version ?? '')}
          onChange={(e) => { setVersion(e.target.value); setDetail(undefined); setPage(1); }}>
          {(data?.versions ?? []).map((v) => <option key={v.id} value={v.version}>{v.version} {v.label ?? ''}</option>)}
        </select>
      </label>
      {base?.source === 'legacy_capture' && <p role="note" data-testid="dash-baseline-legacy" className="text-sm text-mute">{t('dash.baseline_variance.legacy', { date: base.captured_at?.slice(0, 10) ?? '' })}</p>}
      <p className="mb-1 text-sm text-mute">{t("dash.baseline_variance.hint")}</p>
      <p className="mb-3 text-xs text-mute" data-testid="dash-baseline-variance-basis">
        {base ? t("dash.baseline_variance.baseline", { version: base.version, date }) : t("dash.baseline_variance.no_baseline")}
      </p>
      {groups.length === 0 ? (
        <p className="py-6 text-center text-sm text-mute" data-testid="dash-baseline-variance-empty">
          {t("dash.baseline_variance.empty")}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="dash-baseline-variance-table">
            <thead>
              <tr className="text-mute">
                <th className="py-1 pe-3 text-start font-medium">{t("dash.baseline_variance.group")}</th>
                <th className="px-2 text-start font-medium">{t("dash.baseline_variance.milestone")}</th>
                <th className="px-2 text-end font-medium">{t("dash.baseline_variance.units")}</th>
                <th className="px-2 text-end font-medium">{t("dash.baseline_variance.achieved")}</th>
                <th className="px-2 text-end font-medium">{t("dash.baseline_variance.on_time")}</th>
                <th className="px-2 text-end font-medium">{t("dash.baseline_variance.overdue")}</th>
                <th className="px-2 text-end font-medium">{t("dash.baseline_variance.avg")}</th>
                <th className="ps-2 text-end font-medium">{t("dash.baseline_variance.worst")}</th>
              </tr>
            </thead>
            <tbody>
              {groups.flatMap((g) =>
                g.milestones.map((m, i) => (
                  <tr key={`${g.group_key}-${m.milestone_code}`} className={i === 0 ? "border-t border-line" : ""}>
                    <td className="py-1 pe-3">{i === 0 ? nameOf(g) : ""}</td>
                    <td className="px-2">{m.milestone_code}</td>
                    <td className="tnum px-2 text-end">{num(m.units)}</td>
                    <td className="tnum px-2 text-end">{num(m.achieved)}</td>
                    <td className="tnum px-2 text-end">{num(m.on_time)}</td>
                    <td className="tnum px-2 text-end"><button className="underline" type="button" disabled={!m.overdue_open}
                      aria-label={t('dash.baseline_variance.drill', { group: nameOf(g), milestone: m.milestone_code })}
                      onClick={() => { setDetail({ group_key: g.group_key, milestone_code: m.milestone_code }); setPage(1); }}>{num(m.overdue_open)}</button></td>
                    <td className="tnum px-2 text-end">{m.avg_variance_wd === null ? "–" : num(m.avg_variance_wd)}</td>
                    <td className="tnum ps-2 text-end">{m.max_overdue_wd === null ? "–" : num(m.max_overdue_wd)}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      )}
      {detail && <section className="mt-3 space-y-2" data-testid="dash-baseline-drilldown">
        <h3>{t('dash.baseline_variance.detail', { milestone: detail.milestone_code, count: data?.drilldown.total ?? 0 })}</h3>
        <ul>{data?.drilldown.items.map((row) => <li key={row.site_id} className="flex gap-3">
          <Link className="underline" to={`/sites/${row.site_id}`}>{row.site_code}</Link><span>{row.baseline_date}</span><span>{row.overdue_wd ?? '–'}</span>
        </li>)}</ul>
        <div className="flex gap-2"><button type="button" className="btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('dash.baseline_variance.previous')}</button>
          <span>{page}</span><button type="button" className="btn" disabled={page * 50 >= (data?.drilldown.total ?? 0)} onClick={() => setPage(page + 1)}>{t('dash.baseline_variance.next')}</button></div>
        <button type="button" className="btn" onClick={() => setDetail(undefined)}>{t('common.close')}</button>
      </section>}
    </Card>
  );
}
