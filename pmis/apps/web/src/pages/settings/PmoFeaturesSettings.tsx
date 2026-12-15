import { useState } from "react";
import { useTranslation } from "react-i18next";
import { QueryFallback } from "@/components/States";
import {
  useCreatePmoProgramme,
  usePmoFeaturesRefs,
  usePmoFeaturesSettings,
  usePmoGovernanceSettings,
  usePmoProgrammes,
  useSavePmoGovernanceSettings,
  useSavePmoFeaturesSettings,
  type PmoFeaturesSettingsPutInput,
} from "@/api/pmoFeatures";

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

const BOOLS: { section: string; field: string; key: string }[] = [
  { section: "programmes", field: "enabled", key: "toggle_programmes_enabled" },
  { section: "programmes", field: "rollup_enabled", key: "toggle_programmes_rollup_enabled" },
  { section: "programmes", field: "require_sponsor_on_active", key: "toggle_programmes_require_sponsor_on_active" },
  { section: "programmes", field: "require_benefits_owner_on_close", key: "toggle_programmes_require_benefits_owner_on_close" },
  { section: "dependencies", field: "board_enabled", key: "toggle_dependencies_board_enabled" },
  { section: "change_control", field: "require_ccb_decision", key: "toggle_change_control_require_ccb_decision" },
  { section: "change_control", field: "enforcement_enabled", key: "toggle_change_control_enforcement_enabled" },
  { section: "change_control", field: "plc_change_enabled", key: "toggle_change_control_plc_change_enabled" },
  { section: "change_control", field: "plc_kill_switch", key: "toggle_change_control_plc_kill_switch" },
  { section: "monte_carlo", field: "enabled", key: "toggle_monte_carlo_enabled" },
  { section: "optimization", field: "enabled", key: "toggle_optimization_enabled" },
  { section: "capacity", field: "heatmap_enabled", key: "toggle_capacity_heatmap_enabled" },
  { section: "ai", field: "forecast_enabled", key: "toggle_ai_forecast_enabled" },
  { section: "ai", field: "assistant_enabled", key: "toggle_ai_assistant_enabled" },
  { section: "stakeholders", field: "enabled", key: "toggle_stakeholders_enabled" },
  { section: "audit", field: "packages_enabled", key: "toggle_audit_packages_enabled" },
  { section: "roadmap", field: "enabled", key: "toggle_roadmap_enabled" },
  { section: "lessons", field: "mandatory_at_gate", key: "toggle_lessons_mandatory_at_gate" },
  { section: "lessons", field: "mandatory_at_closure", key: "toggle_lessons_mandatory_at_closure" },
  { section: "lessons", field: "auto_suggest_enabled", key: "toggle_lessons_auto_suggest_enabled" },
  { section: "benefits", field: "rollup_enabled", key: "toggle_benefits_rollup_enabled" },
  { section: "comments", field: "enabled", key: "toggle_comments_enabled" },
  { section: "documents", field: "controlled_enabled", key: "toggle_documents_controlled_enabled" },
  { section: "portal", field: "enabled", key: "toggle_portal_enabled" },
];

const NUMS: { section: string; field: string; key: string }[] = [
  { section: "monte_carlo", field: "iterations", key: "monte_carlo_iterations" },
  { section: "monte_carlo", field: "confidence_pct", key: "monte_carlo_confidence" },
  { section: "capacity", field: "forecast_horizon_weeks", key: "capacity_forecast_horizon" },
];


function GovernanceSettingsCard() {
  const { t } = useTranslation();
  const q = usePmoGovernanceSettings();
  const save = useSavePmoGovernanceSettings();
  if (!q.data) return null;
  const st = q.data.settings;
  const num = (name: string, label: string, value: number, step = "any") => (
    <label className={labelCls}>{label}
      <input type="number" name={name} defaultValue={value} step={step} min={0} className={inputCls} data-testid={`pmo-governance-${name}`} />
    </label>
  );
  return (
    <form
      className="space-y-3 rounded-lg border border-line bg-card p-4"
      data-testid="pmo-governance-settings"
      onSubmit={(e) => {
        const { values, form } = formValues(e);
        save.mutate({
          settings: {
            enabled: "enabled" in values,
            currency: (values.currency || "USD").toUpperCase(),
            discount_rate_pct: Number(values.discount_rate_pct || 0),
            hurdle_rate_pct: Number(values.hurdle_rate_pct || 0),
            require_red_narrative: "require_red_narrative" in values,
            red_narrative_min_chars: Math.trunc(Number(values.red_narrative_min_chars || 0)),
            tolerance_defaults: {
              cost_pct: Number(values.tol_cost_pct || 0),
              schedule_days: Math.trunc(Number(values.tol_schedule_days || 0)),
              scope_pct: Number(values.tol_scope_pct || 0),
              benefit_pct: Number(values.tol_benefit_pct || 0),
              risk_exposure_pct: Number(values.tol_risk_exposure_pct || 0),
            },
            escalation_roles: (values.escalation_roles || "").split(",").map((x) => x.trim()).filter(Boolean),
          },
          reason: values.reason,
          version: q.data.version,
        }, { onSuccess: () => form.reset() });
      }}
    >
      <h3 className="font-semibold">{t("pmoFeatures.governance_title")}</h3>
      <p className="text-sm text-mute">{t("pmoFeatures.governance_note")}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="enabled" defaultChecked={st.enabled} data-testid="pmo-governance-enabled" />
        {t("pmoFeatures.governance_enabled")}
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelCls}>{t("pmoFeatures.governance_currency")}
          <input name="currency" defaultValue={st.currency} maxLength={3} className={inputCls} dir="ltr" data-testid="pmo-governance-currency" />
        </label>
        {num("discount_rate_pct", t("pmoFeatures.governance_discount"), st.discount_rate_pct)}
        {num("hurdle_rate_pct", t("pmoFeatures.governance_hurdle"), st.hurdle_rate_pct)}
        {num("red_narrative_min_chars", t("pmoFeatures.governance_red_min"), st.red_narrative_min_chars, "1")}
        {num("tol_cost_pct", t("pmoFeatures.governance_tol_cost"), st.tolerance_defaults.cost_pct)}
        {num("tol_schedule_days", t("pmoFeatures.governance_tol_schedule"), st.tolerance_defaults.schedule_days, "1")}
        {num("tol_scope_pct", t("pmoFeatures.governance_tol_scope"), st.tolerance_defaults.scope_pct)}
        {num("tol_benefit_pct", t("pmoFeatures.governance_tol_benefit"), st.tolerance_defaults.benefit_pct)}
        {num("tol_risk_exposure_pct", t("pmoFeatures.governance_tol_risk"), st.tolerance_defaults.risk_exposure_pct)}
        <label className={labelCls}>{t("pmoFeatures.governance_roles")}
          <input name="escalation_roles" defaultValue={st.escalation_roles.join(", ")} className={inputCls} dir="ltr" data-testid="pmo-governance-roles" />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="require_red_narrative" defaultChecked={st.require_red_narrative} data-testid="pmo-governance-require-red" />
        {t("pmoFeatures.governance_require_red")}
      </label>
      <label className={labelCls}>{t("pmoFeatures.reason")}
        <input name="reason" required minLength={3} maxLength={500} className={inputCls} placeholder={t("pmoFeatures.reason_ph")} />
      </label>
      <button type="submit" className="rounded-md bg-primary px-3 py-1 text-sm text-white" data-testid="pmo-governance-save">
        {t("pmoFeatures.save")}
      </button>
    </form>
  );
}

/**
 * Settings > Data > PMO features (PMO bundle J-4, migrations 9690-9699). A System Admin page for the
 * missing PMO features: the behaviour toggles of the pmo.features.* settings document, the dependency
 * record (which carriers the features build on, and which are still missing), and the programme list
 * with creation. Writes need a reason and are audited. Nothing here activates JOBS, SMTP or VAPID,
 * and nothing here caps the number of projects.
 */
export function PmoFeaturesSettings() {
  const { t } = useTranslation();
  const q = usePmoFeaturesSettings();
  const refsQ = usePmoFeaturesRefs();
  const programmesQ = usePmoProgrammes();
  const save = useSavePmoFeaturesSettings();
  const create = useCreatePmoProgramme();
  const [portfolioId, setPortfolioId] = useState("");

  if (!q.data) return <QueryFallback queries={[q]} testid="pmo-features-loading" />;
  const s = q.data;
  const refs = refsQ.data;
  const programmes = programmesQ.data?.programmes ?? [];

  const reasonField = (name = "reason") => (
    <label className={labelCls}>
      {t("pmoFeatures.reason")}
      <input name={name} required minLength={3} maxLength={500} className={inputCls} placeholder={t("pmoFeatures.reason_ph")} />
    </label>
  );

  return (
    <div data-testid="page-pmo-features" className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">{t("pmoFeatures.title")}</h2>
        <p className="text-sm text-mute">{t("pmoFeatures.description")}</p>
        <p className="text-sm text-mute" data-testid="pmo-features-version">
          {t("pmoFeatures.version")}: {s.version}
        </p>
      </div>

      <form
        className="space-y-3 rounded-lg border border-line bg-card p-4"
        onSubmit={(e) => {
          const { values, form } = formValues(e);
          const body = JSON.parse(JSON.stringify(s)) as PmoFeaturesSettingsPutInput;
          delete (body as Record<string, unknown>).version;
          for (const b of BOOLS) {
            (body as unknown as Record<string, Record<string, unknown>>)[b.section][b.field] = `${b.section}.${b.field}` in values;
          }
          for (const n of NUMS) {
            const raw = values[`${n.section}.${n.field}`];
            const parsed = raw === undefined || raw === "" ? undefined : Number(raw);
            if (parsed !== undefined && Number.isFinite(parsed)) {
              (body as unknown as Record<string, Record<string, unknown>>)[n.section][n.field] = parsed;
            }
          }
          body.reason = values.reason;
          save.mutate({ version: s.version, body }, { onSuccess: () => form.reset() });
        }}
      >
        <h3 className="font-semibold">{t("pmoFeatures.toggles")}</h3>
        <div className="grid gap-2 sm:grid-cols-2">
          {BOOLS.map((b) => (
            <label key={`${b.section}.${b.field}`} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name={`${b.section}.${b.field}`}
                defaultChecked={Boolean((s as unknown as Record<string, Record<string, unknown>>)[b.section]?.[b.field])}
                data-testid={`pmo-features-toggle-${b.section}-${b.field}`}
              />
              {t(`pmoFeatures.${b.key}`)}
            </label>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {NUMS.map((n) => (
            <label key={`${n.section}.${n.field}`} className={labelCls}>
              {t(`pmoFeatures.${n.key}`)}
              <input
                type="number"
                name={`${n.section}.${n.field}`}
                defaultValue={String((s as unknown as Record<string, Record<string, unknown>>)[n.section]?.[n.field] ?? "")}
                className={inputCls}
                data-testid={`pmo-features-num-${n.section}-${n.field}`}
              />
            </label>
          ))}
        </div>
        {reasonField()}
        <button type="submit" className="rounded-md bg-primary px-3 py-1 text-sm text-white" data-testid="pmo-features-save">
          {t("pmoFeatures.save")}
        </button>
      </form>

      <GovernanceSettingsCard />

      <div className="rounded-lg border border-line bg-card p-4" data-testid="pmo-features-refs">
        <h3 className="font-semibold">{t("pmoFeatures.refs")}</h3>
        {refs ? (
          <div role="table" className="mt-2 w-full text-sm">
            {refs.dependencies.map((d) => (
              <div role="row" key={d.key} data-testid={`pmo-features-ref-${d.key}`} className="grid grid-cols-[1fr_auto] gap-2">
                <span role="cell" className="py-1 pe-2">{d.carrier} — {d.note}</span>
                <span role="cell" className="py-1">{d.present ? t("pmoFeatures.ref_present") : t("pmoFeatures.ref_missing")}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <div className="rounded-lg border border-line bg-card p-4">
        <h3 className="font-semibold">{t("pmoFeatures.programmes")}</h3>
        <div data-testid="pmo-features-programmes">
          {programmes.length === 0 ? (
            <p className="text-sm text-mute" data-testid="pmo-features-no_programmes">{t("pmoFeatures.no_programmes")}</p>
          ) : (
            <ul className="mt-2 space-y-1 text-sm">
              {programmes.map((p) => (
                <li key={p.id} data-testid={`pmo-features-programme-${p.id}`}>
                  {p.code} — {p.name_en}
                </li>
              ))}
            </ul>
          )}
        </div>
        <form
          className="mt-3 space-y-3"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            create.mutate(
              {
                reason: values.reason,
                portfolio_id: portfolioId,
                code: values.code,
                name_en: values.name_en,
                name_ar: values.name_ar || undefined,
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>
            {t("pmoFeatures.programme_portfolio")}
            <input
              value={portfolioId}
              onChange={(e) => setPortfolioId(e.target.value)}
              required
              className={inputCls}
              placeholder="00000000-0000-0000-0000-000000000000"
              data-testid="pmo-features-new-portfolio"
            />
          </label>
          <label className={labelCls}>
            {t("pmoFeatures.programme_code")}
            <input name="code" required maxLength={64} className={inputCls} data-testid="pmo-features-new-code" />
          </label>
          <label className={labelCls}>
            {t("pmoFeatures.programme_name")}
            <input name="name_en" required maxLength={200} className={inputCls} data-testid="pmo-features-new-name" />
          </label>
          {reasonField()}
          <button type="submit" className="rounded-md bg-primary px-3 py-1 text-sm text-white" data-testid="pmo-features-create">
            {t("pmoFeatures.create")}
          </button>
        </form>
      </div>
    </div>
  );
}
