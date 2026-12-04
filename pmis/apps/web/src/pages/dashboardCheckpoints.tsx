import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { DashCtx } from "./dashboardCtx";
import { Card } from "./dashboardBits";

/**
 * Detailed checkpoints (SC-13): one row per pipeline milestone with Applicable, Done, In work, Waiting for its gate, Blocked and % done.
 * It reads the pipeline the dashboard already loaded, so it needs no endpoint; Applicable = Done + In work + Waiting + Blocked (DB-01). Off by default.
 */
export function card_checkpoints(c: DashCtx): ReactNode {
  const { t, ar, d, sites, basisNote } = c;
  const rows = d.pipeline.nodes.filter((n) => n.sites_total > 0);
  return (
    <Card title={t("dash.checkpoints.title")} basisNote={basisNote("headline")} testid="dash-checkpoints" className="print:break-inside-avoid">
      {rows.length === 0 ? (
        <p className="text-sm text-mute" data-testid="dash-checkpoints-empty">{t("dash.checkpoints.empty")}</p>
      ) : (
        <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={t("dash.checkpoints.title")}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-mute">
                <th className="text-start">{t("dash.checkpoints.step")}</th>
                <th className="text-end" title={t("dash.checkpoints.hint_applicable")}>{t("dash.checkpoints.applicable")}</th>
                <th className="text-end" title={t("dash.checkpoints.hint_done")}>{t("dash.checkpoints.done")}</th>
                <th className="text-end" title={t("dash.checkpoints.hint_in_work")}>{t("dash.checkpoints.in_work")}</th>
                <th className="text-end" title={t("dash.checkpoints.hint_waiting")}>{t("dash.checkpoints.waiting")}</th>
                <th className="text-end" title={t("dash.checkpoints.hint_blocked")}>{t("dash.checkpoints.blocked")}</th>
                <th className="text-end" title={t("dash.checkpoints.hint_pct")}>{t("dash.checkpoints.pct")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((n) => (
                <tr key={n.code} data-testid={`dash-checkpoints-row-${n.code}`}>
                  <td><Link className="underline-offset-2 hover:underline" to={sites({ milestone_reached: n.code })}>{(ar && n.name_ar) || n.name_en}</Link></td>
                  <td className="tnum text-end">{n.sites_total}</td>
                  <td className="tnum text-end">{n.completed}</td>
                  <td className="tnum text-end">{n.in_progress}</td>
                  <td className="tnum text-end">{n.not_started}</td>
                  <td className="tnum text-end">{n.blocked_available === false ? t("dash.checkpoints.unknown") : (n.blocked ?? 0)}</td>
                  <td className="tnum text-end"><b>{Math.round((n.completed / n.sites_total) * 100)}%</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
