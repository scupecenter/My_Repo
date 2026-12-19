import { useState } from "react";
import { useTranslation } from "react-i18next";
import { usePmoSettings, useSavePmoSettings } from "@/api/pmoFoundation";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

/**
 * Settings, PMO, Rounding and metrics (contract 0.15.9643): the rounding,
 * reconciliation, strategy, contracts and metrics sections of the PMO
 * settings document, so every section is editable from Settings and no
 * section is API-only.
 */
type Draft = {
  deviation_bound: number;
  reconciliation_enabled: boolean;
  fit_weight: number;
  contractor_freshness_days: number;
  scope_default: string;
  operator_enabled: boolean;
  operator_can_manage_members: boolean;
  operator_can_assign_projects: boolean;
  operator_can_assign_sites: boolean;
};

export function PmoAdvancedSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePmoSettings();
  const save = useSavePmoSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <section className="card p-4" data-testid="page-pmo-advanced-settings">
        <QueryFallback queries={[q]} testid="pmo-advanced-settings-loading" />
      </section>
    );
  const s = q.data;
  const row: Draft =
    draft ??
    {
      deviation_bound: s.rounding.deviation_bound,
      reconciliation_enabled: s.reconciliation.enabled,
      fit_weight: s.strategy.fit_weight,
      contractor_freshness_days: s.contracts.contractor_freshness_days,
      scope_default: s.metrics.scope_default,
      operator_enabled: s.portfolio?.operator_enabled ?? false,
      operator_can_manage_members: s.portfolio?.operator_can_manage_members ?? false,
      operator_can_assign_projects: s.portfolio?.operator_can_assign_projects ?? false,
      operator_can_assign_sites: s.portfolio?.operator_can_assign_sites ?? false,
    };
  const num = (v: string) => (v === "" ? 0 : Number(v));
  return (
    <section className="card space-y-4 p-4" data-testid="page-pmo-advanced-settings">
      <h2 className="font-bold">{t("pmo.advanced_title")}</h2>
      <div>
        <label className="block text-sm font-semibold" htmlFor="pmo-rounding-bound">
          {t("pmo.rounding_deviation_bound")}
        </label>
        <input
          id="pmo-rounding-bound"
          data-testid="pmo-rounding-bound"
          className="input"
          type="number"
          min={0}
          max={1}
          step="0.001"
          value={row.deviation_bound}
          onChange={(e) => setDraft({ ...row, deviation_bound: num(e.target.value) })}
        />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          data-testid="pmo-reconciliation-enabled"
          checked={row.reconciliation_enabled}
          onChange={(e) => setDraft({ ...row, reconciliation_enabled: e.target.checked })}
        />
        {t("pmo.reconciliation_enabled")}
      </label>
      <div>
        <label className="block text-sm font-semibold" htmlFor="pmo-strategy-fit-weight">
          {t("pmo.strategy_fit_weight")}
        </label>
        <input
          id="pmo-strategy-fit-weight"
          data-testid="pmo-strategy-fit-weight"
          className="input"
          type="number"
          min={0}
          max={100}
          value={row.fit_weight}
          onChange={(e) => setDraft({ ...row, fit_weight: num(e.target.value) })}
        />
      </div>
      <div>
        <label className="block text-sm font-semibold" htmlFor="pmo-contracts-freshness">
          {t("pmo.contracts_freshness_days")}
        </label>
        <input
          id="pmo-contracts-freshness"
          data-testid="pmo-contracts-freshness"
          className="input"
          type="number"
          min={1}
          max={3650}
          value={row.contractor_freshness_days}
          onChange={(e) => setDraft({ ...row, contractor_freshness_days: num(e.target.value) })}
        />
      </div>
      <div>
        <label className="block text-sm font-semibold" htmlFor="pmo-metrics-scope">
          {t("pmo.metrics_scope_default")}
        </label>
        <input
          id="pmo-metrics-scope"
          data-testid="pmo-metrics-scope"
          className="input"
          type="text"
          value={row.scope_default}
          onChange={(e) => setDraft({ ...row, scope_default: e.target.value })}
        />
      </div>
      {(
        [
          ["operator_enabled", "pmo.portfolio_operator_enabled"],
          ["operator_can_manage_members", "pmo.portfolio_operator_members"],
          ["operator_can_assign_projects", "pmo.portfolio_operator_projects"],
          ["operator_can_assign_sites", "pmo.portfolio_operator_sites"],
        ] as const
      ).map(([key, label]) => (
        <label key={key} className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            data-testid={`pmo-${key.replaceAll("_", "-")}`}
            checked={row[key]}
            onChange={(e) => setDraft({ ...row, [key]: e.target.checked })}
          />
          {t(label)}
        </label>
      ))}
      <div>
        <button type="button" className="btn btn-accent" data-testid="pmo-advanced-save" onClick={() => setOpen(true)}>
          {t("common.save")}
        </button>
      </div>
      <UnsavedGuard scope="settings" dirty={draft !== null} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { reason, rounding: { deviation_bound: row.deviation_bound }, reconciliation: { enabled: row.reconciliation_enabled }, strategy: { fit_weight: row.fit_weight }, contracts: { contractor_freshness_days: row.contractor_freshness_days }, metrics: { scope_default: row.scope_default }, portfolio: { operator_enabled: row.operator_enabled, operator_can_manage_members: row.operator_can_manage_members, operator_can_assign_projects: row.operator_can_assign_projects, operator_can_assign_sites: row.operator_can_assign_sites } } }, { onSuccess: () => { toast(t("pmo.advanced_saved")); setOpen(false); setDraft(null); res(true); }, onError: () => res(false) }))} />
      <FormDialog
        open={open}
        onClose={() => setOpen(false)}
        title={t("pmo.advanced_title")}
        testid="pmo-advanced-save-dialog"
        busy={save.isPending}
        error={save.error ? errText(save.error, t) : null}
        onSubmit={(reason) =>
          save.mutate(
            {
              version: s.version,
              body: {
                reason,
                rounding: { deviation_bound: row.deviation_bound },
                reconciliation: { enabled: row.reconciliation_enabled },
                strategy: { fit_weight: row.fit_weight },
                contracts: { contractor_freshness_days: row.contractor_freshness_days },
                metrics: { scope_default: row.scope_default },
                portfolio: {
                  operator_enabled: row.operator_enabled,
                  operator_can_manage_members: row.operator_can_manage_members,
                  operator_can_assign_projects: row.operator_can_assign_projects,
                  operator_can_assign_sites: row.operator_can_assign_sites,
                },
              },
            },
            { onSuccess: () => { toast(t("pmo.advanced_saved")); setOpen(false); setDraft(null); } },
          )
        }
      >
        <p className="text-sm">{t("pmo.save_confirm")}</p>
      </FormDialog>
    </section>
  );
}
