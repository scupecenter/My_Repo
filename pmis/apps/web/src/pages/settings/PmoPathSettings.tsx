import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { QueryFallback } from "@/components/States";
import { formValues as sharedFormValues, inputCls, labelCls } from "./pmoSettingsForm";
import {
  usePmoApprovalAreas,
  usePmoAutomationFlows,
  usePmoAutomationKinds,
  useDecidePmoPortfolioReview,
  usePmoGateDue,
  usePmoGovernanceTypes,
  usePmoPathMetrics,
  usePmoPathSettings,
  usePmoPortfolioReviews,
  usePmoSettlements,
  usePmoTicks,
  useRegisterPmoAutomationFlow,
  useRunPmoTick,
  useRunPmoTicks,
  useSavePmoPathSettings,
  useSetPmoAutomationFlowEnabled,
  useSetPmoTickEnabled,
  useSetPmoTicksJobEnabled,
  useSettlePmoSettlement,
  type PmoPathSettings,
} from "@/api/pmoPath";
import { Select } from '@/components/ui/Select';

const TONE: Record<string, string> = {
  ok: "bg-okSoft text-okText",
  done: "bg-okSoft text-okText",
  delivered: "bg-okSoft text-okText",
  settled: "bg-okSoft text-okText",
  executed: "bg-okSoft text-okText",
  failed: "bg-dangerSoft text-dangerText",
  late: "bg-dangerSoft text-dangerText",
  pending: "bg-card2 text-mute",
  pending_manual: "bg-warnSoft text-warnText",
  recorded_not_executed: "bg-warnSoft text-warnText",
  at_risk: "bg-warnSoft text-warnText",
  skipped: "bg-card2 text-mute",
  running: "bg-warnSoft text-warnText",
  open: "bg-warnSoft text-warnText",
  voided: "bg-card2 text-mute",
  closed: "bg-card2 text-mute",
};

const formValues = (e: React.FormEvent<HTMLFormElement>) => sharedFormValues(e).values;

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * Settings > Data > PMO path (PMO bundle J-2, migrations 9670-9677). A System Admin page for one
 * on-prem installation: the demand intake and gate delivery settings, the unified automation registry,
 * the scheduled ticks including the whole-portfolio review cycle (all off until switched on here), governance routing by PMO type, the PMO
 * approval areas, the gate due dates and the settlements. Writes need a reason and are audited.
 * Nothing here activates JOBS, SMTP or VAPID, and nothing here caps the number of projects: a
 * portfolio holds as many projects as it needs, and each accepted demand creates exactly one project.
 */
export function PmoPathSettings() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "ar" ? "ar" : "en";
  const q = usePmoPathSettings();
  const metricsQ = usePmoPathMetrics();
  const ticksQ = usePmoTicks();
  const flowsQ = usePmoAutomationFlows();
  const kindsQ = usePmoAutomationKinds();
  const govQ = usePmoGovernanceTypes();
  const areasQ = usePmoApprovalAreas();
  const settlementsQ = usePmoSettlements();
  const duesQ = usePmoGateDue();
  const reviewsQ = usePmoPortfolioReviews();
  const [flowKind, setFlowKind] = useState("demand_accepted");
  const [settleId, setSettleId] = useState("");
  const save = useSavePmoPathSettings(q.data?.version ?? 1);
  const registerFlow = useRegisterPmoAutomationFlow();
  const runAll = useRunPmoTicks();

  if (!q.data) return <QueryFallback queries={[q]} testid="pmo-path-loading" />;
  const s: PmoPathSettings = q.data;
  const pr = s.ticks.portfolio_review ?? {
    cadence_days: 90, notice_days: 14, escalation_days: 7, notify_board: true,
    include_benefits: true, include_gates: true, include_finance: true, include_demands: true,
  };
  const refresh = () => {
    void q.refetch();
    void metricsQ.refetch();
    void ticksQ.refetch();
    void flowsQ.refetch();
    void settlementsQ.refetch();
    void duesQ.refetch();
  };

  const saveSettings = (e: React.FormEvent<HTMLFormElement>) => {
    const v = formValues(e);
    save.mutate({
      reason: v.reason ?? "",
      demand: {
        intake_max_open_per_site: num(v.intake_max_open_per_site, s.demand.intake_max_open_per_site),
        auto_create: v.auto_create === "on",
        dedup_window_days: num(v.dedup_window_days, s.demand.dedup_window_days),
      },
      gates: {
        notify_on_decision: v.notify_on_decision === "on",
        due_default_days: num(v.due_default_days, s.gates.due_default_days),
        late_threshold_days: num(v.late_threshold_days, s.gates.late_threshold_days),
        kill_requires_manual_execution: v.kill_requires_manual_execution === "on",
      },
      automation: { enabled: v.automation_enabled === "on" },
      ticks: {
        contract: {
          notice_days: num(v.notice_days, s.ticks.contract.notice_days),
          auto_terminate_expired: v.auto_terminate_expired === "on",
        },
        portfolio_review: {
          cadence_days: num(v.review_cadence_days, pr.cadence_days),
          notice_days: num(v.review_notice_days, pr.notice_days),
          escalation_days: num(v.review_escalation_days, pr.escalation_days),
          notify_board: v.review_notify_board === "on",
          include_benefits: v.review_include_benefits === "on",
          include_gates: v.review_include_gates === "on",
          include_finance: v.review_include_finance === "on",
          include_demands: v.review_include_demands === "on",
        },
      },
      governance: { board_seat_default: (v.board_seat_default as "chair" | "member") ?? s.governance.board_seat_default },
      approvals: { pmo_areas_enabled: v.pmo_areas_enabled === "on" },
    });
  };

  const register = (e: React.FormEvent<HTMLFormElement>) => {
    const v = formValues(e);
    registerFlow.mutate({
      reason: v.reason ?? "",
      kind: (v.kind as "gate_decided" | "demand_accepted") ?? "demand_accepted",
      code: v.code ?? "",
      name_en: v.name_en ?? "",
      name_ar: v.name_ar ?? "",
      actions: [
        {
          type: "notify",
          audience: { type: (v.audience as "system_admin" | "explicit") ?? "explicit" },
          title_en: v.title_en ?? "",
          title_ar: v.title_ar ?? "",
          body_en: v.body_en ?? "",
          body_ar: v.body_ar ?? "",
        },
      ],
    });
  };

  const m = metricsQ.data;
  const ticks = ticksQ.data?.ticks ?? [];
  const flows = flowsQ.data?.flows ?? [];
  const kinds = kindsQ.data ?? [];
  const gov = govQ.data;
  const areas = areasQ.data?.pmo_areas ?? [];
  const settlements = settlementsQ.data?.settlements ?? [];
  const dues = duesQ.data?.dues ?? [];

  return (
    <div data-testid="page-pmo-path" className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold">{t("pmoPath.title")}</h1>
          <p className="text-sm text-mute">{t("pmoPath.note")}</p>
        </div>
        <button type="button" data-testid="pmo-path-refresh" onClick={refresh} className="rounded-md border border-line bg-card px-2 py-1 text-sm" aria-label={t("pmoPath.refresh")}>
          <RefreshCw className="inline h-4 w-4" />
        </button>
      </div>

      {m ? (
        <section data-testid="pmo-path-metrics" className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <div className="rounded-md border border-line bg-card p-2">
            <div className="text-xs text-mute">{t("pmoPath.demands")}</div>
            <div className="text-lg font-bold" data-testid="pmo-path-metric-demands">{m.demands_total}</div>
          </div>
          <div className="rounded-md border border-line bg-card p-2">
            <div className="text-xs text-mute">{t("pmoPath.projects_from_demands")}</div>
            <div className="text-lg font-bold" data-testid="pmo-path-metric-projects">{m.projects_from_demands}</div>
          </div>
          <div className="rounded-md border border-line bg-card p-2">
            <div className="text-xs text-mute">{t("pmoPath.gate_decisions")}</div>
            <div className="text-lg font-bold" data-testid="pmo-path-metric-gates">{m.gate_decisions_total}</div>
          </div>
          <div className="rounded-md border border-line bg-card p-2">
            <div className="text-xs text-mute">{t("pmoPath.automation_flows")}</div>
            <div className="text-lg font-bold" data-testid="pmo-path-metric-flows">{m.automation_flows} / {m.automation_flows_enabled}</div>
          </div>
        </section>
      ) : null}

      <section className="rounded-md border border-line bg-card p-3">
        <h2 className="font-bold">{t("pmoPath.settings_title")}</h2>
        <p className="text-sm text-mute">{t("pmoPath.settings_note")}</p>
        <form onSubmit={saveSettings} className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-2">
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{t("pmoPath.demand_title")}</legend>
            <label className={labelCls}>{t("pmoPath.intake_max_open_per_site")}
              <input name="intake_max_open_per_site" type="number" min={1} max={50} defaultValue={s.demand.intake_max_open_per_site} className={inputCls} />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input name="auto_create" type="checkbox" defaultChecked={s.demand.auto_create} /> {t("pmoPath.auto_create")}
            </label>
            <label className={labelCls}>{t("pmoPath.dedup_window_days")}
              <input name="dedup_window_days" type="number" min={0} max={365} defaultValue={s.demand.dedup_window_days} className={inputCls} />
            </label>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{t("pmoPath.gates_title")}</legend>
            <label className="flex items-center gap-2 text-sm">
              <input name="notify_on_decision" type="checkbox" defaultChecked={s.gates.notify_on_decision} /> {t("pmoPath.notify_on_decision")}
            </label>
            <label className={labelCls}>{t("pmoPath.due_default_days")}
              <input name="due_default_days" type="number" min={1} max={90} defaultValue={s.gates.due_default_days} className={inputCls} />
            </label>
            <label className={labelCls}>{t("pmoPath.late_threshold_days")}
              <input name="late_threshold_days" type="number" min={1} max={30} defaultValue={s.gates.late_threshold_days} className={inputCls} />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input name="kill_requires_manual_execution" type="checkbox" defaultChecked={s.gates.kill_requires_manual_execution} /> {t("pmoPath.kill_requires_manual_execution")}
            </label>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{t("pmoPath.automation_title")}</legend>
            <label className="flex items-center gap-2 text-sm">
              <input name="automation_enabled" type="checkbox" defaultChecked={s.automation.enabled} /> {t("pmoPath.automation_enabled")}
            </label>
            <label className={labelCls}>{t("pmoPath.notice_days")}
              <input name="notice_days" type="number" min={1} max={365} defaultValue={s.ticks.contract.notice_days} className={inputCls} />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input name="auto_terminate_expired" type="checkbox" defaultChecked={s.ticks.contract.auto_terminate_expired} /> {t("pmoPath.auto_terminate_expired")}
            </label>
            <p className="text-sm font-semibold">{t("pmoPath.portfolio_review_title")}</p>
            <label className={labelCls}>{t("pmoPath.review_cadence_days")}
              <input name="review_cadence_days" type="number" min={7} max={365} defaultValue={pr.cadence_days} className={inputCls} />
            </label>
            <label className={labelCls}>{t("pmoPath.review_notice_days")}
              <input name="review_notice_days" type="number" min={0} max={90} defaultValue={pr.notice_days} className={inputCls} />
            </label>
            <label className={labelCls}>{t("pmoPath.review_escalation_days")}
              <input name="review_escalation_days" type="number" min={0} max={90} defaultValue={pr.escalation_days} className={inputCls} />
            </label>
            {([
              ["review_notify_board", "review_notify_board", pr.notify_board],
              ["review_include_benefits", "review_include_benefits", pr.include_benefits],
              ["review_include_gates", "review_include_gates", pr.include_gates],
              ["review_include_finance", "review_include_finance", pr.include_finance],
              ["review_include_demands", "review_include_demands", pr.include_demands],
            ] as const).map(([name, key, checked]) => (
              <label key={name} className="flex items-center gap-2 text-sm">
                <input name={name} type="checkbox" defaultChecked={checked} /> {t(`pmoPath.${key}`)}
              </label>
            ))}
            <label className={labelCls}>{t("pmoPath.board_seat_default")}
              <Select name="board_seat_default" defaultValue={s.governance.board_seat_default} className={inputCls}>
                <option value="member">{t("pmoPath.seat_member")}</option>
                <option value="chair">{t("pmoPath.seat_chair")}</option>
              </Select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input name="pmo_areas_enabled" type="checkbox" defaultChecked={s.approvals.pmo_areas_enabled} /> {t("pmoPath.pmo_areas_enabled")}
            </label>
          </fieldset>
          <div className="space-y-2">
            <label className={labelCls}>{t("pmoPath.reason")}
              <input name="reason" required minLength={3} maxLength={1000} placeholder={t("pmoPath.reason_ph")} className={inputCls} />
            </label>
            <button type="submit" data-testid="pmo-path-save" className="rounded-md bg-accent px-3 py-1 text-sm text-on-accent">{t("pmoPath.save")}</button>
            {save.isError ? <p className="text-sm text-dangerText">{t("pmoPath.save_failed")}</p> : null}
            {save.isSuccess ? <p className="text-sm text-okText">{t("pmoPath.saved")}</p> : null}
          </div>
        </form>
      </section>

      <section data-testid="pmo-path-ticks" className="rounded-md border border-line bg-card p-3">
        <div className="flex items-center justify-between">
          <h2 className="font-bold">{t("pmoPath.ticks_title")}</h2>
          <button type="button" data-testid="pmo-path-run-all" onClick={() => runAll.mutate({})} className="rounded-md border border-line bg-card px-2 py-1 text-sm">{t("pmoPath.run_all")}</button>
        </div>
        <p className="text-sm text-mute">{t("pmoPath.ticks_note")}</p>
        {(ticksQ.data as { job_active?: boolean } | undefined)?.job_active === false ? (
          <p data-testid="pmo-path-ticks-job-off" className="mt-2 flex items-center justify-between gap-2 rounded-md border border-line bg-warnSoft px-2 py-1 text-sm text-warnText">
            <span>{t("pmoPath.ticks_job_off")}</span>
            <TicksJobOnButton />
          </p>
        ) : null}
        <ul className="mt-2 space-y-1">
          {ticks.map((tick) => (
            <li key={tick.code} data-testid={`pmo-path-tick-${tick.code}`} className="flex items-center justify-between gap-2 rounded-md border border-line px-2 py-1 text-sm">
              <span>{lang === "ar" ? tick.name_ar : tick.name_en}</span>
              <span className="flex items-center gap-2">
                <span className={`rounded px-1 ${TONE[tick.enabled ? "done" : "pending"] ?? ""}`}>{tick.enabled ? t("pmoPath.on") : t("pmoPath.off")}</span>
                <TickToggle code={tick.code} enabled={tick.enabled} />
                <TickRun code={tick.code} />
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section data-testid="pmo-path-portfolio-reviews" className="rounded-md border border-line bg-card p-3">
        <h2 className="font-bold">{t("pmoPath.portfolio_review_title")}</h2>
        <p className="text-sm text-mute">{t("pmoPath.portfolio_review_note")}</p>
        <ul className="mt-2 space-y-1">
          {(reviewsQ.data?.reviews ?? []).map((r) => (
            <li key={r.id} data-testid={`pmo-portfolio-review-${r.id}`} className="rounded-md border border-line px-2 py-1 text-sm">
              <span className="font-semibold">{r.cycle_key}</span>
              {" · "}{r.status}{r.outcome ? ` · ${r.outcome}` : ""}
              {r.due_date ? ` · ${t("pmoPath.review_due", { date: r.due_date })}` : ""}
              {r.rationale ? <span className="block text-mute">{r.rationale}</span> : null}
              {r.status !== "decided" ? <ReviewDecide id={r.id} /> : null}
            </li>
          ))}
        </ul>
        {(reviewsQ.data?.reviews ?? []).length === 0 ? (
          <p className="text-sm text-mute">{t("pmoPath.no_portfolio_reviews")}</p>
        ) : null}
      </section>

      <section data-testid="pmo-path-flows" className="rounded-md border border-line bg-card p-3">
        <h2 className="font-bold">{t("pmoPath.flows_title")}</h2>
        <p className="text-sm text-mute">{t("pmoPath.flows_note")}</p>
        <ul className="mt-2 space-y-1">
          {flows.map((flow) => (
            <li key={flow.id} data-testid={`pmo-path-flow-${flow.code}`} className="flex items-center justify-between gap-2 rounded-md border border-line px-2 py-1 text-sm">
              <span>{flow.code} <span className="text-mute">({flow.kind})</span></span>
              <span className="flex items-center gap-2">
                <span className={`rounded px-1 ${TONE[flow.enabled ? "done" : "pending"] ?? ""}`}>{flow.enabled ? t("pmoPath.on") : t("pmoPath.off")}</span>
                <FlowToggle id={flow.id} enabled={flow.enabled} />
              </span>
            </li>
          ))}
          {flows.length === 0 ? <li className="text-sm text-mute">{t("pmoPath.no_flows")}</li> : null}
        </ul>
        <form onSubmit={register} className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
          <label className={labelCls}>{t("pmoPath.flow_kind")}
            <Select name="kind" value={flowKind} onChange={(e) => setFlowKind(e.target.value)} className={inputCls}>
              {kinds.map((k) => (
                <option key={k.kind} value={k.kind}>{lang === "ar" ? k.name_ar : k.name_en}</option>
              ))}
            </Select>
          </label>
          <label className={labelCls}>{t("pmoPath.flow_code")}
            <input name="code" required pattern="[a-z0-9][a-z0-9-]{1,60}" placeholder="pmo-demand-accepted-team" className={inputCls} />
          </label>
          <label className={labelCls}>{t("pmoPath.flow_name_en")}
            <input name="name_en" required minLength={1} maxLength={200} className={inputCls} />
          </label>
          <label className={labelCls}>{t("pmoPath.flow_name_ar")}
            <input name="name_ar" required minLength={1} maxLength={200} className={inputCls} />
          </label>
          <label className={labelCls}>{t("pmoPath.flow_audience")}
            <Select name="audience" defaultValue="explicit" className={inputCls}>
              <option value="explicit">{t("pmoPath.audience_explicit")}</option>
              <option value="system_admin">{t("pmoPath.audience_system_admin")}</option>
            </Select>
          </label>
          <label className={labelCls}>{t("pmoPath.flow_title_en")}
            <input name="title_en" required minLength={1} maxLength={200} className={inputCls} />
          </label>
          <label className={labelCls}>{t("pmoPath.flow_title_ar")}
            <input name="title_ar" required minLength={1} maxLength={200} className={inputCls} />
          </label>
          <label className={labelCls}>{t("pmoPath.flow_body_en")}
            <input name="body_en" required minLength={1} maxLength={2000} className={inputCls} />
          </label>
          <label className={labelCls}>{t("pmoPath.flow_body_ar")}
            <input name="body_ar" required minLength={1} maxLength={2000} className={inputCls} />
          </label>
          <label className={labelCls}>{t("pmoPath.reason")}
            <input name="reason" required minLength={3} maxLength={1000} placeholder={t("pmoPath.reason_ph")} className={inputCls} />
          </label>
          <div>
            <button type="submit" data-testid="pmo-path-register-flow" className="rounded-md bg-accent px-3 py-1 text-sm text-on-accent">{t("pmoPath.register_flow")}</button>
          </div>
        </form>
      </section>

      {gov ? (
        <section data-testid="pmo-path-governance" className="rounded-md border border-line bg-card p-3">
          <h2 className="font-bold">{t("pmoPath.governance_title")}</h2>
          <p className="text-sm text-mute">{t("pmoPath.governance_note", { current: gov.current })}</p>
          <ul className="mt-2 space-y-1">
            {gov.types.map((ty) => (
              <li key={ty.type} data-testid={`pmo-path-type-${ty.type}`} className="rounded-md border border-line px-2 py-1 text-sm">
                <span className="font-semibold">{ty.type}</span> — {lang === "ar" ? ty.description_ar : ty.description_en}
                <span className="text-mute"> ({ty.decision_rights})</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section data-testid="pmo-path-areas" className="rounded-md border border-line bg-card p-3">
        <h2 className="font-bold">{t("pmoPath.areas_title")}</h2>
        <ul className="mt-2 space-y-1">
          {areas.map((a) => (
            <li key={a.key} data-testid={`pmo-path-area-${a.key}`} className="rounded-md border border-line px-2 py-1 text-sm">
              {lang === "ar" ? a.name_ar : a.name_en} <span className="text-mute">({a.kind})</span>
            </li>
          ))}
        </ul>
      </section>

      <section data-testid="pmo-path-dues" className="rounded-md border border-line bg-card p-3">
        <h2 className="font-bold">{t("pmoPath.dues_title")}</h2>
        <ul className="mt-2 space-y-1">
          {dues.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-2 rounded-md border border-line px-2 py-1 text-sm">
              <span>{d.gate_key} — {d.subject_kind} — {d.due_date}</span>
              <span className={`rounded px-1 ${TONE[d.computed_status] ?? ""}`}>{d.computed_status}</span>
            </li>
          ))}
          {dues.length === 0 ? <li className="text-sm text-mute">{t("pmoPath.no_dues")}</li> : null}
        </ul>
      </section>

      <section data-testid="pmo-path-settlements" className="rounded-md border border-line bg-card p-3">
        <h2 className="font-bold">{t("pmoPath.settlements_title")}</h2>
        <ul className="mt-2 space-y-1">
          {settlements.map((st) => (
            <li key={st.id} className="flex items-center justify-between gap-2 rounded-md border border-line px-2 py-1 text-sm">
              <span>{st.allocation_skill} — {st.amount ?? "—"} {st.currency}</span>
              <span className={`rounded px-1 ${TONE[st.status] ?? ""}`}>{st.status}</span>
            </li>
          ))}
          {settlements.length === 0 ? <li className="text-sm text-mute">{t("pmoPath.no_settlements")}</li> : null}
        </ul>
        <SettleForm settleId={settleId} setSettleId={setSettleId} />
      </section>
    </div>
  );
}

function TicksJobOnButton() {
  const { t } = useTranslation();
  const m = useSetPmoTicksJobEnabled();
  return (
    <button
      type="button"
      data-testid="pmo-path-ticks-job-on"
      onClick={() => m.mutate({ reason: t("pmoPath.toggle_reason"), enabled: true })}
      className="rounded-md border border-line bg-card px-2 py-0.5 text-xs"
    >
      {t("pmoPath.ticks_job_on")}
    </button>
  );
}

function TickToggle({ code, enabled }: { code: string; enabled: boolean }) {
  const { t } = useTranslation();
  const m = useSetPmoTickEnabled(code);
  return (
    <button
      type="button"
      data-testid={`pmo-path-tick-toggle-${code}`}
      onClick={() => m.mutate({ reason: t("pmoPath.toggle_reason"), enabled: !enabled })}
      className="rounded-md border border-line bg-card px-2 py-0.5 text-xs"
    >
      {enabled ? t("pmoPath.turn_off") : t("pmoPath.turn_on")}
    </button>
  );
}

function TickRun({ code }: { code: string }) {
  const { t } = useTranslation();
  const m = useRunPmoTick(code);
  return (
    <button
      type="button"
      data-testid={`pmo-path-tick-run-${code}`}
      onClick={() => m.mutate({})}
      className="rounded-md border border-line bg-card px-2 py-0.5 text-xs"
    >
      {t("pmoPath.run")}
    </button>
  );
}

function FlowToggle({ id, enabled }: { id: string; enabled: boolean }) {
  const { t } = useTranslation();
  const m = useSetPmoAutomationFlowEnabled(id);
  return (
    <button
      type="button"
      data-testid={`pmo-path-flow-toggle-${id}`}
      onClick={() => m.mutate({ reason: t("pmoPath.toggle_reason"), enabled: !enabled })}
      className="rounded-md border border-line bg-card px-2 py-0.5 text-xs"
    >
      {enabled ? t("pmoPath.turn_off") : t("pmoPath.turn_on")}
    </button>
  );
}

function SettleForm({ settleId, setSettleId }: { settleId: string; setSettleId: (v: string) => void }) {
  const { t } = useTranslation();
  const settle = useSettlePmoSettlement(settleId);
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    const v = formValues(e);
    if (!settleId) return;
    settle.mutate({ reason: v.reason ?? "", amount: Number(v.amount ?? 0), currency: v.currency ?? "LYD" });
  };
  return (
    <form onSubmit={submit} className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-4">
      <label className={labelCls}>{t("pmoPath.settlement_id")}
        <input value={settleId} onChange={(e) => setSettleId(e.target.value)} placeholder={t("pmoPath.settlement_id_ph")} className={inputCls} />
      </label>
      <label className={labelCls}>{t("pmoPath.amount")}
        <input name="amount" type="number" min={0} step="0.01" className={inputCls} />
      </label>
      <label className={labelCls}>{t("pmoPath.currency")}
        <input name="currency" defaultValue="LYD" pattern="[A-Z]{3}" className={inputCls} />
      </label>
      <label className={labelCls}>{t("pmoPath.reason")}
        <input name="reason" required minLength={3} maxLength={1000} className={inputCls} />
      </label>
      <div>
        <button type="submit" data-testid="pmo-path-settle" className="rounded-md bg-accent px-3 py-1 text-sm text-on-accent">{t("pmoPath.settle")}</button>
      </div>
    </form>
  );
}

/** Close one portfolio review with a recorded decision (outcome + rationale). */
function ReviewDecide({ id }: { id: string }) {
  const { t } = useTranslation();
  const decide = useDecidePmoPortfolioReview(id);
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    const v = formValues(e);
    decide.mutate({
      outcome: (v.outcome as "approved" | "approved_with_conditions" | "rejected" | "deferred") ?? "approved",
      rationale: v.rationale ?? "",
      conditions: v.conditions ? v.conditions : null,
    });
  };
  return (
    <form onSubmit={submit} className="mt-1 flex flex-wrap items-end gap-2">
      <label className="block text-sm">
        {t("pmoPath.review_outcome")}
        <Select name="outcome" className={inputCls} data-testid={`pmo-review-outcome-${id}`}>
          <option value="approved">{t("pmoPath.review_approved")}</option>
          <option value="approved_with_conditions">{t("pmoPath.review_approved_with_conditions")}</option>
          <option value="rejected">{t("pmoPath.review_rejected")}</option>
          <option value="deferred">{t("pmoPath.review_deferred")}</option>
        </Select>
      </label>
      <label className="block grow text-sm">
        {t("pmoPath.review_rationale")}
        <input name="rationale" required minLength={10} maxLength={2000} className={inputCls} />
      </label>
      <label className="block text-sm">
        {t("pmoPath.review_conditions")}
        <input name="conditions" maxLength={2000} className={inputCls} />
      </label>
      <button type="submit" data-testid={`pmo-review-decide-${id}`}
        className="rounded-md bg-accent px-3 py-1 text-sm text-on-accent">
        {t("pmoPath.review_decide")}
      </button>
    </form>
  );
}
