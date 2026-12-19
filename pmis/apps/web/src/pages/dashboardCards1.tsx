/* N-025/N-055: split out of Dashboard.tsx as a pure move; behaviour unchanged. */
import { na } from "@/lib/dashFormat";
import { PIPE_STYLES } from "./dashboardPipelineStyles";
import { OnAirBoardCard } from "@/components/OnAirBoardCard";
import { Sparkline } from "./dashboardSpark";
import { changeOf } from "@/lib/periodCompare";
import { ChangeChip } from "./dashboardPeriod";
import { type ReactNode } from "react";
import { DashboardFlowPanel } from "./dashboardFlow";
import { Link } from "react-router-dom";
import { EChart } from "@/components/EChart";
import { SiteMap } from "@/components/SiteMap";
import { Bar, Card, Kpi, pct, signed, num } from "./dashboardBits";
import { OpsProcurementCard } from "./dashboardOps";
import { OpsPhaseCard } from "./dashboardPhase";
import { PinnedViewsCard } from "./dashboardPins";
import { OpsScurveCard } from "./dashboardScurve";
import { OpsPermitsCard } from "./dashboardPermits";
import { OpsReadinessCard } from "./dashboardReadiness";
import { OpsScorecardCard } from "./dashboardScorecard";
import { OpsQualityCard } from "./dashboardQuality";
import { OpsApprovalsCard } from "./dashboardApprovals";
import { OpsChangesCard } from "./dashboardChanges";
import { OpsFinanceCard } from "./dashboardFinance";
import { OpsCompareCard } from "./dashboardCompare";
import { RAG_CLASS } from "@/lib/progressRag";
import { RAG_TONE } from "@/lib/rag";
import { STATUSES, STATUS_TONE, BAND_TONE, F13Panel, PipelineByStyle } from "./dashboardShared";
import type { DashCtx } from "./dashboardCtx";

export function card_site_map(c: DashCtx): ReactNode {
  const { q, d, pd, cmpChip } = c;
  return (
(
                <>
                  {/* OV-12 (first card, owner request 2026-11-06): the sites on the map (contract 0.14.5); the dashboard filters above narrow it too */}
                  <SiteMap
                    testid="dash-site-map"
                    height={520}
                    // DB-P10b: the change of the number of sites with this status since the earlier date (the headline of the earlier response), beside the legend count
                    legendChange={(code) => {
                      const key = ({ on_air: "on_air", hold: "on_hold", idle: "not_started", cancelled: "cancelled" } as Record<string, string>)[code];
                      if (!key || !d) return null;
                      const val = (x: typeof d | undefined): number | undefined =>
                        !x ? undefined : key === "on_air" ? x.headline.on_air?.done : key === "cancelled" ? x.headline.sites_cancelled : (x.headline.by_overall_status as Record<string, number> | undefined)?.[key];
                      return cmpChip(`dash-map-${code}-change`, val(d), val(pd), "", key === "on_air" ? true : key === "on_hold" ? false : undefined);
                    }}
                    outer={{
                      region_id: q.region_id,
                      cluster_code: q.cluster_code,
                      scenario: q.scenario,
                      stream: q.stream === "DISMANTLE" ? "" : q.stream,
                      filter: q.filter,
                    }}
                  />
                </>
              )
  );
}

export function card_f13(c: DashCtx): ReactNode {
  const { extras, sites } = c;
  return (
(
                <>
                  {/* F13 (contract 0.15.16): risk matrix, data quality, swap and relocation, decisions; A4 landscape when printed */}
                  <F13Panel ex={extras.data} sitesLink={sites} />
                </>
              )
  );
}

export function card_ops_procurement(c: DashCtx): ReactNode {
  const { ops } = c;
  return (
(
                <>
                  {/* 0.15.98 (owner approval 2026-11-26, item 1): open PR/PO aging, receive rate and shortage per contractor */}
                  <OpsProcurementCard ops={ops.data} />
                </>
              )
  );
}

export function card_pinned_views(_c: DashCtx): ReactNode {
  return (
(
                <>
                  {/* 0.15.245 (owner request 2026-11-27, research item 16): the caller's pinned views with counters */}
                  <PinnedViewsCard />
                </>
              )
  );
}

export function card_ops_scurve(c: DashCtx): ReactNode {
  const { snaps } = c;
  return (
(
                <>
                  {/* owner approval 2026-11-26, item 2: planned vs actual of the saved weekly snapshots, weekly velocity and the 100% forecast */}
                  <OpsScurveCard snaps={snaps.data} />
                </>
              )
  );
}

export function card_ops_permits_hse(c: DashCtx): ReactNode {
  const { ops } = c;
  return (
(
                <>
                  {/* 0.15.200 (owner approval 2026-11-26, item 3): permit status mix, validity pressure, stop-work and the PTW check gaps */}
                  <OpsPermitsCard ops={ops.data} />
                </>
              )
  );
}

export function card_ops_gecol_hlc(c: DashCtx): ReactNode {
  const { ops } = c;
  return (
(
                <>
                  {/* 0.15.201 (owner approval 2026-11-26, item 4): grid-power and optical-fiber readiness, the waiting sites by age, civilly ready but not electrified */}
                  <OpsReadinessCard ops={ops.data} />
                </>
              )
  );
}

export function card_ops_contractors(c: DashCtx): ReactNode {
  const { ops } = c;
  return (
(
                <>
                  {/* 0.15.202 (owner approval 2026-11-26, item 5): the contractor and supplier scorecard - levels, on-time rectification, avg delay, rejection, no amounts */}
                  <OpsScorecardCard ops={ops.data} />
                </>
              )
  );
}

export function card_ops_quality(c: DashCtx): ReactNode {
  const { ops } = c;
  return (
(
                <>
                  {/* 0.15.203 (owner approval 2026-11-26, item 6): open snags and NCR, average closure age, first-time acceptance */}
                  <OpsQualityCard ops={ops.data} />
                </>
              )
  );
}

export function card_ops_approvals(c: DashCtx): ReactNode {
  const { ops } = c;
  return (
(
                <>
                  {/* 0.15.204 (owner approval 2026-11-26, item 7): tasks waiting review or approval, ages per ball-in-court role */}
                  <OpsApprovalsCard ops={ops.data} />
                </>
              )
  );
}

export function card_ops_finance(c: DashCtx): ReactNode {
  const { ops , savedCodes, opsCompare} = c;
  return (
(
                <>
                  {/* 0.15.206 (owner approval 2026-11-26, item 9): restricted financial summary; renders nothing unless the caller is a configured reader */}
                  <OpsFinanceCard ops={ops.data} listed={savedCodes.has("ops_finance")} compare={opsCompare} />
                </>
              )
  );
}

export function card_ops_compare(c: DashCtx): ReactNode {
  const { ops, d } = c;
  return (
(
                <>
                  {/* 0.15.207 (owner approval 2026-11-26, item 10): regions and contractors side by side */}
                  <OpsCompareCard ops={ops.data} regions={d.regions.items} />
                </>
              )
  );
}



export function card_ops_phase(c: DashCtx): ReactNode {
  const { ops } = c;
  return (
(
                <>
                  {/* 0.15.367: sites per project phase with progress; targets derived from the scope */}
                  <OpsPhaseCard ops={ops.data} />
                </>
              )
  );
}

export function card_ops_changes(c: DashCtx): ReactNode {
  const { ops, opsCompare } = c;
  return (
(
                <>
                  {/* 0.15.205 (owner approval 2026-11-26, item 8): pending change requests and overdue meeting actions */}
                  <OpsChangesCard ops={ops.data} compare={opsCompare} />
                </>
              )
  );
}

export function card_headline(c: DashCtx): ReactNode {
  const { d, extras, t, sites, ps, gapTone, spiTone, statusRing, mileKpi, fc , cmp, cmpChip, nav, pd, sparks} = c;
  return (
(
                <>
                  {/* needs-attention strip: only counts the dashboard already returned, each linking to its list; nothing new is read */}
                  {(() => {
                    const lateN = d.sla?.totals?.open_late ?? 0;
                    const issuesN = d.issues?.open_total ?? 0;
                    const actNow = (extras.data?.decisions?.items ?? []).filter((x) => x.tag === "act_now").length;
                    if (!lateN && !issuesN && !actNow) return null;
                    return (
                      <section className="mb-3 flex flex-wrap items-center gap-2 text-sm" data-testid="dash-attention" aria-label={t("dash.attention.title")}>
                        <b>{t("dash.attention.title")}</b>
                        {lateN > 0 && <Link className="chip bg-lateBg text-lateInk" data-testid="dash-attn-late" to={sites({ bucket: "late" })}>{t("dash.attention.late", { n: lateN })}</Link>}
                        {issuesN > 0 && <Link className="chip bg-waitBg text-waitInk" data-testid="dash-attn-issues" to="/registers/issues">{t("dash.attention.issues", { n: issuesN })}</Link>}
                        {actNow > 0 && <span className="chip bg-lateBg text-lateInk" data-testid="dash-attn-decisions">{t("dash.attention.decisions", { n: actNow })}</span>}
                      </section>
                    );
                  })()}
                  {/* headline */}
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                    <section
                      className="card p-4 xl:col-span-2"
                      data-testid="dash-kpi-progress"
                      aria-label={t("dash.kpi.progress")}
                    >
                      <div className="text-sm text-mute">
                        {t("dash.kpi.progress")}
                      </div>
                      <div className="flex flex-wrap items-baseline gap-3">
                        <span
                          className="text-5xl font-bold tnum"
                          data-testid="dash-progress-value"
                        >
                          {pct(ps?.progress_pct)}
                        </span>
                        <ChangeChip testid="dash-progress-change" mode={cmp} unit=" pt" goodUp delta={changeOf(ps?.progress_pct, pd?.headline.project_status?.progress_pct)} />
                        <Sparkline points={sparks.data?.project ?? undefined} testid="dash-spark-project" />
                        <span
                          className={`chip border border-line ${gapTone ? RAG_CLASS[gapTone] : ""}`}
                          data-testid="dash-planned"
                          data-rag={gapTone ?? undefined}
                        >
                          {t("dash.kpi.planned")}:{" "}
                          {ps?.planned_pct === null ||
                          ps?.planned_pct === undefined
                            ? t("dash.kpi.na")
                            : pct(ps.planned_pct)}
                        </span>
                        <span
                          className={`chip border border-line ${spiTone ? RAG_CLASS[spiTone] : ""}`}
                          data-testid="dash-spi"
                          data-rag={spiTone ?? undefined}
                          title={t("dash.kpi.not_evm")}
                        >
                          {t("dash.kpi.spi")}:{" "}
                          {(ps?.progress_vs_plan_index ?? ps?.spi) == null
                            ? t("dash.kpi.na")
                            : (ps?.progress_vs_plan_index ?? ps?.spi)}
                        </span>
                      </div>
                      <div className="my-3">
                        <Bar
                          value={ps?.progress_pct ?? 0}
                          plan={ps?.planned_pct}
                        />
                      </div>
                      <div className="text-sm text-mute">
                        {t("dash.kpi.coverage", {
                          n: Math.round(ps?.plan_coverage_pct ?? 0),
                        })}{" "}
                        · {t("dash.kpi.ends_hoto")}
                      </div>
                      {ps?.partial_index &&
                        ps.partial_index.value != null &&
                        ps.planned_pct == null && (
                          <div
                            className="text-sm text-mute"
                            data-testid="dash-partial-index"
                          >
                            {t("dash.kpi.partial", {
                              v: ps.partial_index.value,
                              c: Math.round(ps.partial_index.coverage_pct),
                            })}
                          </div>
                        )}
                      {ps?.central_line && (
                        <div
                          className="mt-2 rounded-md border border-dashed border-line p-2 text-sm"
                          data-testid="dash-central-line"
                          role="note"
                        >
                          {t("dash.ps.central_line", {
                            m: ps.central_line.measured,
                            t: ps.central_line.total,
                          })}
                          {ps.central_line.progress_pct != null && (
                            <>
                              {" "}
                              ·{" "}
                              {t("dash.ps.central_pct", {
                                pct: num(Number(ps.central_line.progress_pct.toFixed(1))),
                              })}
                            </>
                          )}
                          <div className="text-xs text-mute">
                            {t("dash.ps.central_hint")}
                          </div>
                        </div>
                      )}
                    </section>
                    <section
                      className="card p-4 xl:col-span-2"
                      data-testid="dash-kpi-sites"
                      aria-label={t("dash.kpi.sites")}
                    >
                      <div className="flex items-center gap-4">
                        <div className="w-32 shrink-0" title={t("dash.card_tools.drill")}>
                          <EChart
                            build={statusRing}
                            kind="pie"
                            height={128}
                            label={t("dash.kpi.status_chart", {
                              list: STATUSES.filter((s) => s !== "cancelled")
                                .map(
                                  (s) =>
                                    `${t(`status.${s}`)} ${d.headline.by_overall_status[s]}`,
                                )
                                .join(", "),
                            })}
                            testid="dash-status-chart"
                            onClick={(p) => {
                              const st = (p.data as { status?: string } | undefined)?.status;
                              if (st) nav(sites({ dashboard_status: st }));
                            }}
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm text-mute">
                            {t("dash.kpi.sites")}
                          </div>
                          <Link
                            to={sites()}
                            className="text-4xl font-bold tnum hover:underline"
                            data-testid="dash-sites-total"
                          >
                            {d.headline.sites_total}
                          </Link>
                          {cmpChip("dash-sites-total-change", d.headline.sites_total, pd?.headline.sites_total)}
                          <div className="mt-2 flex flex-wrap gap-1">
                            {STATUSES.map((s) => (
                              <Link
                                key={s}
                                to={sites({ dashboard_status: s })}
                                className={`chip ${STATUS_TONE[s]}`}
                                data-testid={`dash-status-${s}`}
                              >
                                {t(`status.${s}`)}{" "}
                                <b className="ms-1 tnum">
                                  {d.headline.by_overall_status[s]}
                                </b>
                                <ChangeChip testid={`dash-status-change-${s}`} mode={cmp} delta={changeOf(d.headline.by_overall_status[s], pd?.headline.by_overall_status[s])} />
                              </Link>
                            ))}
                          </div>
                          {d.headline.sites_cancelled > 0 && (
                            <div className="mt-1 text-xs text-mute">
                              {t("dash.kpi.cancelled_note", {
                                n: d.headline.sites_cancelled,
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    </section>
                    <OnAirBoardCard />
                    {mileKpi("MS4", "rfi")}
                    {d.headline.on_air ? (
                      <Kpi
                        testid="dash-kpi-onair"
                        title={t("dash.kpi.onair")}
                        to={sites({ milestone_reached: "MS6" })}
                        value={pct(d.headline.on_air.done_pct)}
                        sub={
                          <>
                            {t("dash.pipeline.done_of", {
                              done: d.headline.on_air.done,
                              app: d.headline.on_air.applicable,
                            })}
                            {cmpChip("dash-kpi-onair-change", d.headline.on_air.done_pct, pd?.headline.on_air?.done_pct, " pt", true)}
                            {(d.headline.on_air.plan ?? 0) > 0 && (
                              <>
                                {" "}
                                ·{" "}
                                <span
                                  className={
                                    (d.headline.on_air.vs_plan ?? 0) < 0
                                      ? "font-semibold text-lateInk"
                                      : ""
                                  }
                                >
                                  {t("dash.kpi.vs_plan", {
                                    n: signed(d.headline.on_air.vs_plan ?? 0),
                                  })}
                                </span>
                              </>
                            )}
                          </>
                        }
                      />
                    ) : (
                      mileKpi("MS6", "onair")
                    )}
                    {mileKpi("MS9", "hoto")}
                    <Kpi
                      testid="dash-kpi-closure"
                      title={t("dash.kpi.closure")}
                      to={sites({ milestone_reached: "MS10" })}
                      value={pct(fc?.closed_pct)}
                      sub={
                        <div data-testid="dash-closure-detail">
                          {t("dash.kpi.closed_of", {
                            closed: fc?.sites_closed ?? 0,
                            base: fc?.sites_total ?? 0,
                          })}
                          {cmpChip("dash-kpi-closure-change", fc?.closed_pct, pd?.headline.final_closure?.closed_pct, " pt", true)}
                          <div>
                            {t("dash.kpi.fac_cw")}:{" "}
                            <b data-testid="dash-fac-cw">
                              {fc?.pending_cw_fac.count ?? 0}
                            </b>{" "}
                            {fc?.pending_cw_fac.oldest_age_days != null && (
                              <>
                                (
                                {t("dash.kpi.oldest", {
                                  n: fc.pending_cw_fac.oldest_age_days,
                                })}
                                )
                              </>
                            )}{" "}
                            ·{" "}
                            {t("dash.kpi.not_due", {
                              n: fc?.pending_cw_fac.not_due ?? 0,
                            })}
                          </div>
                          <div>
                            {t("dash.kpi.fac_te")}:{" "}
                            <b data-testid="dash-fac-te">
                              {fc?.pending_te_fac.count ?? 0}
                            </b>{" "}
                            {fc?.pending_te_fac.oldest_age_days != null && (
                              <>
                                (
                                {t("dash.kpi.oldest", {
                                  n: fc.pending_te_fac.oldest_age_days,
                                })}
                                )
                              </>
                            )}{" "}
                            ·{" "}
                            {t("dash.kpi.not_due", {
                              n: fc?.pending_te_fac.not_due ?? 0,
                            })}
                          </div>
                        </div>
                      }
                    />
                  </div>
                </>
              )
  );
}

export function card_pipeline(c: DashCtx): ReactNode {
  const { q, flowSettings, pipelineTab, setPipelineTab, t, basisNote, preview, d, setPreview, nodes, byCode, ar, nav, sites , pipeDefault, pipeSetting, pipeStyle} = c;
  return (
(
                <>
                  {/* pipeline */}
                  <Card
                    title={t("dash.pipeline.title")} basisNote={basisNote("headline")}
                    testid="dash-pipeline"
                    aside={
                      <span className="flex flex-wrap items-center gap-2 text-sm text-mute">
                        <span>{t("dash.pipeline.hint")}</span>
                        <span
                          role="radiogroup"
                          aria-label={t("dash.pipeline.preview")}
                          className="inline-flex overflow-hidden rounded-md border border-line"
                          data-testid="dash-pipe-preview"
                        >
                          {PIPE_STYLES.map((v) => {
                            const on = pipeStyle === v;
                            return (
                              <button
                                key={v}
                                type="button"
                                role="radio"
                                aria-checked={on}
                                data-testid={`dash-pipe-variant-${v}`}
                                className={`px-2 py-1 text-xs ${on ? "bg-accentSoft text-accentText font-semibold" : "bg-card text-ink"}`}
                                onClick={() =>
                                  setPreview(v === pipeDefault ? null : v)
                                }
                              >
                                {t(`dash.pipeline.variant_${v}`)}
                              </button>
                            );
                          })}
                        </span>
                      </span>
                    }
                  >
                    <div className="mb-3 flex gap-1" role="tablist" tabIndex={-1} aria-label={t("dash.pipeline.title")} onKeyDown={(e) => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) { e.preventDefault(); const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')); const next = e.key === "Home" ? tabs[0] : e.key === "End" ? tabs[tabs.length - 1] : tabs.find((x) => x !== document.activeElement); next?.focus(); next?.click(); } }}>
                      <button type="button" className="btn" role="tab" id="pipeline-view-tab" aria-controls="pipeline-card-body" tabIndex={pipelineTab === "pipeline" || !flowSettings.data?.enabled ? 0 : -1} aria-selected={pipelineTab === "pipeline" || !flowSettings.data?.enabled} onClick={() => setPipelineTab("pipeline")}>{t("dash.pipeline.title")}</button>
                      {flowSettings.data?.enabled && <button type="button" className="btn" data-testid="dash-flow-tab" role="tab" id="pipeline-flow-tab" aria-controls="pipeline-card-body" tabIndex={pipelineTab === "flow" ? 0 : -1} aria-selected={pipelineTab === "flow"} onClick={() => setPipelineTab("flow")}>{t("dash.flow.tab")}</button>}
                    </div>
                    <div id="pipeline-card-body" role="tabpanel" aria-labelledby={pipelineTab === "flow" && flowSettings.data?.enabled ? "pipeline-flow-tab" : "pipeline-view-tab"}>
                    {pipelineTab === "flow" && flowSettings.data?.enabled ? <DashboardFlowPanel query={q} stages={d.pipeline.nodes} /> : <>
                    {preview &&
                      preview !== pipeSetting && (
                        <p
                          className="mb-2 text-xs text-waitInk"
                          role="note"
                          data-testid="dash-pipe-preview-note"
                        >
                          {t("dash.pipeline.preview_note", {
                            v: d.meta.pipeline_variant ?? "A",
                          })}
                        </p>
                      )}
                    {nodes.length === 0 ? (
                      <p className="text-mute">{t("dash.empty")}</p>
                    ) : (
                      <PipelineByStyle
                        style={pipeStyle}
                        d={d}
                        nodes={nodes}
                        label={(m) => {
                          const n = byCode.get(m.code);
                          return `${ar && m.name_ar ? m.name_ar : m.name_en}: ${n ? t("dash.pipeline.done_of", { done: n.completed, app: n.sites_total }) : ""}`;
                        }}
                        onSelect={(code) => nav(sites({ stage_code: code }))}
                        stats={(m) => {
                          const n = byCode.get(m.code);
                          if (!n) return null;
                          return (
                            <span data-testid={`dash-node-${m.code}`}>
                              {/* ENG-19 (0.15.4918): the milestone colour from the milestone_late_days context (null while off) */}
                              {n.rag && (
                                <span
                                  className={`chip ${RAG_TONE[n.rag]}`}
                                  data-testid={`dash-node-rag-${m.code}`}
                                  data-colour={n.rag}
                                  title={t("dash.pipeline.rag_title")}
                                >
                                  {t("dash.pipeline.rag", { days: n.late_days })}
                                </span>
                              )}{" "}
                              <span className="mono">
                                {n.completed}/{n.sites_total}
                              </span>
                              {(n.vs_plan ?? 0) !== 0 && (
                                <span
                                  className={(n.vs_plan ?? 0) < 0 ? "late" : ""}
                                >
                                  {" "}
                                  {signed(n.vs_plan ?? 0)}
                                </span>
                              )}
                              <br />
                              {n.in_progress > 0 && (
                                <>
                                  {t("dash.pipeline.in_work", {
                                    n: n.in_progress,
                                  })}{" "}
                                </>
                              )}
                              {n.not_started > 0 && (
                                <>
                                  {t("dash.pipeline.waiting", {
                                    n: n.not_started,
                                  })}{" "}
                                </>
                              )}
                              {n.blocked_available === false ? (
                                <span
                                  className="text-mute"
                                  data-testid={`dash-node-blocked-unknown-${m.code}`}
                                >
                                  {t("dash.pipeline.blocked_unknown")}{" "}
                                </span>
                              ) : (
                                (n.blocked ?? 0) > 0 && (
                                  <b className="late">
                                    {t("dash.pipeline.blocked", {
                                      n: n.blocked,
                                    })}{" "}
                                  </b>
                                )
                              )}
                              {(n.overdue_open ?? 0) > 0 && (
                                <b className="late">
                                  {t("dash.pipeline.overdue", {
                                    n: n.overdue_open,
                                  })}
                                </b>
                              )}
                            </span>
                          );
                        }}
                      />
                    )}
                                      </>}
                    </div>
                  </Card>
                </>
              )
  );
}

export function card_health_ps(c: DashCtx): ReactNode {
  const { t, basisNote, gauge, d, ar, ps, name, psByPhase } = c;
  return (
(
                <>
                  {/* health + activities */}
                  <div className="grid gap-3 lg:grid-cols-2">
                    <Card title={t("dash.health.title")} basisNote={basisNote("dated")} testid="dash-health">
                      <div className="grid items-center gap-3 sm:grid-cols-[180px_1fr]">
                        <div className="text-center">
                          <EChart
                            build={gauge}
                            kind="pie"
                            height={150}
                            label={t("dash.health.chart", {
                              score: d.health.score ?? na(),
                            })}
                            testid="dash-health-gauge"
                          />
                          {d.health.band && (
                            <span
                              className={`chip ${BAND_TONE[d.health.band]}`}
                              data-testid="dash-health-band"
                              data-band={d.health.band}
                            >
                              {t(`dash.health.band.${d.health.band}`)}
                            </span>
                          )}
                          <div
                            className="mt-1 text-xs text-mute"
                            data-testid="dash-health-bands"
                          >
                            {t("dash.health.bands", {
                              green: d.health.bands.green,
                              amber: d.health.bands.amber,
                            })}
                          </div>
                        </div>
                        <ul
                          className="space-y-1 text-sm"
                          data-testid="dash-health-components"
                        >
                          {d.health.components.map((c) => (
                            <li
                              key={c.code}
                              className="flex items-center justify-between gap-2"
                              data-testid={`dash-health-${c.code}`}
                            >
                              <span>
                                {ar && c.name_ar ? c.name_ar : c.name_en}{" "}
                                <span className="text-mute">
                                  ({num(Number(c.weight.toFixed(1)))}%)
                                </span>
                                {c.draft && (
                                  <span
                                    className="chip ms-1 bg-waitBg text-waitInk text-xs"
                                    data-testid={`dash-health-draft-${c.code}`}
                                  >
                                    {t("dash.health.draft_factor")}
                                  </span>
                                )}
                              </span>
                              {c.excluded ? (
                                <span className="chip bg-lockBg text-lockInk">
                                  {t("dash.health.excluded")}
                                </span>
                              ) : (
                                <b className="tnum">
                                  {c.value === null
                                    ? na()
                                    : num(Number(c.value.toFixed(1)))}
                                </b>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                      <p className="mt-2 text-xs text-mute">
                        {t("dash.health.note")}
                      </p>
                      {d.health.components.some((c) => c.draft) && (
                        <p
                          className="text-xs text-mute"
                          data-testid="dash-health-draft-note"
                        >
                          {t("dash.health.draft_note")}
                        </p>
                      )}
                    </Card>
                    <Card title={t("dash.ps.title")} basisNote={basisNote("headline")} testid="dash-ps">
                      <ul className="space-y-2">
                        {(ps?.activities ?? []).map((a) => (
                          <li key={a.code} data-testid={`dash-ps-${a.code}`}>
                            <div className="flex justify-between text-sm">
                              <span>
                                {name(a)}{" "}
                                <span className="text-mute">({a.weight}%)</span>
                              </span>
                              {a.measured ? (
                                <b className="tnum">{pct(a.progress_pct)}</b>
                              ) : (
                                <span className="chip bg-lockBg text-lockInk">
                                  {t("dash.ps.no_data")}
                                </span>
                              )}
                            </div>
                            <Bar
                              value={a.measured ? a.progress_pct : 0}
                              tone="bg-open"
                            />
                          </li>
                        ))}
                      </ul>
                      {/* 0.15.368: the same Project Status once per project phase (group_by=phase); the quick filter and tree still narrow it */}
                      {(psByPhase.data?.rows ?? []).length > 0 && (
                        <details className="mt-2" data-testid="dash-ps-by-phase">
                          <summary
                            className="cursor-pointer text-sm text-mute"
                            title={t("dash.ps.by_phase_hint")}
                          >
                            {t("dash.ps.by_phase")}
                          </summary>
                          <ul className="mt-2 space-y-2">
                            {(psByPhase.data?.rows ?? []).map((r) => (
                              <li key={r.key} data-testid={`dash-ps-phase-${r.key}`}>
                                <div className="flex justify-between text-sm">
                                  <span>{r.label}</span>
                                  <b className="tnum">{pct(r.progress_pct)}</b>
                                </div>
                                <Bar value={r.progress_pct} tone="bg-open" />
                                {r.planned_pct != null && (
                                  <div className="text-xs text-mute tnum">
                                    {t("dash.ps.phase_planned", { n: num(Number(r.planned_pct.toFixed(1))) })}
                                  </div>
                                )}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </Card>
                  </div>
                </>
              )
  );
}

