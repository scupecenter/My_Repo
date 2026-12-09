import { useTranslation } from "react-i18next";
import type { DashboardExtras } from "@/api/dashboard";
import { Card } from "./dashboardBits";

/**
 * MW links outside the RSL tolerance (contract 0.15.9526): how many links deviate by more than the tolerance (Settings, Dashboard) and how the deviations
 * spread over the bins. Read from the rsl_deviation section of GET /dashboard/extras. The card is off until an admin adds it to a dashboard tab.
 */
export function RslToleranceCard({ ex }: { ex: DashboardExtras | undefined }) {
  const { t } = useTranslation();
  const r = ex?.rsl_deviation;
  if (!ex) return null;
  const max = Math.max(1, ...(r?.bins ?? []).map((b) => b.count));
  return (
    <Card title={t("dash.rsl.title")} testid="dash-rsl" className="print:break-inside-avoid">
      <p className="mb-2 text-sm text-mute" title={t("dash.rsl.hint")}>{t("dash.rsl.hint")}</p>
      {!r || !r.available || !r.bins ? (
        <p className="text-mute" data-testid="dash-rsl-unavailable">{t("dash.rsl.unavailable")}</p>
      ) : (r.links_total ?? 0) === 0 ? (
        <p className="text-mute" data-testid="dash-rsl-none">{t("dash.rsl.none")}</p>
      ) : (
        <>
          <p className="mb-3 text-2xl font-bold tnum" data-testid="dash-rsl-summary" title={t("dash.rsl.hint")}>
            {t("dash.rsl.summary", { n: r.outside_tolerance, total: r.links_total, tol: r.tolerance_db })}
          </p>
          <ul className="space-y-1" data-testid="dash-rsl-bins">
            {r.bins.map((b) => (
              <li key={b.code} className="flex items-center gap-2 text-sm" data-testid={`dash-rsl-bin-${b.code}`} title={`${t(`dash.rsl.bin_${b.code}`)} dB: ${b.count}`}>
                <span className="w-24 shrink-0 text-mute tnum">{t(`dash.rsl.bin_${b.code}`)}</span>
                <span className="h-3 rounded bg-accent" style={{ width: `${Math.round((b.count / max) * 100)}%`, minWidth: b.count ? 2 : 0 }} aria-hidden="true" />
                <span className="tnum">{b.count}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
