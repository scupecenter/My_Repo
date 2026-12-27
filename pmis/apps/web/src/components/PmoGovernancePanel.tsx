import { useTranslation } from "react-i18next";
import { useGovernanceDecide, useGovernanceSection, useGovernanceSettings, useGovernanceSettingsSave } from "@/api/pmoGovernance";

/**
 * PMO governance and value panel (11720): business-case appraisal (ROI/NPV/IRR/
 * payback/cost of delay), readiness gate, gate assurance coverage, decision
 * register analytics, workforce gaps, goals alignment and dynamic
 * reprioritization proposals awaiting a human decision. Off by default; while
 * off only the settings form shows and no section is queried.
 */
export function PmoGovernancePanel() {
  const { t } = useTranslation();
  const settings = useGovernanceSettings();
  const saveSettings = useGovernanceSettingsSave();
  const decide = useGovernanceDecide();
  const on = settings.data?.settings?.enabled === true;
  const cases = useGovernanceSection("business-cases", on);
  const readiness = useGovernanceSection("readiness", on);
  const assurance = useGovernanceSection("gate-assurance", on);
  const decisions = useGovernanceSection("decisions", on);
  const workforce = useGovernanceSection("workforce", on);
  const goals = useGovernanceSection("goals-alignment", on);
  const reprioritization = useGovernanceSection("reprioritization", on);
  if (!settings.data) return null;
  const s = settings.data.settings;
  const num = (name: string, label: string, value: number | undefined) => (
    <label className="block text-sm">{label}
      <input type="number" name={name} defaultValue={value} step="any" className="input mt-1 block w-full" data-testid={`pmo-gov-${name}`} />
    </label>);
  const section = (title: string, testid: string, body: React.ReactNode) => (
    <div className="border-t border-line pt-3" data-testid={testid}><h3 className="mb-2 text-sm font-semibold">{title}</h3>{body}</div>);
  return (
    <section className="card space-y-4 p-4" data-testid="pmo-governance-panel">
      <div><h2 className="font-bold">{t("pmoGovernance.title")}</h2><p className="text-sm text-mute">{t("pmoGovernance.note")}</p></div>
      <form className="grid gap-3 sm:grid-cols-3" data-testid="pmo-governance-settings"
        onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget);
          const v = Object.fromEntries([...fd.entries()].map(([k, val]) => [k, String(val)]));
          saveSettings.mutate({ version: settings.data!.version, body: {
            reason: v.reason, enabled: "enabled" in v, discount_rate_pct: Number(v.discount_rate_pct),
            cost_of_delay_per_week_pct: Number(v.cost_of_delay_per_week_pct), readiness_require_all: "readiness_require_all" in v,
            workforce: { horizon_periods: Math.trunc(Number(v.horizon_periods)), target_utilisation_pct: Number(v.target_utilisation_pct),
              overload_pct: Number(v.overload_pct), contractor_share_cap_pct: Number(v.contractor_share_cap_pct),
              succession_cover_min: Math.trunc(Number(v.succession_cover_min)) },
            reprioritization: { require_human_approval: "require_human_approval" in v, min_score_delta: Number(v.min_score_delta) },
            business_case: { leakage_warn_pct: Number(v.leakage_warn_pct), pir_due_days: Math.trunc(Number(v.pir_due_days)) },
            authority_matrix: JSON.parse(v.authority_matrix || "{\"enabled\":false,\"rows\":[]}") } }); }}>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={s.enabled} data-testid="pmo-gov-enabled" />{t("pmoGovernance.enabled")}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="readiness_require_all" defaultChecked={s.readiness_require_all} />{t("pmoGovernance.readiness_require_all")}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="require_human_approval" defaultChecked={s.reprioritization?.require_human_approval} />{t("pmoGovernance.require_human_approval")}</label>
        {num("discount_rate_pct", t("pmoGovernance.discount_rate"), s.discount_rate_pct)}
        {num("cost_of_delay_per_week_pct", t("pmoGovernance.cost_of_delay_rate"), s.cost_of_delay_per_week_pct)}
        {num("horizon_periods", t("pmoGovernance.horizon"), s.workforce?.horizon_periods)}
        {num("target_utilisation_pct", t("pmoGovernance.target_utilisation"), s.workforce?.target_utilisation_pct)}
        {num("overload_pct", t("pmoGovernance.overload"), s.workforce?.overload_pct)}
        {num("contractor_share_cap_pct", t("pmoGovernance.contractor_cap"), s.workforce?.contractor_share_cap_pct)}
        {num("succession_cover_min", t("pmoGovernance.succession_cover"), s.workforce?.succession_cover_min)}
        {num("min_score_delta", t("pmoGovernance.min_score_delta"), s.reprioritization?.min_score_delta)}
        {num("leakage_warn_pct", t("pmoGovernance.leakage_warn"), s.business_case?.leakage_warn_pct)}
        {num("pir_due_days", t("pmoGovernance.pir_due_days"), s.business_case?.pir_due_days)}
        <label className="block text-sm sm:col-span-3">{t("pmoGovernance.authority_matrix")}
          <textarea name="authority_matrix" dir="ltr" rows={8} className="input mt-1 block w-full font-mono text-xs"
            data-testid="pmo-gov-authority-matrix"
            defaultValue={JSON.stringify(s.authority_matrix ?? { enabled: false, rows: [] }, null, 2)} /></label>
        <label className="block text-sm">{t("pmoGovernance.reason")}
          <input name="reason" required minLength={3} className="input mt-1 block w-full" data-testid="pmo-gov-reason" /></label>
        <button type="submit" className="btn btn-accent self-end" data-testid="pmo-gov-save" disabled={saveSettings.isPending}>{t("pmoGovernance.save")}</button>
      </form>
      {on && (<>
        {section(t("pmoGovernance.business_cases"), "pmo-gov-cases", (
          <ul className="space-y-1 text-sm">{(cases.data?.items ?? []).map((b) => (
            <li key={b.id}>{b.code} · {b.title_en} · NPV {b.appraisal.npv} · IRR {b.appraisal.irr_pct ?? "—"}% · ROI {b.appraisal.roi_pct ?? "—"}%
              · {t("pmoGovernance.payback")} {b.appraisal.payback_periods ?? "—"} · {t("pmoGovernance.leakage")} {b.health.benefits_leakage_pct ?? "—"}%
              · PIR {b.health.pir_status}</li>))}</ul>))}
        {section(t("pmoGovernance.readiness"), "pmo-gov-readiness", (
          <ul className="space-y-1 text-sm">{(readiness.data?.items ?? []).map((r) => (
            <li key={r.id}>{r.subject_key} · {r.gate.complete_pct}% · {r.gate.on_air_allowed ? t("pmoGovernance.on_air_allowed") : `${t("pmoGovernance.missing")}: ${r.gate.missing.join(", ")}`}</li>))}</ul>))}
        {section(t("pmoGovernance.gate_assurance"), "pmo-gov-assurance", (
          <p className="text-sm">{t("pmoGovernance.coverage")}: {assurance.data?.coverage?.coverage_pct ?? "—"}%
            ({assurance.data?.coverage?.assured ?? 0}/{assurance.data?.coverage?.total ?? 0})</p>))}
        {section(t("pmoGovernance.decisions"), "pmo-gov-decisions", (
          <p className="text-sm">{t("pmoGovernance.pass_rate")}: {decisions.data?.analytics?.pass_rate_pct ?? "—"}%
            · {t("pmoGovernance.evidence_pack")}: {decisions.data?.evidence_pack?.completeness_pct ?? "—"}%</p>))}
        {section(t("pmoGovernance.workforce"), "pmo-gov-workforce", (
          <ul className="space-y-1 text-sm">{(workforce.data?.items ?? []).map((w) => (
            <li key={`${w.scenario}-${w.skill}-${w.period}`}>{w.skill} {w.period} · {t("pmoGovernance.gap")} {w.gap_fte} FTE · {w.status}
              {w.skill_gap ? ` · ${t("pmoGovernance.skill_gap")} ${w.skill_gap}` : ""}{w.succession_gap ? ` · ${t("pmoGovernance.succession_gap")} ${w.succession_gap}` : ""}</li>))}</ul>))}
        {section(t("pmoGovernance.goals"), "pmo-gov-goals", (
          <ul className="space-y-1 text-sm">{(goals.data?.items ?? []).map((g) => (
            <li key={g.goal_id}>{g.title_en} · {t("pmoGovernance.alignment")} {g.alignment.score}
              {g.alignment.gaps.length ? ` · ${t("pmoGovernance.missing")}: ${g.alignment.gaps.join(", ")}` : ""}</li>))}</ul>))}
        {section(t("pmoGovernance.reprioritization"), "pmo-gov-reprioritization", (
          <ul className="space-y-2 text-sm">{(reprioritization.data?.items ?? []).map((r) => (
            <li key={r.id}>{r.trigger_kind} · {r.status} · {(r.proposal?.proposals ?? []).filter((p) => p.material)
              .map((p) => `${p.project_key} ${p.from_rank}→${p.to_rank}`).join(", ")}
              {r.status === "proposed" && (<span className="ms-2 inline-flex gap-1">
                <button type="button" className="btn" data-testid={`pmo-gov-approve-${r.id}`}
                  onClick={() => decide.mutate({ id: r.id, body: { decision: "approved", reason: "Human approval in PMO governance panel" } })}>{t("pmoGovernance.approve")}</button>
                <button type="button" className="btn" data-testid={`pmo-gov-reject-${r.id}`}
                  onClick={() => decide.mutate({ id: r.id, body: { decision: "rejected", reason: "Human rejection in PMO governance panel" } })}>{t("pmoGovernance.reject")}</button>
              </span>)}</li>))}</ul>))}
      </>)}
    </section>
  );
}
