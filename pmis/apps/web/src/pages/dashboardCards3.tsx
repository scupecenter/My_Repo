/* N-025/N-055: split out of Dashboard.tsx as a pure move; behaviour unchanged. */
import { Sparkline } from "./dashboardSpark";
import { type ReactNode } from "react";
import { fmtDate } from "@/lib/time";
import { Link } from "react-router-dom";
import { Bar, Card, MiniShare, num, pct } from "./dashboardBits";
import { GoalsPanel } from "@/components/GoalsPanel";
import { STATUSES, CountersPanel, RegionHealthCard } from "./dashboardShared";
import type { DashCtx } from "./dashboardCtx";

export function card_counters(c: DashCtx): ReactNode {
  const { extras } = c;
  return (
<CountersPanel ex={extras.data} />
  );
}

export function card_goals(_c: DashCtx): ReactNode {
  return (
<GoalsPanel />
  );
}

export function card_regions(c: DashCtx): ReactNode {
  const { t, d, regionName, sparks, i18n } = c;
  return (
(
                <>
                  {/* regions */}
                  <Card title={t("dash.regions.title")} testid="dash-regions">
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[640px] text-sm">
                        <thead>
                          <tr className="text-mute">
                            <th className="py-1 text-start">
                              {t("sites.region")}
                            </th>
                            <th className="px-2 text-end">
                              {t("dash.regions.sites")}
                            </th>
                            {STATUSES.slice(0, 4).map((s) => (
                              <th key={s} className="px-2 text-end">
                                {t(`status.${s}`)}
                              </th>
                            ))}
                            <th className="px-2 text-end">
                              {t("dash.regions.late")}
                            </th>
                            <th className="px-2 text-start">
                              {t("dash.regions.progress")}
                            </th>
                            <th className="px-2 text-end">
                              {t("dash.regions.forecast")}
                            </th>
                            <th className="px-2 text-end">
                              {t("dash.regions.health")}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {d.regions.items.map((r) => (
                            <tr
                              key={r.region_id}
                              className="border-t border-line"
                              data-testid={`dash-region-${r.region_id}`}
                            >
                              <td className="py-1">
                                <Link
                                  className="font-semibold hover:underline"
                                  to={`/sites?region_id=${r.region_id}`}
                                >
                                  {regionName(r)}
                                </Link>
                              </td>
                              <td className="px-2 text-end tnum">
                                {num(r.sites_total)}
                              </td>
                              {STATUSES.slice(0, 4).map((s) => (
                                <td key={s} className="px-2 text-end tnum">
                                  {num(r.by_overall_status?.[s] ?? 0)}
                                  <MiniShare part={r.by_overall_status?.[s] ?? 0} total={r.sites_total} />
                                </td>
                              ))}
                              <td className="px-2 text-end tnum">
                                {num(r.late ?? 0)}
                                <MiniShare part={r.late ?? 0} total={r.sites_total} tone="bg-late" />
                              </td>
                              <td className="min-w-32 px-2">
                                <div className="flex items-center gap-2">
                                  <div className="flex-1">
                                    <Bar value={r.progress_pct} />
                                  </div>
                                  <span className="tnum">
                                    {pct(r.progress_pct)}
                                  </span>
                                  <Sparkline points={sparks.data?.regions.find((x) => x.region_id === Number(r.region_id))?.points} testid={`dash-spark-region-${r.region_id}`} width={56} />
                                </div>
                              </td>
                              <td className="px-2 text-end tnum" data-testid={`dash-region-forecast-${r.region_id}`}>
                                {fmtDate(r.forecast_date, i18n.language) || "–"}
                              </td>
                              <td className="px-2 text-end tnum">
                                {r.health_score == null
                                  ? "–"
                                  : Number(r.health_score.toFixed(0))}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Card>
                </>
              )
  );
}

export function card_region_health(_c: DashCtx): ReactNode {
  return (
<RegionHealthCard />
  );
}

