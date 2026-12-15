import { useState } from "react";
import { PmiUncertaintyCard } from '@/components/PmiUncertaintyCard';
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { QueryFallback } from "@/components/States";
import { fmtDateTime } from "@/lib/time";
import {
  useApprovePmoBaselineVersion,
  useClosePmoFinancialPeriod,
  useCreatePmoBaselineDraft,
  useCreatePmoScenario,
  useLinkPmoScenario,
  useMatchPmoBaselineCosts,
  useMatchPmoFinancialPeriod,
  usePmoActualsSummary,
  usePmoBaselineRollup,
  usePmoBaselineStatus,
  usePmoBaselineVersions,
  usePmoEvmAvailability,
  usePmoEvmSettings,
  useSavePmoEvmSettings,
  usePlcToleranceSettings,
  useSavePlcToleranceSettings,
  useAssessPlcTolerance,
  usePlcGovernanceSettings,
  useSavePlcGovernanceSettings,
  useAssessPlcGovernance,
  usePlcDecisions,
  useOpenPlcDecision,
  useVotePlcDecision,
  usePlcGovernanceTick,
  usePlcDeviations,
  useOpenPlcDeviation,
  useSettlePlcDeviation,
  usePmoEvmStatus,
  usePmoFinancialPeriods,
  usePmoScenarios,
  usePmoTaskProgress,
  useSavePmoBaselineCost,
  useSavePmoBaselineEntry,
  useSavePmoFinancialPeriod,
  useSavePmoPersonRate,
  useSetPmoScenarioStatus,
  useAssessPlcBudget,
  useCreatePlcBudget,
  usePlcBudgets,
  usePlcReserveDrawdown,
  usePmoBaselineCounters,
  usePmoBaselineVersion,
  usePmoScenario,
  useResolvePlcGovernanceLayer,
  type PlcBudgetRow,
  type PlcDecisionRow,
  type PlcDeviationRow,
  type PlcGovernanceAssessment,
  type PlcGovernanceSettings,
  type PlcGovernanceSettingsState,
  type PlcToleranceAssessment,
  type PlcToleranceCap,
  type PlcToleranceSettings,
  type PlcToleranceSettingsState,
  type PmoEvmSettings,
  type PmoEvmSettingsState,
} from "@/api/pmoBaseline";

const TONE: Record<string, string> = {
  valid: "bg-okSoft text-okText",
  approved: "bg-okSoft text-okText",
  active: "bg-okSoft text-okText",
  done: "bg-okSoft text-okText",
  closed: "bg-card2 text-mute",
  superseded: "bg-card2 text-mute",
  archived: "bg-card2 text-mute",
  unavailable: "bg-warnSoft text-warnText",
  draft: "bg-warnSoft text-warnText",
  open: "bg-warnSoft text-warnText",
  unknown: "bg-card2 text-mute",
};

const inputCls = "w-full rounded-md border border-line bg-card px-2 py-1 text-sm";
const labelCls = "block text-sm font-semibold";

/** Read a form into an object of strings (unchecked boxes are absent). */
function formValues(e: React.FormEvent<HTMLFormElement>) {
  e.preventDefault();
  const fd = new FormData(e.currentTarget);
  const out: Record<string, string> = {};
  for (const [k, v] of fd.entries()) out[k] = String(v);
  return { values: out, form: e.currentTarget };
}


function EvmSettingsCard() {
  const { t } = useTranslation();
  const q = usePmoEvmSettings();
  const state: PmoEvmSettingsState | undefined = q.data;
  const settings: PmoEvmSettings | undefined = state?.settings;
  void settings;
  const save = useSavePmoEvmSettings();
  if (!q.data?.settings) return null;
  const st = q.data.settings;
  const methods = ["cpi", "cpi_spi", "budget_rate", "bottom_up"] as const;
  return (
    <form
      className="space-y-3 rounded-md border border-line p-3"
      data-testid="pmo-evm-settings"
      onSubmit={(e) => {
        const { values, form } = formValues(e);
        save.mutate({
          settings: {
            enabled: "enabled" in values,
            currency: (values.currency || "USD").toUpperCase(),
            variance_threshold_pct: Number(values.variance_threshold_pct || 0),
            variance_threshold_amount: Number(values.variance_threshold_amount || 0),
            require_variance_narrative: "require_variance_narrative" in values,
            eac_method: values.eac_method || "cpi_spi",
            forecast_methods: methods.filter((m) => `fm_${m}` in values),
          },
          reason: values.reason,
          version: q.data.version,
        }, { onSuccess: () => form.reset() });
      }}
    >
      <h3 className="font-semibold">{t("pmoBaseline.evm_settings_title")}</h3>
      <p className="text-sm text-mute">{t("pmoBaseline.evm_settings_note")}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="enabled" defaultChecked={st.enabled} data-testid="pmo-evm-enabled" />
        {t("pmoBaseline.evm_enabled")}
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelCls}>{t("pmoBaseline.evm_currency")}
          <input name="currency" defaultValue={st.currency} maxLength={3} className={inputCls} dir="ltr" data-testid="pmo-evm-currency" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.evm_threshold_pct")}
          <input type="number" name="variance_threshold_pct" defaultValue={st.variance_threshold_pct} step="any" min={0} className={inputCls} data-testid="pmo-evm-threshold-pct" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.evm_threshold_amount")}
          <input type="number" name="variance_threshold_amount" defaultValue={st.variance_threshold_amount} step="any" min={0} className={inputCls} data-testid="pmo-evm-threshold-amount" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.evm_eac_method")}
          <select name="eac_method" defaultValue={st.eac_method} className={inputCls} data-testid="pmo-evm-eac-method">
            {methods.map((m) => <option key={m} value={m}>{t(`pmoBaseline.evm_method_${m}`)}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap gap-3">
        {methods.map((m) => (
          <label key={m} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name={`fm_${m}`} defaultChecked={st.forecast_methods.includes(m)} data-testid={`pmo-evm-fm-${m}`} />
            {t(`pmoBaseline.evm_method_${m}`)}
          </label>
        ))}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="require_variance_narrative" defaultChecked={st.require_variance_narrative} data-testid="pmo-evm-require-narrative" />
        {t("pmoBaseline.evm_require_narrative")}
      </label>
      <label className={labelCls}>{t("pmoBaseline.reason")}
        <input name="reason" required minLength={3} maxLength={500} className={inputCls} placeholder={t("pmoBaseline.reason_ph")} />
      </label>
      <button type="submit" className="btn" data-testid="pmo-evm-save">{t("pmoBaseline.evm_save")}</button>
    </form>
  );
}


function PlcToleranceCard() {
  const { t } = useTranslation();
  const q = usePlcToleranceSettings();
  const save = useSavePlcToleranceSettings();
  const assess = useAssessPlcTolerance();
  const state: PlcToleranceSettingsState | undefined = q.data;
  const settings: PlcToleranceSettings | undefined = state?.settings;
  const caps: PlcToleranceCap[] = settings?.caps ?? [];
  const assessment: PlcToleranceAssessment | undefined = assess.data;
  void caps; void assessment;
  const [capsError, setCapsError] = useState("");
  if (!q.data?.settings) return null;
  const st = q.data.settings;
  const dimensions = ["time", "cost", "scope", "quality", "benefit", "risk"] as const;
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="plc-tolerance">
      <h3 className="font-semibold">{t("pmoBaseline.plc_tolerance_title")}</h3>
      <p className="text-sm text-mute">{t("pmoBaseline.plc_tolerance_note")}</p>
      <form
        className="space-y-3"
        data-testid="plc-tolerance-settings"
        onSubmit={(e) => {
          const { values, form } = formValues(e);
          let caps: unknown;
          try { caps = JSON.parse(values.caps || "[]"); } catch { setCapsError(t("pmoBaseline.plc_tolerance_caps_invalid")); return; }
          if (!Array.isArray(caps)) { setCapsError(t("pmoBaseline.plc_tolerance_caps_invalid")); return; }
          setCapsError("");
          save.mutate({
            settings: {
              enabled: "enabled" in values,
              escalate_to: values.escalate_to || "portfolio_owner",
              splitting_window_days: Number(values.splitting_window_days || 30),
              caps,
            },
            reason: values.reason,
            version: q.data.version,
          }, { onSuccess: () => form.reset() });
        }}
      >
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="enabled" defaultChecked={st.enabled} data-testid="plc-tolerance-enabled" />
          {t("pmoBaseline.plc_tolerance_enabled")}
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelCls}>{t("pmoBaseline.plc_tolerance_escalate_to")}
            <input name="escalate_to" defaultValue={st.escalate_to} maxLength={200} className={inputCls} data-testid="plc-tolerance-escalate-to" />
          </label>
          <label className={labelCls}>{t("pmoBaseline.plc_tolerance_window")}
            <input type="number" name="splitting_window_days" defaultValue={st.splitting_window_days} min={1} max={365} className={inputCls} data-testid="plc-tolerance-window" />
          </label>
        </div>
        <label className={labelCls}>{t("pmoBaseline.plc_tolerance_caps")}
          <textarea name="caps" defaultValue={JSON.stringify(st.caps, null, 1)} rows={6} className={inputCls} dir="ltr" data-testid="plc-tolerance-caps" />
        </label>
        {capsError && <p className="text-sm text-warnText" data-testid="plc-tolerance-caps-error">{capsError}</p>}
        <label className={labelCls}>{t("pmoBaseline.reason")}
          <input name="reason" required minLength={3} maxLength={500} className={inputCls} placeholder={t("pmoBaseline.reason_ph")} />
        </label>
        <button type="submit" className="btn" data-testid="plc-tolerance-save">{t("pmoBaseline.evm_save")}</button>
      </form>
      <form
        className="grid gap-3 sm:grid-cols-2"
        data-testid="plc-tolerance-assess"
        onSubmit={(e) => {
          const { values } = formValues(e);
          assess.mutate({
            dimension: values.dimension || "cost",
            baseline_value: values.baseline_value === "" ? null : Number(values.baseline_value),
            forecast_deviation: Number(values.forecast_deviation || 0),
            actual_deviation: Number(values.actual_deviation || 0),
          });
        }}
      >
        <label className={labelCls}>{t("pmoBaseline.plc_tolerance_dimension")}
          <select name="dimension" className={inputCls} data-testid="plc-tolerance-dimension">
            {dimensions.map((d) => <option key={d} value={d}>{t(`pmoBaseline.plc_dimension_${d}`)}</option>)}
          </select>
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_tolerance_baseline")}
          <input type="number" name="baseline_value" step="any" className={inputCls} data-testid="plc-tolerance-baseline" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_tolerance_forecast")}
          <input type="number" name="forecast_deviation" step="any" required className={inputCls} data-testid="plc-tolerance-forecast" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_tolerance_actual")}
          <input type="number" name="actual_deviation" step="any" required className={inputCls} data-testid="plc-tolerance-actual" />
        </label>
        <button type="submit" className="btn self-end" data-testid="plc-tolerance-assess-btn">{t("pmoBaseline.plc_tolerance_assess")}</button>
      </form>
      {assess.data && (
        <p className="text-sm" data-testid="plc-tolerance-result">
          {t("pmoBaseline.plc_tolerance_verdict")}: {assess.data.assessment.verdict} ·{" "}
          {t("pmoBaseline.plc_tolerance_cap")}: {assess.data.tolerance.cap} {assess.data.tolerance.unit} ({assess.data.tolerance.bindingSource}) ·{" "}
          {t("pmoBaseline.plc_tolerance_may_commit")}: {String(assess.data.mayCommit)}
        </p>
      )}
    </div>
  );
}

function PlcGovernanceCard() {
  const { t } = useTranslation();
  const q = usePlcGovernanceSettings();
  const save = useSavePlcGovernanceSettings();
  const assess = useAssessPlcGovernance();
  const state: PlcGovernanceSettingsState | undefined = q.data;
  const settings: PlcGovernanceSettings | undefined = state?.settings;
  const assessment: PlcGovernanceAssessment | undefined = assess.data;
  void settings; void assessment;
  const [jsonError, setJsonError] = useState("");
  if (!q.data?.settings) return null;
  const st = q.data.settings;
  const policy: Record<string, unknown> = { ...st };
  delete policy.enabled;
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="plc-governance">
      <h3 className="font-semibold">{t("pmoBaseline.plc_governance_title")}</h3>
      <p className="text-sm text-mute">{t("pmoBaseline.plc_governance_note")}</p>
      <form
        className="space-y-3"
        data-testid="plc-governance-settings"
        onSubmit={(e) => {
          const { values, form } = formValues(e);
          let parsed: unknown;
          try { parsed = JSON.parse(values.policy || "{}"); } catch { setJsonError(t("pmoBaseline.plc_governance_json_invalid")); return; }
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) { setJsonError(t("pmoBaseline.plc_governance_json_invalid")); return; }
          setJsonError("");
          save.mutate({
            settings: { ...(parsed as Record<string, unknown>), enabled: "enabled" in values } as never,
            reason: values.reason,
            version: q.data.version,
          }, { onSuccess: () => form.reset() });
        }}
      >
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="enabled" defaultChecked={st.enabled} data-testid="plc-governance-enabled" />
          {t("pmoBaseline.plc_governance_enabled")}
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_governance_policy")}
          <textarea name="policy" defaultValue={JSON.stringify(policy, null, 1)} rows={8} className={inputCls} dir="ltr" data-testid="plc-governance-policy" />
        </label>
        {jsonError && <p className="text-sm text-warnText" data-testid="plc-governance-json-error">{jsonError}</p>}
        <label className={labelCls}>{t("pmoBaseline.reason")}
          <input name="reason" required minLength={3} maxLength={500} className={inputCls} placeholder={t("pmoBaseline.reason_ph")} />
        </label>
        <button type="submit" className="btn" data-testid="plc-governance-save">{t("pmoBaseline.evm_save")}</button>
      </form>
      <form
        className="grid gap-3 sm:grid-cols-2"
        data-testid="plc-governance-assess"
        onSubmit={(e) => {
          const { values } = formValues(e);
          let votes: unknown;
          try { votes = JSON.parse(values.votes || "[]"); } catch { setJsonError(t("pmoBaseline.plc_governance_json_invalid")); return; }
          if (!Array.isArray(votes)) { setJsonError(t("pmoBaseline.plc_governance_json_invalid")); return; }
          setJsonError("");
          assess.mutate({
            scope_type: values.scope_type || "gate",
            scope_ref: values.scope_ref,
            decision_type: values.decision_type || "gate_pass",
            creator_id: values.creator_id,
            executor_id: values.executor_id,
            votes,
            elapsed_hours: Number(values.elapsed_hours || 0),
          });
        }}
      >
        <label className={labelCls}>{t("pmoBaseline.plc_governance_scope_type")}
          <select name="scope_type" className={inputCls} data-testid="plc-governance-scope-type">
            {["project", "stage", "gate", "wbs_package", "record_type"].map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_governance_scope_ref")}
          <input name="scope_ref" required maxLength={200} className={inputCls} data-testid="plc-governance-scope-ref" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_governance_decision_type")}
          <input name="decision_type" defaultValue="gate_pass" maxLength={200} className={inputCls} data-testid="plc-governance-decision-type" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_governance_elapsed")}
          <input type="number" name="elapsed_hours" min={0} step="any" className={inputCls} data-testid="plc-governance-elapsed" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_governance_creator")}
          <input name="creator_id" required maxLength={200} className={inputCls} data-testid="plc-governance-creator" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_governance_executor")}
          <input name="executor_id" required maxLength={200} className={inputCls} data-testid="plc-governance-executor" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_governance_votes")}
          <textarea name="votes" defaultValue="[]" rows={4} className={inputCls} dir="ltr" data-testid="plc-governance-votes" />
        </label>
        <button type="submit" className="btn self-end" data-testid="plc-governance-assess-btn">{t("pmoBaseline.plc_governance_assess")}</button>
      </form>
      {assess.data && (
        <p className="text-sm" data-testid="plc-governance-result">
          {t("pmoBaseline.plc_governance_verdict")}: {assess.data.decision.verdict} ·{" "}
          {t("pmoBaseline.plc_governance_accountable")}: {assess.data.matrix.accountable} ·{" "}
          {t("pmoBaseline.plc_governance_may_approve")}: {String(assess.data.mayApprove)}
        </p>
      )}
    </div>
  );
}


/** PLC-063..071 live registers (migration 12078): open a decision with the
 *  stored matrix snapshot, record votes, run the graded escalation tick
 *  (a timeout escalates, never approves), register a tolerance deviation
 *  against the frozen baseline and settle it by explicit decision. */
function PlcLifecycleCard() {
  const { t } = useTranslation();
  const decisions = usePlcDecisions();
  const deviations = usePlcDeviations();
  const decisionRows: PlcDecisionRow[] = decisions.data?.items ?? [];
  const deviationRows: PlcDeviationRow[] = deviations.data?.items ?? [];
  void decisionRows; void deviationRows;
  const openDecision = useOpenPlcDecision();
  const vote = useVotePlcDecision();
  const tick = usePlcGovernanceTick();
  const openDeviation = useOpenPlcDeviation();
  const settle = useSettlePlcDeviation();
  const num = (v: string | undefined) => (v === undefined || v === "" ? null : Number(v));
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="plc-lifecycle">
      <h3 className="font-semibold">{t("pmoBaseline.plc_lifecycle_title")}</h3>
      <p className="text-sm text-mute">{t("pmoBaseline.plc_lifecycle_note")}</p>
      <form
        className="grid gap-3 sm:grid-cols-2"
        data-testid="plc-decision-open"
        onSubmit={(e) => {
          const { values, form } = formValues(e);
          openDecision.mutate(
            {
              scope_type: values.scope_type || "gate",
              scope_ref: values.scope_ref,
              decision_type: values.decision_type || "gate_pass",
              title: values.title || "",
              creator_id: values.creator_id,
              executor_id: values.executor_id,
            },
            { onSuccess: () => form.reset() },
          );
        }}
      >
        <label className={labelCls}>{t("pmoBaseline.plc_governance_scope_type")}
          <select name="scope_type" className={inputCls} data-testid="plc-decision-scope-type">
            {["project", "stage", "gate", "wbs_package", "record_type"].map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_governance_scope_ref")}
          <input name="scope_ref" required maxLength={200} className={inputCls} data-testid="plc-decision-scope-ref" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_governance_decision_type")}
          <input name="decision_type" defaultValue="gate_pass" maxLength={200} className={inputCls} data-testid="plc-decision-type" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_lifecycle_decision_title")}
          <input name="title" maxLength={500} className={inputCls} data-testid="plc-decision-title" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_governance_creator")}
          <input name="creator_id" required maxLength={200} className={inputCls} data-testid="plc-decision-creator" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_governance_executor")}
          <input name="executor_id" required maxLength={200} className={inputCls} data-testid="plc-decision-executor" />
        </label>
        <button type="submit" className="btn self-end" data-testid="plc-decision-open-btn">
          {t("pmoBaseline.plc_lifecycle_open_decision")}
        </button>
        <button type="button" className="btn self-end" data-testid="plc-governance-tick"
          onClick={() => tick.mutate({})}>
          {t("pmoBaseline.plc_lifecycle_tick")}
        </button>
      </form>
      <ul className="space-y-2 text-sm" data-testid="plc-decision-list">
        {(decisions.data?.items ?? []).map((d) => (
          <li key={d.id} className="rounded border border-line p-2" data-testid={`plc-decision-${d.id}`}>
            <span className="font-medium">{d.decision_type}</span> · {d.scope_type}/{d.scope_ref} ·{" "}
            <span data-testid={`plc-decision-status-${d.id}`}>{d.status}</span>
            {d.escalation_step ? ` · ${d.escalation_step}` : ""} · {d.accountable_id}
            {(d.status === "open" || d.status === "escalated") && (
              <form
                className="mt-2 flex flex-wrap gap-2"
                data-testid={`plc-vote-${d.id}`}
                onSubmit={(e) => {
                  const { values, form } = formValues(e);
                  vote.mutate(
                    { id: d.id, body: { voter_id: values.voter_id, role: values.role || "approver", vote: values.vote || "approve" } },
                    { onSuccess: () => form.reset() },
                  );
                }}
              >
                <input name="voter_id" required maxLength={200} className={inputCls} placeholder={t("pmoBaseline.plc_lifecycle_voter")} data-testid={`plc-voter-${d.id}`} />
                <input name="role" maxLength={100} className={inputCls} placeholder={t("pmoBaseline.plc_lifecycle_role")} data-testid={`plc-vote-role-${d.id}`} />
                <select name="vote" className={inputCls} data-testid={`plc-vote-kind-${d.id}`}>
                  {["approve", "reject", "abstain", "veto"].map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
                <button type="submit" className="btn" data-testid={`plc-vote-btn-${d.id}`}>{t("pmoBaseline.plc_lifecycle_vote")}</button>
              </form>
            )}
          </li>
        ))}
      </ul>
      <form
        className="grid gap-3 sm:grid-cols-2"
        data-testid="plc-deviation-open"
        onSubmit={(e) => {
          const { values, form } = formValues(e);
          openDeviation.mutate(
            {
              project_ref: values.project_ref,
              stage_code: values.stage_code,
              wbs_package_id: values.wbs_package_id,
              dimension: values.dimension || "cost",
              baseline_version: Number(values.baseline_version || 1),
              baseline_value: num(values.baseline_value),
              planned: Number(values.planned || 0),
              forecast: Number(values.forecast || 0),
              actual: Number(values.actual || 0),
              forecast_deviation: Number(values.forecast_deviation || 0),
              actual_deviation: Number(values.actual_deviation || 0),
              amount: Number(values.amount || 0),
              purpose: values.purpose,
              cause: values.cause,
              impact: values.impact,
              correction: values.correction,
              requester_id: values.requester_id,
            },
            { onSuccess: () => form.reset() },
          );
        }}
      >
        <label className={labelCls}>{t("pmoBaseline.plc_lifecycle_project")}
          <input name="project_ref" required maxLength={200} className={inputCls} data-testid="plc-deviation-project" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_lifecycle_stage")}
          <input name="stage_code" required maxLength={200} className={inputCls} data-testid="plc-deviation-stage" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_lifecycle_wbs")}
          <input name="wbs_package_id" required maxLength={200} className={inputCls} data-testid="plc-deviation-wbs" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_tolerance_dimension")}
          <select name="dimension" className={inputCls} data-testid="plc-deviation-dimension">
            {["time", "cost", "scope", "quality", "benefit", "risk"].map((x) => (
              <option key={x} value={x}>{t(`pmoBaseline.plc_dimension_${x}`)}</option>
            ))}
          </select>
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_lifecycle_baseline_version")}
          <input type="number" name="baseline_version" min={1} required className={inputCls} data-testid="plc-deviation-baseline-version" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_tolerance_baseline")}
          <input type="number" name="baseline_value" step="any" className={inputCls} data-testid="plc-deviation-baseline-value" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_lifecycle_planned")}
          <input type="number" name="planned" step="any" required className={inputCls} data-testid="plc-deviation-planned" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_lifecycle_forecast")}
          <input type="number" name="forecast" step="any" required className={inputCls} data-testid="plc-deviation-forecast" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_lifecycle_actual")}
          <input type="number" name="actual" step="any" required className={inputCls} data-testid="plc-deviation-actual" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_tolerance_forecast")}
          <input type="number" name="forecast_deviation" step="any" required className={inputCls} data-testid="plc-deviation-forecast-dev" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_tolerance_actual")}
          <input type="number" name="actual_deviation" step="any" required className={inputCls} data-testid="plc-deviation-actual-dev" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_lifecycle_amount")}
          <input type="number" name="amount" step="any" required className={inputCls} data-testid="plc-deviation-amount" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_lifecycle_purpose")}
          <input name="purpose" required minLength={3} maxLength={500} className={inputCls} data-testid="plc-deviation-purpose" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_lifecycle_requester")}
          <input name="requester_id" required maxLength={200} className={inputCls} data-testid="plc-deviation-requester" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_lifecycle_cause")}
          <input name="cause" required minLength={3} maxLength={1000} className={inputCls} data-testid="plc-deviation-cause" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_lifecycle_impact")}
          <input name="impact" required minLength={3} maxLength={1000} className={inputCls} data-testid="plc-deviation-impact" />
        </label>
        <label className={labelCls}>{t("pmoBaseline.plc_lifecycle_correction")}
          <input name="correction" required minLength={3} maxLength={1000} className={inputCls} data-testid="plc-deviation-correction" />
        </label>
        <button type="submit" className="btn self-end" data-testid="plc-deviation-open-btn">
          {t("pmoBaseline.plc_lifecycle_register_deviation")}
        </button>
      </form>
      {openDeviation.data && (
        <p className="text-sm" data-testid="plc-deviation-result">
          {t("pmoBaseline.plc_lifecycle_deviation_status")}: {openDeviation.data.deviation.status} ·{" "}
          {t("pmoBaseline.plc_tolerance_may_commit")}: {String(openDeviation.data.may_commit)}
        </p>
      )}
      <ul className="space-y-2 text-sm" data-testid="plc-deviation-list">
        {(deviations.data?.items ?? []).map((d) => (
          <li key={d.id} className="rounded border border-line p-2" data-testid={`plc-deviation-${d.id}`}>
            <span className="font-medium">{d.project_ref}</span> · {d.dimension} ·{" "}
            <span data-testid={`plc-deviation-status-${d.id}`}>{d.status}</span> · {d.verdict} ·{" "}
            {t("pmoBaseline.plc_tolerance_cap")}: {d.cap} {d.unit}
            {(d.status === "escalated" || d.status === "stopped") && (
              <form
                className="mt-2 flex flex-wrap gap-2"
                data-testid={`plc-settle-${d.id}`}
                onSubmit={(e) => {
                  const { values, form } = formValues(e);
                  settle.mutate(
                    { id: d.id, body: { decision: "approved", decider_id: values.decider_id, reason: values.reason } },
                    { onSuccess: () => form.reset() },
                  );
                }}
              >
                <input name="decider_id" required maxLength={200} className={inputCls} placeholder={t("pmoBaseline.plc_lifecycle_decider")} data-testid={`plc-decider-${d.id}`} />
                <input name="reason" required minLength={3} maxLength={1000} className={inputCls} placeholder={t("pmoBaseline.reason")} data-testid={`plc-settle-reason-${d.id}`} />
                <button type="submit" className="btn" data-testid={`plc-settle-btn-${d.id}`}>{t("pmoBaseline.plc_lifecycle_settle")}</button>
              </form>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Settings > Data > Baseline and measurement (PMO bundle J-3, migrations 9680-9686). A System Admin
 * page for one on-prem installation: the chosen baseline writer with a cut-off date (draft seeded
 * from the latest approved version or from the proposal, approved with a cut-off, superseding the
 * previous approved version), planned-cost saving and cost matching, earned value that is only
 * declared valid with an approved baseline and a matching (otherwise 'unavailable' with reasons,
 * never a misleading zero), financial periods separate from ERP, the timesheet actuals feed, and
 * one shared scenario identity between funding scenarios and capacity/schedule simulation. Writes
 * need a reason and are audited; approve, match-costs and period-close additionally need a fresh
 * step-up (the API answers 401 step_up_required). Nothing here caps projects: the rollup takes any
 * number of project ids.
 */

/** Budget, reserve drawdown and unified governance layer (initiation):
 *  assess writes nothing; create/drawdown are audited server doors. */
function PlcBudgetCard() {
  const { t } = useTranslation();
  const budgets = usePlcBudgets();
  const assess = useAssessPlcBudget();
  const create = useCreatePlcBudget();
  const drawdown = usePlcReserveDrawdown();
  const resolveLayer = useResolvePlcGovernanceLayer();
  const rows: PlcBudgetRow[] = (budgets.data?.items ?? []).map((x) => x.budget);
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="plc-budget">
      <h3 className="font-semibold">{t("pmoBaseline.budget_title", "Budget and reserves")}</h3>
      <ul className="space-y-1 text-sm" data-testid="plc-budget-rows">
        {rows.map((b) => (
          <li key={b.id}>
            {b.project_ref} · {b.currency} · {b.base_estimate} + {b.contingency_reserve} + {b.management_reserve}
            {" "}· {b.funding_source}: {b.funding_amount}
            <button type="button" className="btn ms-2" data-testid={`plc-drawdown-${b.id}`}
              disabled={drawdown.isPending}
              onClick={() => drawdown.mutate({ id: b.id, body: { reserve: "contingency", amount: 0, reason: "drawdown from settings" } })}>
              {t("pmoBaseline.drawdown", "Draw down")}
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="plc-budget-assess" disabled={assess.isPending}
          onClick={() => assess.mutate({ base_estimate: 0, contingency_reserve: 0, management_reserve: 0 })}>
          {t("pmoBaseline.budget_assess", "Assess budget")}
        </button>
        <button type="button" className="btn" data-testid="plc-budget-create" disabled={create.isPending}
          onClick={() => create.mutate({ reason: "create from settings" })}>
          {t("pmoBaseline.budget_create", "Create budget")}
        </button>
        <button type="button" className="btn" data-testid="plc-layer-resolve" disabled={resolveLayer.isPending}
          onClick={() => resolveLayer.mutate({})}>
          {t("pmoBaseline.layer_resolve", "Resolve governance layer")}
        </button>
      </div>
      {assess.data && <pre data-testid="plc-budget-assessment">{JSON.stringify(assess.data, null, 2)}</pre>}
      {resolveLayer.data && <pre data-testid="plc-layer-result">{JSON.stringify(resolveLayer.data, null, 2)}</pre>}
    </div>
  );
}

export function PmoBaselineSettings() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "ar" ? "ar" : "en";
  const q = usePmoBaselineStatus();
  const versionsQ = usePmoBaselineVersions();
  const periodsQ = usePmoFinancialPeriods();
  const scenariosQ = usePmoScenarios();
  const countersQ = usePmoBaselineCounters();
  const [siteId, setSiteId] = useState("");
  const [matchDate, setMatchDate] = useState("");
  const [matchCurrency, setMatchCurrency] = useState("LYD");
  const [versionId, setVersionId] = useState("");
  const [scenarioId, setScenarioId] = useState("");
  const [periodId, setPeriodId] = useState("");
  const evmQ = usePmoEvmStatus(siteId);
  const availQ = usePmoEvmAvailability(siteId);
  const progressQ = usePmoTaskProgress(siteId);
  const actualsQ = usePmoActualsSummary(siteId);
  const periodMatchQ = useMatchPmoFinancialPeriod(matchDate, matchCurrency);
  const versionQ = usePmoBaselineVersion(versionId);
  const scenarioQ = usePmoScenario(scenarioId);
  const createDraft = useCreatePmoBaselineDraft();
  const saveEntry = useSavePmoBaselineEntry(versionId);
  const approve = useApprovePmoBaselineVersion(versionId);
  const saveCost = useSavePmoBaselineCost(versionId);
  const matchCosts = useMatchPmoBaselineCosts(versionId);
  const savePeriod = useSavePmoFinancialPeriod();
  const closePeriod = useClosePmoFinancialPeriod(periodId);
  const saveRate = useSavePmoPersonRate();
  const createScenario = useCreatePmoScenario();
  const linkScenario = useLinkPmoScenario(scenarioId);
  const setScenarioStatus = useSetPmoScenarioStatus(scenarioId);
  const rollup = usePmoBaselineRollup();

  if (!q.data) return <QueryFallback queries={[q]} testid="pmo-baseline-loading" />;
  const s = q.data;
  const refresh = () => {
    void q.refetch();
    void versionsQ.refetch();
    void periodsQ.refetch();
    void scenariosQ.refetch();
    if (siteId) {
      void evmQ.refetch();
      void availQ.refetch();
      void progressQ.refetch();
      void actualsQ.refetch();
    }
  };
  const chip = (value: string) => (
    <span className={`chip ${TONE[value] ?? "bg-card2 text-mute"}`}>{t(`pmoBaseline.st_${value}`, value)}</span>
  );
  const reasonField = (name = "reason") => (
    <label className={labelCls}>
      {t("pmoBaseline.reason")}
      <input name={name} required minLength={3} maxLength={500} className={inputCls} placeholder={t("pmoBaseline.reason_ph")} />
    </label>
  );
  const money = (v: number | null) => (v === null ? "—" : v.toLocaleString(lang === "ar" ? "ar" : "en"));

  return (
    <section className="card space-y-4 p-4" data-testid="page-pmo-baseline">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-bold">{t("pmoBaseline.title")}</h2>
          <p className="text-sm text-mute">{t("pmoBaseline.note")}</p>
        </div>
        <button type="button" className="btn gap-1" data-testid="pmo-refresh" aria-label={t("pmoBaseline.refresh")} onClick={refresh}>
          <RefreshCw size={15} aria-hidden />
          {t("pmoBaseline.refresh")}
        </button>
      </div>

      <PmiUncertaintyCard />
      {countersQ.data && (
        <p className="text-sm text-mute" data-testid="pmo-counters-live">
          {t("pmoBaseline.counters_title")}: {JSON.stringify(countersQ.data)}
        </p>
      )}
      {versionId && versionQ.data && (
        <p className="text-sm text-mute" data-testid="pmo-version-detail">{versionQ.data.id} · {versionQ.data.status}</p>
      )}
      {scenarioId && scenarioQ.data && (
        <p className="text-sm text-mute" data-testid="pmo-scenario-detail">{scenarioQ.data.id} · {scenarioQ.data.status}</p>
      )}
      <div className="space-y-3 rounded-md border border-line p-3" data-testid="pmo-counters">
        <h3 className="font-semibold">{t("pmoBaseline.counters_title")}</h3>
        <p className="text-sm">
          {t("pmoBaseline.versions")}: {s.counters.versions.total} · {t("pmoBaseline.sites_with_baseline")}: {s.counters.sites_with_approved_baseline} ·{" "}
          {t("pmoBaseline.cost_matches")}: {s.counters.cost_matches} · {t("pmoBaseline.periods_open")}: {s.counters.periods.open} ·{" "}
          {t("pmoBaseline.scenarios_total")}: {s.counters.scenarios.total} · {t("pmoBaseline.person_rates")}: {s.counters.person_rates}
        </p>
        <p className="text-sm text-mute">{s.can_write ? t("pmoBaseline.can_write") : t("pmoBaseline.read_only")}</p>
        <p className="text-sm text-mute">{t("pmoBaseline.settings_note")}</p>
        <ul className="space-y-1 text-sm">
          {s.pmo_baseline_settings.items.map((it) => (
            <li key={it.key} data-testid={`pmo-setting-${it.key}`}>
              <span className="font-mono text-xs" dir="ltr">{it.key}</span> = {String(it.value)}
              {it.description && <span className="text-mute"> · {it.description}</span>}
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-3 rounded-md border border-line p-3" data-testid="pmo-versions">
        <h3 className="font-semibold">{t("pmoBaseline.versions_title")}</h3>
        {versionsQ.data && versionsQ.data.versions.length > 0 && (
          <ul className="space-y-1 text-sm">
            {versionsQ.data.versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-2" data-testid={`pmo-version-${v.id}`}>
                <span className="font-mono text-xs" dir="ltr">v{v.version}</span>
                <span className="font-semibold">{v.label}</span>
                {chip(v.status)}
                {v.cut_off_date && <span>{t("pmoBaseline.cut_off")}: {v.cut_off_date}</span>}
                {v.approved_at && <span>{fmtDateTime(v.approved_at, lang)}</span>}
                <button type="button" className="btn px-2 py-1 text-xs" onClick={() => setVersionId(v.id)}>{t("pmoBaseline.select")}</button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            createDraft.mutate(
              {
                label: values.label,
                reason: values.reason,
                cut_off_date: values.cut_off_date || null,
                project_id: values.project_id || null,
                seed: values.seed === "proposal" ? "proposal" : "latest_approved",
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("pmoBaseline.label")}<input name="label" required maxLength={200} className={inputCls} placeholder={t("pmoBaseline.label_ph")} /></label>
          <label className={labelCls}>{t("pmoBaseline.cut_off")}<input name="cut_off_date" type="date" className={inputCls} /></label>
          <label className={labelCls}>{t("pmoBaseline.project_id")}<input name="project_id" className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("pmoBaseline.seed")}
            <select name="seed" className={inputCls} defaultValue="latest_approved">
              <option value="latest_approved">{t("pmoBaseline.seed_latest")}</option>
              <option value="proposal">{t("pmoBaseline.seed_proposal")}</option>
            </select>
          </label>
          {reasonField()}
          <button type="submit" className="btn self-end" data-testid="pmo-create-draft">{t("pmoBaseline.create_draft")}</button>
        </form>
        <label className={labelCls}>{t("pmoBaseline.version_id")}
          <input value={versionId} onChange={(e) => setVersionId(e.target.value)} className={inputCls} dir="ltr" />
        </label>
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            saveEntry.mutate(
              {
                site_id: values.site_id,
                milestone_code: values.milestone_code as "MS1" | "MS2" | "MS3" | "MS4" | "MS5" | "MS6" | "MS7" | "MS8" | "MS9" | "MS10",
                baseline_date: values.baseline_date || null,
                reason: values.reason,
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("pmoBaseline.site_id")}<input name="site_id" required className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("pmoBaseline.milestone")}
            <select name="milestone_code" className={inputCls} defaultValue="MS1">
              {["MS1", "MS2", "MS3", "MS4", "MS5", "MS6", "MS7", "MS8", "MS9", "MS10"].map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </label>
          <label className={labelCls}>{t("pmoBaseline.baseline_date")}<input name="baseline_date" type="date" className={inputCls} /></label>
          {reasonField()}
          <button type="submit" className="btn self-end" data-testid="pmo-save-entry">{t("pmoBaseline.save_entry")}</button>
        </form>
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            approve.mutate(
              { reason: values.reason, cut_off_date: values.cut_off_date || null },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("pmoBaseline.cut_off")}<input name="cut_off_date" type="date" className={inputCls} /></label>
          {reasonField()}
          <button type="submit" className="btn self-end" data-testid="pmo-approve">{t("pmoBaseline.approve")}</button>
        </form>
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            saveCost.mutate(
              {
                site_id: values.site_id,
                currency: values.currency,
                planned_cost: Number(values.planned_cost),
                reason: values.reason,
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("pmoBaseline.site_id")}<input name="site_id" required className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("pmoBaseline.currency")}<input name="currency" required maxLength={3} defaultValue="LYD" className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("pmoBaseline.planned_cost")}<input name="planned_cost" type="number" min={0} step="0.01" required className={inputCls} /></label>
          {reasonField()}
          <button type="submit" className="btn self-end" data-testid="pmo-save-cost">{t("pmoBaseline.save_cost")}</button>
        </form>
        <form
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            matchCosts.mutate({ reason: values.reason }, { onSuccess: () => form.reset() });
          }}
        >
          <div className="grid gap-2 sm:grid-cols-2">
            {reasonField()}
            <button type="submit" className="btn self-end" data-testid="pmo-match">{t("pmoBaseline.match_costs")}</button>
          </div>
        </form>
      </div>

      <div className="space-y-3 rounded-md border border-line p-3" data-testid="pmo-evm">
        <h3 className="font-semibold">{t("pmoBaseline.evm_title")}</h3>
        <label className={labelCls}>{t("pmoBaseline.site_id")}
          <input value={siteId} onChange={(e) => setSiteId(e.target.value)} className={inputCls} dir="ltr" placeholder={t("pmoBaseline.site_id_ph")} />
        </label>
        {evmQ.data && (
          <div className="space-y-1 text-sm" data-testid="pmo-evm-status">
            <p>{t("pmoBaseline.evm_status")}: {chip(evmQ.data.status)}</p>
            {evmQ.data.reasons.length > 0 && <p>{t("pmoBaseline.reasons")}: {evmQ.data.reasons.join(", ")}</p>}
            <p>
              {t("pmoBaseline.planned")}: {money(evmQ.data.planned)} · {t("pmoBaseline.earned")}: {money(evmQ.data.earned)} ·{" "}
              {t("pmoBaseline.actual")}: {money(evmQ.data.actual)} · {t("pmoBaseline.progress")}: {evmQ.data.progress_pct ?? "—"}%
            </p>
            <p>
              CPI: {evmQ.data.cpi ?? "—"} · SPI: {evmQ.data.spi ?? "—"} · EAC: {money(evmQ.data.eac)} · VAC: {money(evmQ.data.vac)} ·{" "}
              {t("pmoBaseline.as_of")}: {evmQ.data.as_of}
            </p>
          </div>
        )}
        {availQ.data && (
          <p className="text-sm" data-testid="pmo-evm-availability">
            {t("pmoBaseline.availability_title")}: {availQ.data.available ? t("pmoBaseline.st_valid") : t("pmoBaseline.st_unavailable")}
            {availQ.data.reasons.length > 0 && <> · {availQ.data.reasons.join(", ")}</>}
          </p>
        )}
        {progressQ.data && (
          <p className="text-sm" data-testid="pmo-progress">
            {t("pmoBaseline.progress_title")}: {progressQ.data.progress_pct ?? "—"}% · {t("pmoBaseline.tasks_total")}: {progressQ.data.total} ·{" "}
            {t("pmoBaseline.tasks_done")}: {progressQ.data.done}
          </p>
        )}
        {actualsQ.data && (
          <div className="space-y-1 text-sm" data-testid="pmo-actuals">
            <p>
              {t("pmoBaseline.actuals_title")}: {t("pmoBaseline.hours_total")}: {actualsQ.data.hours_total} ·{" "}
              {t("pmoBaseline.hours_without_rate")}: {actualsQ.data.hours_without_rate} ·{" "}
              {t("pmoBaseline.cost_available")}: {actualsQ.data.cost_available ? t("pmoBaseline.yes") : t("pmoBaseline.no")}
            </p>
            <p>
              {actualsQ.data.labour_by_currency.map((l) => `${l.currency}: ${l.hours}h / ${money(l.cost)}`).join(" · ")}
            </p>
          </div>
        )}
      </div>

      <div className="space-y-3 rounded-md border border-line p-3" data-testid="pmo-periods">
        <h3 className="font-semibold">{t("pmoBaseline.periods_title")}</h3>
        {periodsQ.data && periodsQ.data.periods.length > 0 && (
          <ul className="space-y-1 text-sm">
            {periodsQ.data.periods.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2" data-testid={`pmo-period-${p.id}`}>
                <span className="font-mono text-xs" dir="ltr">{p.code}</span>
                <span className="font-semibold">{p.label}</span>
                {chip(p.status)}
                <span>{p.start_date} → {p.end_date} · {p.currency}</span>
                <button type="button" className="btn px-2 py-1 text-xs" onClick={() => setPeriodId(p.id)}>{t("pmoBaseline.select")}</button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            savePeriod.mutate(
              {
                code: values.code,
                label: values.label,
                start_date: values.start_date,
                end_date: values.end_date,
                currency: values.currency,
                reason: values.reason,
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("pmoBaseline.code")}<input name="code" required maxLength={40} className={inputCls} dir="ltr" placeholder={t("pmoBaseline.code_ph")} /></label>
          <label className={labelCls}>{t("pmoBaseline.label")}<input name="label" required maxLength={200} className={inputCls} /></label>
          <label className={labelCls}>{t("pmoBaseline.start_date")}<input name="start_date" type="date" required className={inputCls} /></label>
          <label className={labelCls}>{t("pmoBaseline.end_date")}<input name="end_date" type="date" required className={inputCls} /></label>
          <label className={labelCls}>{t("pmoBaseline.currency")}<input name="currency" required maxLength={3} defaultValue="LYD" className={inputCls} dir="ltr" /></label>
          {reasonField()}
          <button type="submit" className="btn self-end" data-testid="pmo-create-period">{t("pmoBaseline.create_period")}</button>
        </form>
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            closePeriod.mutate({ reason: values.reason }, { onSuccess: () => form.reset() });
          }}
        >
          <label className={labelCls}>{t("pmoBaseline.period_id")}
            <input value={periodId} onChange={(e) => setPeriodId(e.target.value)} className={inputCls} dir="ltr" />
          </label>
          {reasonField()}
          <button type="submit" className="btn self-end" data-testid="pmo-close-period">{t("pmoBaseline.close_period")}</button>
        </form>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className={labelCls}>{t("pmoBaseline.match_date")}<input type="date" value={matchDate} onChange={(e) => setMatchDate(e.target.value)} className={inputCls} /></label>
          <label className={labelCls}>{t("pmoBaseline.currency")}<input value={matchCurrency} onChange={(e) => setMatchCurrency(e.target.value)} maxLength={3} className={inputCls} dir="ltr" /></label>
        </div>
        {periodMatchQ.data && (
          <p className="text-sm" data-testid="pmo-period-match">
            {periodMatchQ.data.period ? `${t("pmoBaseline.matched_period")}: ${periodMatchQ.data.period.code}` : t("pmoBaseline.no_period")}
          </p>
        )}
      </div>

      <div className="space-y-3 rounded-md border border-line p-3" data-testid="pmo-rates">
        <h3 className="font-semibold">{t("pmoBaseline.rates_title")}</h3>
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            saveRate.mutate(
              {
                person_id: values.person_id,
                hourly_rate: Number(values.hourly_rate),
                currency: values.currency,
                reason: values.reason,
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("pmoBaseline.person_id")}<input name="person_id" required className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("pmoBaseline.hourly_rate")}<input name="hourly_rate" type="number" min={0} max={100000} step="0.01" required className={inputCls} /></label>
          <label className={labelCls}>{t("pmoBaseline.currency")}<input name="currency" required maxLength={3} defaultValue="LYD" className={inputCls} dir="ltr" /></label>
          {reasonField()}
          <button type="submit" className="btn self-end" data-testid="pmo-save-rate">{t("pmoBaseline.save_rate")}</button>
        </form>
      </div>

      <div className="space-y-3 rounded-md border border-line p-3" data-testid="pmo-scenarios">
        <h3 className="font-semibold">{t("pmoBaseline.scenarios_title")}</h3>
        {scenariosQ.data && scenariosQ.data.scenarios.length > 0 && (
          <ul className="space-y-1 text-sm">
            {scenariosQ.data.scenarios.map((sc) => (
              <li key={sc.id} className="flex flex-wrap items-center gap-2" data-testid={`pmo-scenario-${sc.id}`}>
                <span className="font-mono text-xs" dir="ltr">{sc.code}</span>
                <span className="font-semibold">{sc.label}</span>
                {chip(sc.status)}
                <span>{t(`pmoBaseline.kind_${sc.kind}`)}</span>
                <span>{t("pmoBaseline.refs")}: {sc.refs.length}</span>
                <button type="button" className="btn px-2 py-1 text-xs" onClick={() => setScenarioId(sc.id)}>{t("pmoBaseline.select")}</button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            createScenario.mutate(
              {
                code: values.code,
                kind: values.kind as "funding" | "capacity" | "schedule" | "combined" | "monte_carlo",
                label: values.label,
                reason: values.reason,
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("pmoBaseline.code")}<input name="code" required maxLength={40} className={inputCls} dir="ltr" placeholder={t("pmoBaseline.code_ph")} /></label>
          <label className={labelCls}>{t("pmoBaseline.kind")}
            <select name="kind" className={inputCls} defaultValue="combined">
              {(["funding", "capacity", "schedule", "combined", "monte_carlo"] as const).map((k) => (
                <option key={k} value={k}>{t(`pmoBaseline.kind_${k}`)}</option>
              ))}
            </select>
          </label>
          <label className={labelCls}>{t("pmoBaseline.label")}<input name="label" required maxLength={200} className={inputCls} /></label>
          {reasonField()}
          <button type="submit" className="btn self-end" data-testid="pmo-create-scenario">{t("pmoBaseline.create_scenario")}</button>
        </form>
        <label className={labelCls}>{t("pmoBaseline.scenario_id")}
          <input value={scenarioId} onChange={(e) => setScenarioId(e.target.value)} className={inputCls} dir="ltr" />
        </label>
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            linkScenario.mutate(
              {
                source_kind: values.source_kind as "funding" | "capacity" | "schedule" | "simulation" | "monte_carlo" | "portfolio" | "roadmap",
                source_id: values.source_id,
                reason: values.reason,
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("pmoBaseline.source_kind")}
            <select name="source_kind" className={inputCls} defaultValue="funding">
              {(["funding", "capacity", "schedule", "simulation", "monte_carlo", "portfolio", "roadmap"] as const).map((k) => (
                <option key={k} value={k}>{t(`pmoBaseline.source_${k}`)}</option>
              ))}
            </select>
          </label>
          <label className={labelCls}>{t("pmoBaseline.source_id")}<input name="source_id" required maxLength={200} className={inputCls} dir="ltr" /></label>
          {reasonField()}
          <button type="submit" className="btn self-end" data-testid="pmo-link-scenario">{t("pmoBaseline.link")}</button>
        </form>
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            setScenarioStatus.mutate(
              { status: values.status as "draft" | "active" | "archived", reason: values.reason },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("pmoBaseline.status")}
            <select name="status" className={inputCls} defaultValue="active">
              <option value="active">{t("pmoBaseline.st_active")}</option>
              <option value="archived">{t("pmoBaseline.st_archived")}</option>
            </select>
          </label>
          {reasonField()}
          <button type="submit" className="btn self-end" data-testid="pmo-set-scenario-status">{t("pmoBaseline.set_status")}</button>
        </form>
      </div>

      <EvmSettingsCard />
      <PlcToleranceCard />
      <PlcGovernanceCard />
      <PlcLifecycleCard />
      <PlcBudgetCard />

      <div className="space-y-3 rounded-md border border-line p-3" data-testid="pmo-rollup">
        <h3 className="font-semibold">{t("pmoBaseline.rollup_title")}</h3>
        <p className="text-sm text-mute">{t("pmoBaseline.rollup_note")}</p>
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            const ids = values.project_ids.split(",").map((x) => x.trim()).filter(Boolean);
            rollup.mutate(
              { project_ids: ids.length > 0 ? ids : null },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("pmoBaseline.project_ids")}<input name="project_ids" className={inputCls} dir="ltr" placeholder={t("pmoBaseline.project_ids_ph")} /></label>
          <button type="submit" className="btn self-end" data-testid="pmo-rollup-submit">{t("pmoBaseline.rollup")}</button>
        </form>
        {rollup.data && (
          <div className="space-y-1 text-sm" data-testid="pmo-rollup-result">
            <p>{rollup.data.j1_pending ? t("pmoBaseline.j1_pending") : t("pmoBaseline.j1_ready")}</p>
            <ul className="space-y-1">
              {rollup.data.projects.map((p) => (
                <li key={p.project_id ?? "null"}>
                  {p.project_id ?? "—"} · {t("pmoBaseline.versions")}: {p.versions} · {t("pmoBaseline.sites")}: {p.sites} ·{" "}
                  {t("pmoBaseline.evm_valid")}: {p.evm_valid} · {t("pmoBaseline.evm_unavailable")}: {p.evm_unavailable}
                </li>
              ))}
            </ul>
            <p>
              {t("pmoBaseline.totals")}: {t("pmoBaseline.sites")}: {rollup.data.totals.sites} ·{" "}
              {t("pmoBaseline.evm_valid")}: {rollup.data.totals.evm_valid} · {t("pmoBaseline.evm_unavailable")}: {rollup.data.totals.evm_unavailable}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
