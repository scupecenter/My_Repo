import { useTranslation } from "react-i18next";
import { useDashboardPartners } from "@/api/dashboardPartners";
import type { DashboardQuery } from "@/api/dashboard";
import { QueryFallback } from "@/components/States";
import { Card } from "./dashboardBits";

const pct = (n: number, d: number) => (d > 0 ? Math.round((100 * n) / d) : 0);

/** Partners scorecard (SC-26): per contractor (CW) or vendor (TE). Read only, off by default. */
export function PartnersCard({ q }: { q: DashboardQuery }) {
  const { t } = useTranslation();
  const w = useDashboardPartners(q);
  const v = w.data;
  return (
    <Card title={t("dash.partners.title")} testid="dash-partners" className="print:break-inside-avoid">
      {!v ? (
        <QueryFallback queries={[w]} testid="dash-partners-loading" />
      ) : v.items.length === 0 ? (
        <p className="text-sm text-mute" data-testid="dash-partners-empty">{t("dash.partners.empty")}</p>
      ) : (
        <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={t("dash.partners.title")}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-mute">
                <th className="text-start" title={t("dash.partners.hint")}>{t("dash.partners.partner")}</th>
                <th className="text-end" title={t("dash.partners.hint_sites")}>{t("dash.partners.sites")}</th>
                <th className="text-end" title={t("dash.partners.hint_sub")}>{t("dash.partners.sub")}</th>
                <th className="text-end" title={t("dash.partners.hint_prime")}>{t("dash.partners.prime")}</th>
                <th className="text-end" title={t("dash.partners.hint_progress")}>{t("dash.partners.progress")}</th>
                <th className="text-end" title={t("dash.partners.hint_on_time")}>{t("dash.partners.on_time")}</th>
                <th className="text-end" title={t("dash.partners.hint_median")}>{t("dash.partners.median")}</th>
                <th className="text-end" title={t("dash.partners.hint_open_work")}>{t("dash.partners.open_work")}</th>
                <th className="text-end" title={t("dash.partners.hint_behind")}>{t("dash.partners.behind")}</th>
                <th className="text-end" title={t("dash.partners.hint_snags")}>{t("dash.partners.snags")}</th>
                <th className="text-end" title={t("dash.partners.hint_issues")}>{t("dash.partners.issues")}</th>
              </tr>
            </thead>
            <tbody>
              {v.items.map((i) => (
                <tr key={i.party_id} data-testid={`dash-partners-row-${i.party_id}`}>
                  <td title={t(`dash.partners.stream_${i.stream}`)}>{i.name} <span className="text-xs text-mute">{i.stream}</span></td>
                  <td className="tnum text-end"><b>{i.sites}</b></td>
                  <td className="tnum text-end">{i.sub_done}/{i.sub_applicable}</td>
                  <td className="tnum text-end">{i.prime_done}/{i.prime_applicable}</td>
                  <td className="tnum text-end">{i.progress_pct != null ? `${i.progress_pct}%` : t("dash.partners.na")}</td>
                  <td className="tnum text-end">{i.on_time_pct != null ? `${i.on_time_pct}%` : t("dash.partners.na")}</td>
                  <td className="tnum text-end" data-testid={`dash-partners-median-${i.party_id}`}>{(i.stream === "CW" ? i.median_cw_wd : i.median_mos_onair_wd) ?? t("dash.partners.na")}</td>
                  <td className="tnum text-end">{i.open_work}</td>
                  <td className="tnum text-end">{i.behind_baseline}</td>
                  <td className="tnum text-end">{i.snags_pct != null ? `${i.snags_pct}%` : t("dash.partners.na")}</td>
                  <td className="tnum text-end">{i.open_issues ?? t("dash.partners.na")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** Per-partner mini bars (SC-27): % done per milestone with a tick at the share planned by now, the six partners with most sites. Read only, off by default. */
export function PartnerBarsCard({ q }: { q: DashboardQuery }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === "ar";
  const w = useDashboardPartners(q);
  const v = w.data;
  return (
    <Card title={t("dash.partnerbars.title")} testid="dash-partnerbars" className="print:break-inside-avoid">
      {!v ? (
        <QueryFallback queries={[w]} testid="dash-partnerbars-loading" />
      ) : v.items.length === 0 ? (
        <p className="text-sm text-mute" data-testid="dash-partnerbars-empty">{t("dash.partnerbars.empty")}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2" title={t("dash.partnerbars.hint")}>
          {v.items.slice(0, 6).map((i) => (
            <div key={i.party_id} data-testid={`dash-partnerbars-${i.party_id}`}>
              <div className="text-xs font-semibold mb-1">{i.name} <span className="text-mute">{i.stream}</span></div>
              {i.milestones.map((m) => {
                const done = pct(m.done, m.applicable);
                const plan = pct(m.planned, m.applicable);
                const label = (ar && m.name_ar) || m.name || m.code;
                return (
                  <div key={m.code} className="flex items-center gap-2 text-xs mb-0.5" title={t("dash.partnerbars.bar_hint", { done: m.done, applicable: m.applicable, planned: m.planned })}>
                    <span className="w-28 truncate">{label}</span>
                    <div className="relative h-2 flex-1 rounded bg-line">
                      <div className="h-2 rounded bg-brand" style={{ width: `${done}%` }} data-testid={`dash-partnerbars-fill-${i.party_id}-${m.code}`} />
                      <div className="absolute top-[-2px] h-3 w-px bg-ink" style={{ insetInlineStart: `${plan}%` }} />
                    </div>
                    <span className="tnum w-9 text-end">{done}%</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
