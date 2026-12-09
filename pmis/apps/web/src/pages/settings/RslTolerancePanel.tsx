import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDashboardRslTolerance, useSetDashboardRslTolerance } from "@/api/settings";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";

/**
 * Dashboard settings (contract 0.15.9526, migration 9526): the MW RSL tolerance in dB. A link whose RSL deviation is more than this far from zero counts as
 * outside the tolerance on the "MW links outside the RSL tolerance" card. Default 3. Changed with a reason; the change is audited.
 */
export function RslTolerancePanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useDashboardRslTolerance();
  const set = useSetDashboardRslTolerance();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  if (!q.data) return null;
  const cur = q.data;
  const n = Number(value);
  const valid = value.trim() !== "" && Number.isFinite(n) && n >= 0.1 && n <= 20 && Math.abs(n * 10 - Math.round(n * 10)) < 1e-9;
  return (
    <fieldset className="rounded-md border border-line p-3" data-testid="dsettings-rsl">
      <legend className="px-1 text-sm font-semibold">{t("dashSettings.rsl_title")}</legend>
      <p className="mb-2 text-sm text-mute">{t("dashSettings.rsl_note")}</p>
      <p className="mb-2 text-sm" data-testid="dsettings-rsl-state">{t("dashSettings.rsl_state", { n: cur.tolerance_db, def: cur.default_db })}</p>
      {cur.can_edit ? (
        <button className="btn" data-testid="dsettings-rsl-change" title={t("dashSettings.rsl_change_hint")} onClick={() => { setValue(String(cur.tolerance_db)); setOpen(true); }}>
          {t("dashSettings.rsl_change")}
        </button>
      ) : (
        <p className="text-sm text-mute" data-testid="dsettings-rsl-readonly">{t("dashSettings.rsl_readonly")}</p>
      )}
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="dsettings-rsl-dialog"
          title={t("dashSettings.rsl_title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            valid &&
            set.mutate(
              { version: cur.version, tolerance_db: n, reason },
              { onSuccess: () => { toast(t("settings.audited")); setOpen(false); } },
            )
          }
        >
          <label className="block text-sm">
            <span className="mb-1 block text-mute">{t("dashSettings.rsl_field")}</span>
            <input
              className="input w-32"
              type="number"
              step="0.1"
              min="0.1"
              max="20"
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              data-testid="dsettings-rsl-input"
              title={t("dashSettings.rsl_field_hint")}
            />
          </label>
          {!valid && <p className="mt-1 text-sm text-danger" role="alert" data-testid="dsettings-rsl-invalid">{t("dashSettings.rsl_invalid")}</p>}
        </FormDialog>
      )}
    </fieldset>
  );
}
