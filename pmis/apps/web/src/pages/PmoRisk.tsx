import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { api } from "@/api/client";
import { PmoRiskPortfolio } from "@/components/PmoRiskPortfolio";
import { PmoPredictivePanel } from "@/components/PmoPredictivePanel";
import { PlcRiskPanel } from "@/components/PlcRiskPanel";
import type { PmoAggregation, PmoTrendItem } from "@/lib/pmoRisk";
import { Select } from '@/components/ui/Select';
import { useAddRiskResponse, useExposureSnapshot, useRiskAppetite, useRiskAppetiteCheck, useRiskResponses, useSaveRiskAppetite } from '@/api/pmoTail';
import { useState } from 'react';

// PMO-05 (0.15.9905): the cross-project risk page, reachable directly at
// /pmo/risks. The menu entry that opens it belongs to PMO-01; until then
// the page is reachable by its address. Reads the portfolio roll-up and
// the exposure trend; a caller with no risks regions sees the unavailable
// state instead of an error.


interface AppetiteSettings {
  enabled: boolean; currency: string; appetite_statement: string;
  max_exposure_amount: number; max_single_risk_amount: number; max_critical_risks: number;
  reserve_method: string; contingency_pct: number; management_reserve_pct: number; review_cadence_days: number;
}
interface AppetiteSettingsState { settings: AppetiteSettings; version: number; updated_at: string | null }

/** Risk appetite and reserve settings (9924). Off by default; a System Admin chooses, activates and adds data. */
function AppetiteSettingsCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["pmo-risk-appetite-settings"],
    queryFn: () => api.get<AppetiteSettingsState>("/pmo/risks/appetite/settings"),
  });
  const save = useMutation({
    mutationFn: (body: { settings: AppetiteSettings; reason: string; version?: number }) =>
      api.put<AppetiteSettingsState>("/pmo/risks/appetite/settings", { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmo-risk-appetite-settings"] }); },
  });
  if (!q.data) return null;
  const st = q.data.settings;
  const inputCls = "w-full rounded-md border border-line bg-card px-2 py-1 text-sm";
  const labelCls = "block text-sm font-semibold";
  const num = (name: string, label: string, value: number, step = "any") => (
    <label className={labelCls}>{label}
      <input type="number" name={name} defaultValue={value} step={step} min={0} className={inputCls} data-testid={`pmo-appetite-${name}`} />
    </label>
  );
  return (
    <form
      className="space-y-3 rounded-lg border border-line bg-card p-4"
      data-testid="pmo-appetite-settings"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const v: Record<string, string> = {};
        for (const [k, val] of fd.entries()) v[k] = String(val);
        save.mutate({
          settings: {
            enabled: "enabled" in v,
            currency: (v.currency || "USD").toUpperCase(),
            appetite_statement: v.appetite_statement || "",
            max_exposure_amount: Number(v.max_exposure_amount || 0),
            max_single_risk_amount: Number(v.max_single_risk_amount || 0),
            max_critical_risks: Math.trunc(Number(v.max_critical_risks || 0)),
            reserve_method: v.reserve_method || "expected_monetary_value",
            contingency_pct: Number(v.contingency_pct || 0),
            management_reserve_pct: Number(v.management_reserve_pct || 0),
            review_cadence_days: Math.trunc(Number(v.review_cadence_days || 0)),
          },
          reason: v.reason,
          version: q.data.version,
        });
      }}
    >
      <h2 className="font-semibold">{t("pmoRisk.appetite_title")}</h2>
      <p className="text-sm text-mute">{t("pmoRisk.appetite_note")}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="enabled" defaultChecked={st.enabled} data-testid="pmo-appetite-enabled" />
        {t("pmoRisk.appetite_enabled")}
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelCls}>{t("pmoRisk.appetite_currency")}
          <input name="currency" defaultValue={st.currency} maxLength={3} className={inputCls} dir="ltr" data-testid="pmo-appetite-currency" />
        </label>
        <label className={labelCls}>{t("pmoRisk.appetite_statement")}
          <input name="appetite_statement" defaultValue={st.appetite_statement} maxLength={500} className={inputCls} data-testid="pmo-appetite-statement" />
        </label>
        {num("max_exposure_amount", t("pmoRisk.appetite_max_exposure"), st.max_exposure_amount)}
        {num("max_single_risk_amount", t("pmoRisk.appetite_max_single"), st.max_single_risk_amount)}
        {num("max_critical_risks", t("pmoRisk.appetite_max_critical"), st.max_critical_risks, "1")}
        <label className={labelCls}>{t("pmoRisk.appetite_reserve_method")}
          <Select name="reserve_method" defaultValue={st.reserve_method} className={inputCls} data-testid="pmo-appetite-reserve-method">
            <option value="expected_monetary_value">{t("pmoRisk.appetite_method_emv")}</option>
            <option value="percent_of_basis">{t("pmoRisk.appetite_method_percent")}</option>
            <option value="allocated">{t("pmoRisk.appetite_method_allocated")}</option>
          </Select>
        </label>
        {num("contingency_pct", t("pmoRisk.appetite_contingency_pct"), st.contingency_pct)}
        {num("management_reserve_pct", t("pmoRisk.appetite_management_pct"), st.management_reserve_pct)}
        {num("review_cadence_days", t("pmoRisk.appetite_review_days"), st.review_cadence_days, "1")}
      </div>
      <label className={labelCls}>{t("pmoRisk.appetite_reason")}
        <input name="reason" required minLength={3} maxLength={500} className={inputCls} data-testid="pmo-appetite-reason" />
      </label>
      <button type="submit" className="rounded-md bg-primary px-3 py-1 text-sm text-white" data-testid="pmo-appetite-save">
        {t("pmoRisk.appetite_save")}
      </button>
    </form>
  );
}

export function PmoRiskPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const aggregationQuery = useQuery({
    queryKey: ["pmo-risk-aggregation"],
    queryFn: () => api.get<PmoAggregation>("/pmo/risks/aggregation"),
  });
  const trendQuery = useQuery({
    queryKey: ["pmo-risk-trend"],
    queryFn: () =>
      api.get<{ items: PmoTrendItem[] }>("/pmo/risks/exposure-trend"),
  });

  if (aggregationQuery.isPending || trendQuery.isPending) {
    return <p>{t("pmoRisk.loading")}</p>;
  }
  if (aggregationQuery.isError || trendQuery.isError || !aggregationQuery.data) {
    return <p>{t("pmoRisk.load_error")}</p>;
  }
  if (!aggregationQuery.data.available) {
    return <p>{t("pmoRisk.unavailable")}</p>;
  }

  return (
    <div>
      <h1>{t("pmoRisk.title")}</h1>
      <PmoRiskPortfolio
        aggregation={aggregationQuery.data}
        trend={trendQuery.data?.items ?? []}
        onOpenRisk={(recordId) => navigate(`/registers/risks/records/${recordId}`)}
      />
      <AppetiteSettingsCard />
      <RiskTailPanel />
      <PlcRiskPanel />
      <PmoPredictivePanel />
    </div>
  );
}


/** PMO-24: risk responses drawer, appetite/reserve entries, exposure snapshot. */
function RiskTailPanel() {
  const { t } = useTranslation();
  const [riskId, setRiskId] = useState(''); const [title, setTitle] = useState('');
  const responses = useRiskResponses(riskId); const add = useAddRiskResponse();
  const appetite = useRiskAppetite(); const check = useRiskAppetiteCheck();
  const saveAppetite = useSaveRiskAppetite(); const snapshot = useExposureSnapshot();
  return <section className="card space-y-3 p-4" data-testid="risk-tail">
    <h2 className="font-bold">{t('pmoTail.risk_escalations')}</h2>
    <div className="flex flex-wrap gap-2">
      <input className="input" data-testid="risk-id" value={riskId} onChange={(e) => setRiskId(e.target.value)} aria-label="risk id" />
      <input className="input" data-testid="risk-response-title" value={title} onChange={(e) => setTitle(e.target.value)} aria-label={t('pmoTail.add')} />
      <button type="button" className="btn" data-testid="risk-response-add" disabled={!riskId || !title.trim()}
        onClick={() => add.mutate({ riskId, body: { title, strategy: 'mitigate', status: 'open', reason: 'Risk response' } })}>{t('pmoTail.add')}</button>
      <button type="button" className="btn" data-testid="exposure-snapshot"
        onClick={() => snapshot.mutate({ reason: 'Exposure snapshot' })}>{t('pmoTail.preview')}</button>
      <button type="button" className="btn" data-testid="appetite-save"
        onClick={() => saveAppetite.mutate({ kind: 'appetite', body: { amount: 0, reason: 'Appetite entry' } })}>{t('pmoTail.save')}</button>
    </div>
    <ul className="space-y-1 text-sm">{(responses.data?.items ?? []).map((r) => <li key={String(r.id)}>{String(r.title ?? r.id)} · {String(r.status ?? '')} · {String(r.due_date ?? '')}</li>)}</ul>
    <pre className="overflow-auto text-xs" data-testid="appetite-check">{JSON.stringify({ appetite: appetite.data ?? {}, check: check.data ?? {} }, null, 2)}</pre>
  </section>;
}
