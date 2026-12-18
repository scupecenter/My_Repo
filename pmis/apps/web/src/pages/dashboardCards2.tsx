/* N-025/N-055: split out of Dashboard.tsx as a pure move; behaviour unchanged. */
import { type ReactNode } from "react";
import { Sparkline } from "./dashboardSpark";
import { PARETO_MARKER } from "./dashboardPareto";
import { na } from "@/lib/dashFormat";
import { fmtDate } from "@/lib/time";
import { Link } from "react-router-dom";
import { EChart } from "@/components/EChart";
import { streamName } from "@/lib/streams";
import { Bar, Card, MiniShare, MoreLine, num, pct } from "./dashboardBits";
import { PsDetailTable } from "./dashboardPsTable";
import { GoalsPanel } from "@/components/GoalsPanel";
import { STATUSES, CountersPanel } from "./dashboardShared";
import type { DashCtx } from "./dashboardCtx";
import { RAG_TONE } from "@/lib/rag";
import { LoadingSkeleton } from "@/components/States";

export function card_ps_detail(c: DashCtx): ReactNode {
  const { ps } = c;
  return (
(
                <>
                  {/* 0.15.366: the compact A1..A8 table, the items of each heading hidden until opened */}
                  <PsDetailTable activities={ps?.activities} />
                </>
              )
  );
}

export function card_streams(c: DashCtx): ReactNode {
  const { t, basisNote, streamBars, d, i18n, sites, ar , cmpChip, prevStream} = c;
  return (
(
                <>
                  {/* streams */}
                  <Card
                    title={t("dash.streams.title")} basisNote={basisNote("headline")}
                    testid="dash-streams"
                    aside={
                      <span className="text-sm text-mute">
                        {t("dash.streams.hint")}
                      </span>
                    }
                  >
                    <EChart
                      build={streamBars}
                      height={44 + d.streams.items.length * 40}
                      label={t("dash.streams.chart", {
                        list: d.streams.items
                          .map(
                            (s) =>
                              `${streamName(t, i18n.language, s)}: ${s.counts.done ?? 0}/${s.counts.in_progress ?? 0}/${(s.counts.not_due ?? 0) + (s.counts.not_started ?? 0)}`,
                          )
                          .join("; "),
                      })}
                      testid="dash-streams-chart"
                    />
                    <div className="overflow-x-auto">
                      <table
                        className="mt-2 w-full text-sm"
                        data-testid="dash-streams-table"
                      >
                        <thead>
                          <tr className="text-start text-mute">
                            <th className="py-1 text-start">
                              {t("dash.streams.stream")}
                            </th>
                            {[
                              "done",
                              "in_progress",
                              "not_due",
                              "not_started",
                              "na",
                              "on_hold",
                            ].map((k) => (
                              <th key={k} className="px-2 text-end">
                                {t(`dash.streams.${k}`)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {d.streams.items.map((s) => (
                            <tr
                              key={s.code}
                              className="border-t border-line"
                              data-testid={`dash-stream-${s.code}`}
                            >
                              <td className="py-1">
                                <Link
                                  className="font-semibold hover:underline"
                                  to={sites({ stream: s.code })}
                                >
                                  {streamName(t, i18n.language, s)}
                                </Link>
                              </td>
                              {(
                                [
                                  "done",
                                  "in_progress",
                                  "not_due",
                                  "not_started",
                                  "na",
                                  "on_hold",
                                ] as const
                              ).map((k) => (
                                <td
                                  key={k}
                                  className="px-2 text-end tnum"
                                  data-testid={`dash-stream-${s.code}-${k}`}
                                >
                                  {s.counts[k] ?? 0}
                                  {cmpChip(`dash-stream-${s.code}-${k}-change`, s.counts[k] ?? 0, prevStream(s.code) ? (prevStream(s.code)?.counts[k] ?? 0) : null, "", k === "done" ? true : k === "not_started" || k === "on_hold" ? false : undefined)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {d.streams.items.some((s) => s.by_region.length > 1) && (
                      <details
                        className="mt-2"
                        data-testid="dash-streams-regions"
                      >
                        <summary className="cursor-pointer text-sm font-semibold">
                          {t("dash.streams.by_region")}
                        </summary>
                        <div className="overflow-x-auto">
                          <table className="mt-1 w-full text-sm">
                            <thead>
                              <tr className="text-mute">
                                <th className="py-1 text-start">
                                  {t("dash.streams.stream")}
                                </th>
                                {d.filters.regions.map((r) => (
                                  <th key={r.id} className="px-2 text-end">
                                    {ar && r.name_ar ? r.name_ar : r.name_en}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {d.streams.items.map((s) => (
                                <tr
                                  key={s.code}
                                  className="border-t border-line"
                                >
                                  <td className="py-1">
                                    {streamName(t, i18n.language, s)}
                                  </td>
                                  {d.filters.regions.map((r) => {
                                    const c = s.by_region.find(
                                      (x) => x.region_id === r.id,
                                    );
                                    return (
                                      <td
                                        key={r.id}
                                        className="px-2 text-end tnum"
                                      >
                                        {c
                                          ? `${c.done ?? 0}/${c.in_progress ?? 0}/${(c.not_due ?? 0) + (c.not_started ?? 0)}`
                                          : na()}
                                      </td>
                                    );
                                  })}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        <p className="text-xs text-mute">
                          {t("dash.streams.triple")}
                        </p>
                      </details>
                    )}
                  </Card>
                </>
              )
  );
}

export function card_sla(c: DashCtx): ReactNode {
  const { t, basisNote, sites, d, slaBars , cmpChip, pd} = c;
  return (
(
                <>
                  {/* SLA */}
                  <div className="grid gap-3 lg:grid-cols-2">
                    <Card
                      title={t("dash.sla.title")} basisNote={basisNote("dated")}
                      testid="dash-sla"
                      aside={
                        <Link
                          className="text-sm text-link hover:underline"
                          to={sites({ bucket: "late" })}
                          data-testid="dash-sla-late-link"
                        >
                          {t("dash.sla.open_late", {
                            n: d.sla.totals.open_late,
                          })}
                        </Link>
                      }
                    >
                      <div
                        className="mb-2 flex flex-wrap gap-2 text-sm"
                        data-testid="dash-sla-totals"
                      >
                        <span className="chip bg-doneBg text-doneInk">
                          {t("dash.sla.on_time")}{" "}
                          <b className="ms-1 tnum">
                            {d.sla.totals.open_on_time}
                          </b>
                          {cmpChip("dash-sla-on-time-change", d.sla.totals.open_on_time, pd?.sla.totals.open_on_time, "", true)}
                        </span>
                        <span className="chip bg-waitBg text-waitInk">
                          {t("dash.sla.at_risk")}{" "}
                          <b className="ms-1 tnum">
                            {d.sla.totals.open_at_risk}
                          </b>
                          {cmpChip("dash-sla-at-risk-change", d.sla.totals.open_at_risk, pd?.sla.totals.open_at_risk, "", false)}
                        </span>
                        <span className="chip bg-lateBg text-lateInk">
                          {t("dash.sla.late")}{" "}
                          <b className="ms-1 tnum">{d.sla.totals.open_late}</b>
                          {cmpChip("dash-sla-late-change", d.sla.totals.open_late, pd?.sla.totals.open_late, "", false)}
                        </span>
                        <span className="chip border border-line">
                          {t("dash.sla.completed")}{" "}
                          <b className="ms-1 tnum">
                            {d.sla.totals.completed_on_time}
                          </b>
                          /
                          <b className="tnum">
                            {d.sla.totals.completed_on_time +
                              d.sla.totals.completed_late}
                          </b>
                        </span>
                      </div>
                      {d.sla.by_stage.length === 0 ? (
                        <p className="text-mute">{t("dash.sla.none")}</p>
                      ) : (
                        <EChart
                          build={slaBars}
                          height={230}
                          label={t("dash.sla.chart", {
                            list: d.sla.by_stage
                              .map(
                                (s) =>
                                  `${s.stage_code} ${s.open_on_time}/${s.open_at_risk}/${s.open_late}`,
                              )
                              .join("; "),
                          })}
                          testid="dash-sla-chart"
                        />
                      )}
                    </Card>
                    <Card title={t("dash.sla.top_late")} testid="dash-top-late">
                      {d.sla.top_late.length === 0 ? (
                        <p className="text-mute">{t("dash.sla.no_late")}</p>
                      ) : (
                        <ol className="space-y-1 text-sm">
                          {d.sla.top_late.map((x) => (
                            <li
                              key={x.task_id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line p-2"
                              data-testid={`dash-late-${x.task_id}`}
                            >
                              <span>
                                <Link
                                  className="mono font-bold hover:underline"
                                  to={`/sites/${x.site_id}`}
                                >
                                  {x.site_code}
                                </Link>{" "}
                                {x.task_code} · {x.task_name}
                              </span>
                              <span className="chip bg-lateBg text-lateInk">
                                {t("dash.sla.days_late", { n: x.days_late_wd })}
                              </span>
                            </li>
                          ))}
                        </ol>
                      )}
                    </Card>
                  </div>
                </>
              )
  );
}

export function card_gates_issues_delay(c: DashCtx): ReactNode {
  const { t, d, refDate, ar, basisNote, issuesBy, setIssuesBy, ownerBars, catBars, reasonBars, delayBars, delayLabel , catPareto, cmpChip, issuesTrend, pd, reasonPareto, trendBars} = c;
  return (
(
                <>
                  {/* gates, issues, delay */}
                  <div className="grid gap-3 lg:grid-cols-3">
                    <Card
                      title={t("dash.gates.title")}
                      testid="dash-gates"
                      aside={
                        <span
                          className="chip border border-line tnum"
                          data-testid="dash-gates-total"
                        >
                          {d.gates.blocked_total ?? na()}
                          {cmpChip("dash-gates-total-change", d.gates.blocked_total, pd?.gates.blocked_total, "", false)}
                        </span>
                      }
                    >
                      {d.gates.status === "historically_unavailable" ? (
                        <p
                          className="text-mute"
                          data-testid="dash-gates-unavailable"
                          data-status="historically_unavailable"
                        >
                          {t("dash.gates.historically_unavailable", {
                            date: refDate,
                          })}
                        </p>
                      ) : d.gates.status === "snapshot" ? (
                        <p
                          className="text-mute"
                          data-testid="dash-gates-unavailable"
                          data-status="snapshot"
                        >
                          {t("dash.gates.snapshot", {
                            date: refDate,
                            n: d.gates.blocked_total ?? 0,
                          })}
                        </p>
                      ) : !d.gates.available ? (
                        <p
                          className="text-mute"
                          data-testid="dash-gates-unavailable"
                        >
                          {t("dash.gates.unavailable")}
                        </p>
                      ) : d.gates.items.length === 0 ? (
                        <p className="text-mute">{t("dash.gates.none")}</p>
                      ) : (
                        <ul className="space-y-2 text-sm">
                          {d.gates.items.slice(0, 8).map((g) => (
                            <li
                              key={`${g.site_id}-${g.gate_code}`}
                              className="rounded-md border border-line p-2"
                              data-testid={`dash-gate-${g.site_code}-${g.gate_code}`}
                            >
                              <div>
                                <Link
                                  className="mono font-bold hover:underline"
                                  to={`/sites/${g.site_id}`}
                                >
                                  {g.site_code}
                                </Link>{" "}
                                · {g.gate_code}{" "}
                                {ar && g.name_ar ? g.name_ar : g.name_en}
                              </div>
                              <ul className="mt-1 list-disc ps-5 text-mute">
                                {g.reasons.length ? (
                                  g.reasons.map((r, i) => (
                                    <li key={i}>{r.message}</li>
                                  ))
                                ) : (
                                  <li>{t("dash.gates.no_reason")}</li>
                                )}
                              </ul>
                            </li>
                          ))}
                        </ul>
                      )}
                    </Card>
                    <Card
                      title={t("dash.issues.title")} basisNote={basisNote("dated")}
                      testid="dash-issues"
                      aside={
                        d.issues ? (
                          <Link
                            className="text-sm text-link hover:underline"
                            to="/registers/issues"
                            data-testid="dash-issues-link"
                          >
                            {t("dash.issues.open_register")}
                          </Link>
                        ) : undefined
                      }
                    >
                      {!d.issues ? (
                        <p
                          className="text-mute"
                          data-testid="dash-issues-hidden"
                        >
                          {t("dash.issues.hidden")}
                        </p>
                      ) : (
                        <>
                          <div className="mb-2 flex flex-wrap gap-2 text-sm">
                            <span
                              className="chip border border-line"
                              data-testid="dash-issues-open"
                            >
                              {t("dash.issues.open")}{" "}
                              <b className="ms-1 tnum">{num(d.issues.open_total)}</b>
                              {cmpChip("dash-issues-open-change", d.issues.open_total, pd?.issues?.open_total, "", false)}
                            </span>
                            <span
                              className="chip border border-line"
                              data-testid="dash-issues-sites"
                            >
                              {t("dash.issues.sites")}{" "}
                              <b className="ms-1 tnum">
                                {num(d.issues.sites_with_open_issue)}
                              </b>
                              {cmpChip("dash-issues-sites-change", d.issues.sites_with_open_issue, pd?.issues?.sites_with_open_issue, "", false)}
                            </span>
                            {d.issues.oldest_age_wd != null && (
                              <span className="chip border border-line">
                                {t("dash.issues.oldest", {
                                  n: d.issues.oldest_age_wd,
                                })}
                              </span>
                            )}
                          </div>
                          <div
                            className="mb-2 flex flex-wrap gap-1"
                            role="group"
                            aria-label={t("dash.issues.switch")}
                            data-testid="dash-issues-switch"
                          >
                            {(["owner", "category", "reason", "trend"] as const).map((k) => (
                              <button
                                key={k}
                                type="button"
                                className={`btn ${issuesBy === k ? "btn-primary" : ""}`}
                                aria-pressed={issuesBy === k}
                                data-testid={`dash-issues-by-${k}`}
                                onClick={() => setIssuesBy(k)}
                              >
                                {t(`dash.issues.by_${k}`)}
                              </button>
                            ))}
                          </div>
                          {d.issues.by_owner.length > 0 && (
                            <div className={issuesBy === "owner" ? "" : "hidden"}>
                            <EChart
                              build={ownerBars}
                              height={Math.max(
                                90,
                                Math.min(8, d.issues.by_owner.length) * 28 + 16,
                              )}
                              label={t("dash.issues.chart", {
                                list: d.issues.by_owner
                                  .map(
                                    (o) =>
                                      `${o.owner_name ?? t("dash.issues.no_owner")} ${o.count}`,
                                  )
                                  .join("; "),
                              })}
                              testid="dash-issues-chart"
                            />
                            <MoreLine total={d.issues.by_owner.length} testid="dash-issues-more-owner" />
                            </div>
                          )}
                          {d.issues.by_category.length > 0 && (
                            <div className={issuesBy === "category" ? "" : "hidden"}>
                              <h3 className="mb-1 text-sm font-semibold">
                                {t("dash.issues.by_category")}
                              </h3>
                              <p className="mb-1 text-xs text-mute">
                                {t("dash.issues.issues_sites")}
                              </p>
                              <EChart
                                build={catBars}
                                height={Math.max(
                                  90,
                                  Math.min(8, d.issues.by_category.length) *
                                    28 +
                                    16,
                                )}
                                label={t("dash.issues.cat_chart", {
                                  list: d.issues.by_category
                                    .map((r) =>
                                      t("dash.issues.breakdown_row", {
                                        label:
                                          (ar && r.label_ar
                                            ? r.label_ar
                                            : r.label_en) ??
                                          t("dash.issues.no_category"),
                                        n: r.count,
                                        s: r.sites,
                                      }),
                                    )
                                    .join("; "),
                                })}
                                testid="dash-issues-cat-chart"
                              />
                              <p className="mt-1 text-xs text-mute" title={t("dash.issues.pareto_hint", { n: PARETO_MARKER })} data-testid="dash-issues-pareto-category">
                                {t("dash.issues.pareto_vital", { k: catPareto.vital, total: d.issues.by_category.length, n: PARETO_MARKER })}
                              </p>
                              <MoreLine total={d.issues.by_category.length} testid="dash-issues-more-category" />
                            </div>
                          )}
                          {d.issues.by_reason.length > 0 && (
                            <div className={issuesBy === "reason" ? "" : "hidden"}>
                              <h3 className="mb-1 text-sm font-semibold">
                                {t("dash.issues.by_reason")}
                              </h3>
                              <p className="mb-1 text-xs text-mute">
                                {t("dash.issues.issues_sites")}
                              </p>
                              <EChart
                                build={reasonBars}
                                height={Math.max(
                                  90,
                                  Math.min(8, d.issues.by_reason.length) * 28 +
                                    16,
                                )}
                                label={t("dash.issues.reason_chart", {
                                  list: d.issues.by_reason
                                    .map((r) =>
                                      t("dash.issues.breakdown_row", {
                                        label:
                                          (ar && r.label_ar
                                            ? r.label_ar
                                            : r.label_en) ??
                                          t("dash.issues.no_reason"),
                                        n: r.count,
                                        s: r.sites,
                                      }),
                                    )
                                    .join("; "),
                                })}
                                testid="dash-issues-reason-chart"
                              />
                              <p className="mt-1 text-xs text-mute" title={t("dash.issues.pareto_hint", { n: PARETO_MARKER })} data-testid="dash-issues-pareto-reason">
                                {t("dash.issues.pareto_vital", { k: reasonPareto.vital, total: d.issues.by_reason.length, n: PARETO_MARKER })}
                              </p>
                              <MoreLine total={d.issues.by_reason.length} testid="dash-issues-more-reason" />
                            </div>
                          )}
                          {issuesBy === "trend" && (
                            <div data-testid="dash-issues-trend">
                              <h3 className="mb-1 text-sm font-semibold">{t("dash.issues.by_trend")}</h3>
                              <p className="mb-1 text-xs text-mute">{t("dash.issues.trend_hint")}</p>
                              {!issuesTrend.data ? (
                                <LoadingSkeleton rows={3} />
                              ) : issuesTrend.data.items.length === 0 ? (
                                <p className="text-mute" data-testid="dash-issues-trend-empty">{t("dash.issues.trend_empty")}</p>
                              ) : (
                                <EChart
                                  build={trendBars}
                                  height={220}
                                  label={t("dash.issues.trend_chart", {
                                    list: issuesTrend.data.items.map((w) => `${w.week_start}: ${w.opened} / ${w.closed}`).join("; "),
                                  })}
                                  testid="dash-issues-trend-chart"
                                />
                              )}
                            </div>
                          )}
                          <ul
                            className="mt-2 flex flex-wrap gap-2 text-xs"
                            data-testid="dash-issues-ages"
                          >
                            {d.issues.age_buckets.map((b) => (
                              <li
                                key={b.key}
                                className="chip border border-line"
                              >
                                {t(`dash.issues.age.${b.key}`)}{" "}
                                <b className="ms-1 tnum">{num(b.count)}</b>
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                    </Card>
                    <Card
                      title={t("dash.delay.title")} basisNote={basisNote("dated")}
                      testid="dash-delay"
                      aside={
                        <span
                          className="chip bg-waitBg text-waitInk"
                          data-testid="dash-delay-draft"
                        >
                          {t("dash.delay.draft")}
                        </span>
                      }
                    >
                      {d.delay.items.length === 0 ? (
                        <p className="text-mute">{t("dash.delay.none")}</p>
                      ) : (
                        <>
                          <EChart
                            build={delayBars}
                            height={Math.max(
                              90,
                              Math.min(8, d.delay.items.length) * 28 + 16,
                            )}
                            label={t("dash.delay.chart", {
                              list: d.delay.items
                                .map(
                                  (i) =>
                                    `${delayLabel(i)} ${i.late_working_days}`,
                                )
                                .join("; "),
                            })}
                            testid="dash-delay-chart"
                          />
                          <MoreLine total={d.delay.items.length} testid="dash-delay-more" />
                          <div
                            className="mt-2 text-xs text-mute"
                            data-testid="dash-delay-note"
                          >
                            <span data-testid="dash-delay-total">
                              {t("dash.delay.total", {
                                n: num(d.delay.total_late_working_days),
                                a: d.delay.attributed_pct ?? 0,
                                u: d.delay.unattributed_pct,
                              })}
                            </span>{" "}
                            {cmpChip("dash-delay-total-change", d.delay.total_late_working_days, pd?.delay.total_late_working_days, "", false)}{" "}
                            {(d.delay.suspended_working_days ?? 0) > 0 && (
                              <span data-testid="dash-delay-suspended">
                                {t("dash.delay.suspended", {
                                  n: num(d.delay.suspended_working_days),
                                })}{" "}
                              </span>
                            )}
                            {(d.delay.proposed_working_days ?? 0) > 0 && (
                              <span data-testid="dash-delay-proposed">
                                {t("dash.delay.proposed", {
                                  n: num(d.delay.proposed_working_days),
                                })}{" "}
                              </span>
                            )}
                            {(d.delay.data_gap_working_days ?? 0) > 0 && (
                              <span data-testid="dash-delay-gap">
                                {t("dash.delay.gap", {
                                  n: num(d.delay.data_gap_working_days),
                                })}{" "}
                              </span>
                            )}
                            {t("dash.delay.note")}
                          </div>
                        </>
                      )}
                    </Card>
                  </div>
                </>
              )
  );
}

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
  const { t, d, regionName, i18n , cmpChip, prevRegion, sparks} = c;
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
                                {/* ENG-19 (0.15.4918): the worst site health of the region (null while every site-health context is off) */}
                                {r.site_health && r.site_health !== "null" && (
                                  <span
                                    className={`chip me-1 ${RAG_TONE[r.site_health]}`}
                                    data-testid={`dash-region-site-health-${r.region_id}`}
                                    data-colour={r.site_health}
                                    title={t("dash.regions.site_health_hint")}
                                  >
                                    {t("dash.regions.site_health")}
                                  </span>
                                )}
                                <Link
                                  className="font-semibold hover:underline"
                                  to={`/sites?region_id=${r.region_id}`}
                                >
                                  {regionName(r)}
                                </Link>
                              </td>
                              <td className="px-2 text-end tnum">
                                {num(r.sites_total)}
                                {cmpChip(`dash-region-${r.region_id}-sites-change`, r.sites_total, prevRegion(r.region_id)?.sites_total)}
                              </td>
                              {STATUSES.slice(0, 4).map((s) => (
                                <td key={s} className="px-2 text-end tnum">
                                  {num(r.by_overall_status?.[s] ?? 0)}
                                  {cmpChip(`dash-region-${r.region_id}-${s}-change`, r.by_overall_status?.[s] ?? 0, prevRegion(r.region_id) ? (prevRegion(r.region_id)?.by_overall_status?.[s] ?? 0) : null)}
                                  <MiniShare part={r.by_overall_status?.[s] ?? 0} total={r.sites_total} />
                                </td>
                              ))}
                              <td className="px-2 text-end tnum">
                                {num(r.late ?? 0)}
                                {cmpChip(`dash-region-${r.region_id}-late-change`, r.late ?? 0, prevRegion(r.region_id) ? (prevRegion(r.region_id)?.late ?? 0) : null, "", false)}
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
                                  {cmpChip(`dash-region-${r.region_id}-progress-change`, r.progress_pct, prevRegion(r.region_id)?.progress_pct, " pt", true)}
                                  <Sparkline points={sparks.data?.regions.find((x) => x.region_id === Number(r.region_id))?.points} testid={`dash-spark-region-${r.region_id}`} width={56} />
                                </div>
                              </td>
                              <td className="px-2 text-end tnum" data-testid={`dash-region-forecast-${r.region_id}`}>
                                {fmtDate(r.forecast_date, i18n.language) || na()}
                              </td>
                              <td className="px-2 text-end tnum">
                                {r.health_score == null
                                  ? na()
                                  : num(Number(r.health_score.toFixed(0)))}
                                {cmpChip(`dash-region-${r.region_id}-health-change`, r.health_score == null ? null : Number(r.health_score.toFixed(0)), prevRegion(r.region_id)?.health_score == null ? null : Number((prevRegion(r.region_id)?.health_score ?? 0).toFixed(0)), "", true)}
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

