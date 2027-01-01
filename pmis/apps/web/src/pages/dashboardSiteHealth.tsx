import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useSiteHealth, useSiteHealthDetail, type SiteHealthBand } from "@/api/siteHealth";
import { QueryFallback } from "@/components/States";
import { RAG_TONE, worstOf, type RagTone } from "@/lib/rag";
import { Card } from "./dashboardBits";

const BANDS: SiteHealthBand[] = ["red", "amber", "green"];

/**
 * Site health card (contract 0.15.9999): one colour per site, worst first. The colour is the shared site health of the thresholds
 * store (Settings > RAG thresholds, the site_* contexts): the worst colour of the enabled late-tasks, open-snags, missing-documents
 * and SLA-breach figures, the same health the sites board and the regions card show. Read only. Clicking a site opens its
 * four-factor score detail (contract 0.15.0884), the named second reading; it never recolours the list.
 */
export function SiteHealthCard({ regionId = "" }: { regionId?: string }) {
  const { t } = useTranslation();
  const [band, setBand] = useState<SiteHealthBand | "">("");
  const [q, setQ] = useState("");
  const [site, setSite] = useState<string | null>(null);
  const list = useSiteHealth(band, q, regionId);
  const detail = useSiteHealthDetail(site);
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
            {(() => { const worst = worstOf(list.data.items.map((r): RagTone => (r.health === "red" || r.health === "amber" || r.health === "green" ? r.health : "none"))); return worst !== "none" ? (
              <span className={`chip ${RAG_TONE[worst]}`} data-testid="dash-site-health-worst" data-band={worst}>{t(`dash.health.band.${worst}`)}</span>
            ) : null; })()}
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
            <ul className="text-sm" data-testid="dash-site-health-list" aria-label={t("dash.siteHealth.col_health")}>
              {list.data.items.map((r, i) => {
                const tone = r.health === "red" || r.health === "amber" || r.health === "green" ? r.health : null;
                return (
                  <li
                    key={r.site_id}
                    className={`flex cursor-pointer items-center gap-2 border-t border-line py-1 ${site === r.site_id ? "bg-soft" : ""}`}
                    data-testid={`dash-site-health-row-${i}`}
                    onClick={() => setSite(site === r.site_id ? null : r.site_id)}
                  >
                    <Link to={`/sites/${r.site_id}`} className="mono text-accent" onClick={(e) => e.stopPropagation()}>
                      {r.site_code}
                    </Link>
                    <span className="min-w-0 flex-1 truncate text-mute">{r.site_name}</span>
                    {tone ? (
                      <span className={`chip ${RAG_TONE[tone]}`} data-band={tone}>{t(`dash.health.band.${tone}`)}</span>
                    ) : (
                      <span className="text-mute" title={t("dash.siteHealth.unscored_hint")}>{t("dash.siteHealth.none")}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-2 text-xs text-mute" data-testid="dash-site-health-total">
            {t("dash.siteHealth.shown", { n: list.data.items.length, total: list.data.total })}
          </p>
          {site && detail.data && (
            <div className="mt-3 rounded-md border border-line p-3" data-testid="dash-site-health-detail">
              <p className="mb-2 text-sm font-semibold">{detail.data.site_code} {detail.data.site_name}</p>
              <ul className="space-y-1 text-sm">
                {detail.data.factors.map((f) => (
                  <li key={f.code} data-testid={`dash-site-health-factor-${f.code}`} title={t(`dash.siteHealth.factor_hint.${f.code}`)}>
                    {t(`dash.siteHealth.factor.${f.code}`)}: <b className="tnum">{f.value ?? "-"}</b>{" "}
                    <span className="text-xs text-mute">
                      {f.excluded ? t("dash.siteHealth.excluded") : t("dash.siteHealth.weight_count", { w: f.weight, n: f.count })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
