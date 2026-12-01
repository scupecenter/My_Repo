import { useState } from "react";
import { useTranslation } from "react-i18next";
import { usePmAuto, useSetPmAuto, useSetPmAutoNotify } from "@/api/pmSchedules";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

/**
 * Settings, Screens, Recurring schedules: the optional hourly timer (contract 0.15.1455, ENG-4). Off by default. While on, each due schedule that has an owner gets one
 * draft per run, created as that owner. Own save, reason and audit row.
 */
export function PmAutoOption() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePmAuto();
  const set = useSetPmAuto();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return null;
  const s = q.data;
  const cur = draft ?? s.enabled;
  const changed = cur !== s.enabled;
  return (
    <div className="space-y-2 border-t border-line pt-4" data-testid="pm-auto">
      <label className="flex items-start gap-2 text-sm" title={t("pm.auto_hint")}>
        <input type="checkbox" className="mt-1" data-testid="pm-auto-enabled" checked={cur} onChange={(e) => setDraft(e.target.checked)} />
        <span>
          <span className="font-semibold">{t("pm.auto_title")}</span>
          <span className="block text-xs text-mute">{t("pm.auto_note")}</span>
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
      <p className="mono text-xs text-mute" data-testid="pm-auto-version">{t("scopeMatch.version", { version: s.version })}</p>
      <button className="btn btn-accent" data-testid="pm-auto-save" disabled={!changed} onClick={() => setOpen(true)}>
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="pm-auto-dialog"
          title={t("pm.auto_title")}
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
      <PmAutoNotifyOption notify={s.notify ?? false} version={s.notify_version ?? 0} />
    </div>
  );
}

/** The notices of the timer (contract 0.15.1472): a skipped run tells the owner and the System Admins, a created draft tells the owner. Off by default, own save, reason and audit row. */
function PmAutoNotifyOption({ notify, version }: { notify: boolean; version: number }) {
  const { t } = useTranslation();
  const toast = useToast();
  const set = useSetPmAutoNotify();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const cur = draft ?? notify;
  const changed = cur !== notify;
  return (
    <div className="space-y-2 pt-2" data-testid="pm-notify">
      <label className="flex items-start gap-2 text-sm" title={t("pm.notify_hint")}>
        <input type="checkbox" className="mt-1" data-testid="pm-notify-enabled" checked={cur} onChange={(e) => setDraft(e.target.checked)} />
        <span>
          <span className="font-semibold">{t("pm.notify_title")}</span>
          <span className="block text-xs text-mute">{t("pm.notify_note")}</span>
        </span>
      </label>
      <UnsavedGuard
        scope="settings"
        dirty={draft !== null && changed}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate({ version, body: { enabled: cur, reason } }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }),
          )
        }
      />
      <button className="btn btn-accent" data-testid="pm-notify-save" disabled={!changed} onClick={() => setOpen(true)}>
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="pm-notify-dialog"
          title={t("pm.notify_title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate({ version, body: { enabled: cur, reason } }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })
          }
        />
      )}
    </div>
  );
}
