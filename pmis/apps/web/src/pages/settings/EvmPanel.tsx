import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDashboardEvm, useSetDashboardEvm } from "@/api/settings";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { QueryFallback } from "@/components/States";

/**
 * Dashboard settings, N-129 (contract 0.15.3180, migration 3180): the switch of the earned value cost indicators CPI and
 * CV. Off by default; a System Admin (or an all-regions delegate of settings edit) switches it with a reason and a
 * step-up. Saved on its own (its own audited setting), apart from the card layout and thresholds above.
 */
export function EvmPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useDashboardEvm();
  const set = useSetDashboardEvm();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="dsettings-evm-loading" />;
  const cur = q.data;
  const v = draft ?? cur.enabled;
  const same = v === cur.enabled;
  const ro = !cur.can_edit;
  return (
    <fieldset className="rounded-md border border-line p-3" data-testid="dsettings-evm">
      <UnsavedGuard
        scope="settings"
        dirty={!same}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate(
              { version: cur.version, enabled: v, reason },
              { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) },
            ),
          )
        }
      />
      <legend className="px-1 text-sm font-semibold">{t("dashSettings.evm_title")}</legend>
      <p className="mb-2 text-sm text-mute">{t("dashSettings.evm_note")}</p>
      <label className="mb-2 flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          data-testid="dsettings-evm-enabled"
          checked={v}
          disabled={ro}
          onChange={(e) => setDraft(e.target.checked)}
        />
        {t("dashSettings.evm_enabled")}
      </label>
      {ro ? (
        <p className="text-sm text-mute" data-testid="dsettings-evm-readonly">
          {t("dashSettings.evm_readonly")}
        </p>
      ) : (
        <button className="btn" data-testid="dsettings-evm-save" disabled={same} onClick={() => setOpen(true)}>
          {t("dashSettings.evm_save")}
        </button>
      )}
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="dsettings-evm-dialog"
          title={t("dashSettings.evm_title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version: cur.version, enabled: v, reason },
              {
                onSuccess: () => {
                  toast(t("settings.audited"));
                  setOpen(false);
                  setDraft(null);
                },
              },
            )
          }
        >
          <p className="text-sm text-mute">{t(v ? "dashSettings.evm_confirm_on" : "dashSettings.evm_confirm_off")}</p>
        </FormDialog>
      )}
    </fieldset>
  );
}
