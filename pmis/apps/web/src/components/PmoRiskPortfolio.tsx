import { useTranslation } from "react-i18next";
import { BAND_TONE } from "@/lib/riskBands";
import {
  BAND_ORDER,
  sortSitesByExposure,
  type PmoAggregation,
  type PmoTrendItem,
} from "@/lib/pmoRisk";

// PMO-05 (0.15.9905): the portfolio view of the cross-project risk layer.
// Presentational only: the page fetches the roll-up and the trend and hands
// them here. The top risks link back to their Risks register record
// (record_id); the menu entry that opens this page belongs to PMO-01.

interface Props {
  aggregation: PmoAggregation;
  trend: PmoTrendItem[];
  onOpenRisk: (recordId: string) => void;
}

export function PmoRiskPortfolio({ aggregation, trend, onOpenRisk }: Props) {
  const { t } = useTranslation();
  const { portfolio, sites, top_risks: topRisks } = aggregation;
  const bands = portfolio.by_band;
  const sortedSites = sortSitesByExposure(sites);
  const typeKey = aggregation.pmo_type ?? "controlling";

  return (
    <div data-testid="pmo-risk-portfolio">
      <section aria-label={t("pmoRisk.portfolio")}>
        <p>
          {t("pmoRisk.total_exposure")}: {portfolio.total_exposure}
        </p>
        <p>
          {t("pmoRisk.open_risks")}: {portfolio.open_total} / {portfolio.risk_total}
        </p>
        <p>
          {t("pmoRisk.unassigned")}: {portfolio.unassigned_total}
        </p>
        <p>
          {t("pmoRisk.pmo_type")}: {t(`pmoRisk.type_${typeKey}`, { defaultValue: typeKey })}
        </p>
        <div>
          {BAND_ORDER.map((band) => (
            <span key={band} data-testid={`pmo-risk-band-${band}`} className={BAND_TONE[band]}>
              {t(`pmoRisk.band_${band}`)}: {bands[band] ?? 0}
            </span>
          ))}
          <span data-testid="pmo-risk-band-unrated">
            {t("pmoRisk.band_unrated")}: {bands.unrated ?? 0}
          </span>
        </div>
      </section>

      <section aria-label={t("pmoRisk.per_site")}>
        <table>
          <thead>
            <tr>
              <th>{t("pmoRisk.site")}</th>
              <th>{t("pmoRisk.open_risks")}</th>
              <th>{t("pmoRisk.total_exposure")}</th>
            </tr>
          </thead>
          <tbody>
            {sortedSites.map((site) => (
              <tr key={site.site_id} data-testid={`pmo-risk-site-${site.site_code}`}>
                <td>{site.site_code}</td>
                <td>{site.open_total}</td>
                <td>{site.total_exposure}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section aria-label={t("pmoRisk.top_risks")}>
        <ul>
          {topRisks.map((risk) => (
            <li key={risk.entity_id} data-testid={`pmo-risk-top-${risk.risk_id}`}>
              <span>{risk.risk_id}</span>
              <span>{risk.statement ?? ""}</span>
              <span>{risk.score ?? t("pmoRisk.unrated")}</span>
              {risk.record_id ? (
                <button type="button" onClick={() => onOpenRisk(risk.record_id as string)}>
                  {t("pmoRisk.open_record")}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      {aggregation.responses ? (
        <section aria-label={t("pmoRisk.responses")}>
          <p data-testid="pmo-risk-responses-open">
            {t("pmoRisk.responses")}: {aggregation.responses.open_total}
          </p>
          <p data-testid="pmo-risk-responses-overdue">
            {t("pmoRisk.overdue")}: {aggregation.responses.overdue_total}
          </p>
        </section>
      ) : null}

      <section aria-label={t("pmoRisk.exposure_trend")}>
        <ul>
          {trend.map((item) => (
            <li key={item.week_start} data-testid={`pmo-risk-week-${item.week_start}`}>
              {item.week_start}:{" "}
              {item.exposure === null ? t("pmoRisk.no_snapshot") : item.exposure}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
