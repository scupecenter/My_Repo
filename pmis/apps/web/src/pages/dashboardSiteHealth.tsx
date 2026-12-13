import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useSiteHealth, type SiteHealthBand } from "@/api/siteHealth";
import { QueryFallback } from "@/components/States";
import { RAG_TONE } from "@/lib/rag";
import { Card } from "./dashboardBits";

const BANDS: SiteHealthBand[] = ["red", "amber", "green"];

/**
 * Site health card (contract 0.15.9999): one colour per site, worst first. The colour is the shared site health of the thresholds
 * store (Settings > RAG thresholds, the site_* contexts): the worst colour of the enabled late-tasks, open-snags, missing-documents
 * and SLA-breach figures, the same health the sites board and the regions card show. Read only.
 */
export function SiteHealthCard() {
  const { t } = useTranslation();
  const [band, setBand] = useState<SiteHealthBand | "">("");
  const [q, setQ] = useState("");
  const list = useSiteHealth(band, q);
  return (
    <Card title={t("dash.siteHealth.title")} testid="dash-site-health" className="print:break-inside-avoid">
      <p className="mb-3 text-sm text-mute">{t("dash.siteHealth.hint")}</p>
      {!list.data ? (
        <QueryFallback queries={[list]} testid="dash-site-health-loading" />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            {BANDS.map((b) => (
              <button
                key={b}
                type="button"
                className={`chip border border-line ${band === b ? "ring-2 ring-accent" : ""}`}
                aria-pressed={band === b}
                title={t("dash.siteHealth.filter_hint", { band: t(`dash.health.band.${b}`) })}
                data-testid={`dash-site-health-count-${b}`}
                onClick={() => setBand(band === b ? "" : b)}
              >
                <span className={`chip me-1 ${RAG_TONE[b]}`}>{t(`dash.health.band.${b}`)}</span>
                <b className="tnum">{list.data.counts[b]}</b>
              </button>
            ))}
            <span className="text-xs text-mute" title={t("dash.siteHealth.unscored_hint")} data-testid="dash-site-health-unscored">
              {t("dash.siteHealth.unscored", { n: list.data.counts.unscored })}
            </span>
            <input
              className="input ms-auto w-44"
              aria-label={t("dash.siteHealth.search")}
              placeholder={t("dash.siteHealth.search")}
              data-testid="dash-site-health-search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          {list.data.items.length === 0 ? (
            <p className="text-mute" data-testid="dash-site-health-empty">{t("dash.siteHealth.empty")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="dash-site-health-table">
                <thead>
                  <tr className="text-xs text-mute">
                    <th className="py-1 pe-2 text-start font-medium">{t("dash.siteHealth.col_site")}</th>
                    <th className="px-2 text-end font-medium">{t("dash.siteHealth.col_health")}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((r, i) => {
                    const tone = r.health === "red" || r.health === "amber" || r.health === "green" ? r.health : null;
                    return (
                    <tr key={r.site_id} className="border-t border-line" data-testid={`dash-site-health-row-${i}`}>
                      <td className="py-1 pe-2">
                        <Link to={`/sites/${r.site_id}`} className="mono text-accent">
                          {r.site_code}
                        </Link>{" "}
                        <span className="text-mute">{r.site_name}</span>
                      </td>
                      <td className="px-2 text-end">
                        {tone ? (
                          <span className={`chip ${RAG_TONE[tone]}`} data-band={tone}>{t(`dash.health.band.${tone}`)}</span>
                        ) : (
                          <span className="text-mute" title={t("dash.siteHealth.unscored_hint")}>{t("dash.siteHealth.none")}</span>
                        )}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-2 text-xs text-mute" data-testid="dash-site-health-total">
            {t("dash.siteHealth.shown", { n: list.data.items.length, total: list.data.total })}
          </p>
        </>
      )}
    </Card>
  );
}
