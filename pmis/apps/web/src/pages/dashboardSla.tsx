import { useTranslation } from "react-i18next";
import { useDashboardSla, type SlaStatRow } from "@/api/dashboardSla";
import { QueryFallback } from "@/components/States";
import { Card } from "./dashboardBits";

const TONE = { green: "text-okText", amber: "text-warnText", red: "text-lateInk" } as const;

function Block({ id, title, rows, ar }: { id: string; title: string; rows: SlaStatRow[]; ar: boolean }) {
  const { t } = useTranslation();
  if (rows.length === 0) return null;
  return (
    <div className="mb-3" data-testid={`dash-slastats-${id}`}>
      <h4 className="mb-1 text-xs font-semibold text-mute">{title}</h4>
      <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={title}>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-mute">
              <th className="text-start">{t("dash.slastats.name")}</th>
              <th className="text-end">{t("dash.slastats.count")}</th>
              <th className="text-end">{t("dash.slastats.avg")}</th>
              <th className="text-end">{t("dash.slastats.median")}</th>
              <th className="text-end">P85</th>
              <th className="text-end">P90</th>
              <th className="text-end">{t("dash.slastats.max")}</th>
              <th className="text-end">{t("dash.slastats.within_pct")}</th>
              <th className="text-end">{t("dash.slastats.over")}</th>
              <th className="text-end">{t("dash.slastats.open_over")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} data-testid={`dash-slastats-row-${id}-${r.key}`}>
                <td>{ar && r.name_ar ? r.name_ar : r.name_en}</td>
                <td className="tnum text-end">{r.count}</td>
                <td className="tnum text-end">{r.avg ?? ""}</td>
                <td className="tnum text-end">{r.median ?? ""}</td>
                <td className="tnum text-end">{r.p85 ?? ""}</td>
                <td className="tnum text-end">{r.p90 ?? ""}</td>
                <td className="tnum text-end">{r.max ?? ""}</td>
                <td className={`tnum text-end font-semibold ${r.colour ? TONE[r.colour] : ""}`} title={r.colour ? t(`dash.slastats.colour_${r.colour}`) : undefined} data-colour={r.colour ?? ""}>
                  {r.within_pct === null ? "" : `${r.within_pct}%`}
                </td>
                <td className="tnum text-end">{r.over}</td>
                <td className="tnum text-end">{r.open_over}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** SLA statistics (DB-10, G-D11): per step, contractor and region, working days of the completed SLA clocks; green, amber and red by the share within the maximum. Read only, off by default. */
export function SlaCard() {
  const { t, i18n } = useTranslation();
  const q = useDashboardSla();
  const v = q.data;
  const ar = i18n.language.startsWith("ar");
  return (
    <Card title={t("dash.slastats.title")} testid="dash-slastats" className="print:break-inside-avoid">
      {!v ? (
        <QueryFallback queries={[q]} testid="dash-slastats-loading" />
      ) : v.steps.length + v.contractors.length + v.regions.length === 0 ? (
        <p className="text-sm text-mute" data-testid="dash-slastats-empty">{t("dash.slastats.empty")}</p>
      ) : (
        <>
          <p className="mb-2 text-xs text-mute">{t("dash.slastats.legend", { green: v.rules.green_from_pct, amber: v.rules.amber_from_pct })}</p>
          <Block id="steps" title={t("dash.slastats.by_step")} rows={v.steps} ar={ar} />
          <Block id="contractors" title={t("dash.slastats.by_contractor")} rows={v.contractors} ar={ar} />
          <Block id="regions" title={t("dash.slastats.by_region")} rows={v.regions} ar={ar} />
        </>
      )}
    </Card>
  );
}
