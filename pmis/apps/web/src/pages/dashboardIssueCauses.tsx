import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useIssueStageCauses } from "@/api/settings";
import { Card } from "./dashboardBits";

/**
 * Dashboard card "Issues by cause" (dashboard decision 6, item 2). Every site in delivery that has an open task, counted once by the cause of its current stage
 * (the stopped task when something is late or blocked, else its current task) under the SAME category list as the manual Issues register, with the open manual
 * issues of each category beside it. Click a category to open those sites. Read only; shown, hidden and ordered in Settings > Dashboard.
 */
export function OpsIssueCausesCard({ regionId = "" }: { regionId?: string }) {
  const { t, i18n } = useTranslation();
  const q = useIssueStageCauses(true, regionId);
  const ar = i18n.language === "ar";
  const title = t("dash.causes.title");
  if (q.isLoading) return <Card title={title} testid="dash-causes"><p className="text-mute">{t("common.loading")}</p></Card>;
  if (q.isError || !q.data) return <Card title={title} testid="dash-causes"><p className="text-mute" data-testid="dash-causes-unavailable">{t("dash.causes.unavailable")}</p></Card>;
  const d = q.data;
  return (
    <Card title={title} testid="dash-causes">
      <p className="mb-2 text-sm text-mute">{t("dash.causes.hint")}</p>
      <div className="mb-3 flex flex-wrap gap-2 text-sm">
        <span className="chip border border-line" data-testid="dash-causes-total">{t("dash.causes.sites")} <b className="ms-1 tnum">{d.counts.total}</b></span>
        <span className="chip bg-lateBg text-lateInk" data-testid="dash-causes-blocked">{t("dash.causes.blocked")} <b className="ms-1 tnum">{d.counts.blocked}</b></span>
        <span className="chip bg-waitBg text-waitInk" data-testid="dash-causes-late">{t("dash.causes.late")} <b className="ms-1 tnum">{d.counts.late}</b></span>
        <span className="chip border border-line" data-testid="dash-causes-on-track">{t("dash.causes.on_track")} <b className="ms-1 tnum">{d.counts.on_track}</b></span>
      </div>
      {d.by_category.length === 0 ? (
        <p className="text-mute" data-testid="dash-causes-none">{t("dash.causes.none")}</p>
      ) : (
        <table className="w-full text-sm" data-testid="dash-causes-table">
          <thead>
            <tr className="text-start text-mute">
              <th className="text-start font-normal">{t("dash.causes.category")}</th>
              <th className="font-normal">{t("dash.causes.sites")}</th>
              <th className="font-normal">{t("dash.causes.blocked")}</th>
              <th className="font-normal">{t("dash.causes.late")}</th>
              <th className="font-normal">{t("dash.causes.manual")}</th>
            </tr>
          </thead>
          <tbody>
            {d.by_category.map((c) => (
              <tr key={c.code} className="border-t border-line" data-testid={`dash-causes-row-${c.code}`}>
                <td className="py-1">
                  {c.site_codes.length > 0 ? (
                    <Link className="text-accent underline" to={`/sites?site_codes=${encodeURIComponent(c.site_codes.join(","))}`} data-testid={`dash-causes-link-${c.code}`}>{(ar && c.label_ar) || c.label_en}</Link>
                  ) : (
                    (ar && c.label_ar) || c.label_en
                  )}
                </td>
                <td className="tnum text-center" data-testid={`dash-causes-n-${c.code}`}>{c.computed}</td>
                <td className="tnum text-center">{c.blocked}</td>
                <td className="tnum text-center">{c.late}</td>
                <td className="tnum text-center" data-testid={`dash-causes-manual-${c.code}`}>
                  {c.manual > 0 ? <Link className="text-accent underline" to="/registers/issues">{c.manual}</Link> : 0}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {d.by_reason.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2 text-xs" data-testid="dash-causes-reasons">
          {d.by_reason.map((r) => (
            <span key={r.code ?? "none"} className="chip border border-line">{r.code ? (ar && r.label_ar) || r.label_en : t("dash.causes.no_reason")} <b className="ms-1 tnum">{r.count}</b></span>
          ))}
        </div>
      )}
      <p className="mt-2 text-xs text-mute">{t("dash.causes.source")}</p>
    </Card>
  );
}
