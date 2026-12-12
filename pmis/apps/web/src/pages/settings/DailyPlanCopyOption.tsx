import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDailyPlanCopy, useSetDailyPlanCopy } from "@/api/dailyPlanCopy";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

/**
 * Settings, My Work, Daily Plan: the button that copies the previous working day's plan into a day as a draft (contract 0.15.1473, ENG-4). Off by default. This switch is only the option; the copy
 * is allowed to the people who already add sites to a plan. Own save, reason and audit row.
 */
export function DailyPlanCopyOption() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useDailyPlanCopy();
  const set = useSetDailyPlanCopy();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return null;
  const s = q.data;
  const cur = draft ?? s.enabled;
  const changed = cur !== s.enabled;
  return (
    <div className="space-y-2 border-t border-line pt-4" data-testid="daily-plan-copy">
      <label className="flex items-start gap-2 text-sm" title={t("dailyPlanCopy.hint")}>
        <input type="checkbox" className="mt-1" data-testid="daily-plan-copy-enabled" checked={cur} onChange={(e) => setDraft(e.target.checked)} />
        <span>
          <span className="font-semibold">{t("dailyPlanCopy.title")}</span>
          <span className="block text-xs text-mute">{t("dailyPlanCopy.note")}</span>
        </span>
      </label>
      <UnsavedGuard
        scope="settings"
        dirty={draft !== null && changed}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate(
              { version: s.version, body: { enabled: cur, reason } },
              { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) },
            ),
          )
        }
      />
      <p className="mono text-xs text-mute" data-testid="daily-plan-copy-version">{t("scopeMatch.version", { version: s.version })}</p>
      <button className="btn btn-accent" data-testid="daily-plan-copy-save" disabled={!changed} onClick={() => setOpen(true)}>
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="daily-plan-copy-dialog"
          title={t("dailyPlanCopy.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version: s.version, body: { enabled: cur, reason } },
              { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } },
            )
          }
        />
      )}
    </div>
  );
}
