import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useGuestAlertsStrip, useSetGuestAlertsStrip } from "@/api/dashboardSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

/**
 * Settings, Security, Guest access, the alerts strip on the client view (contract 0.15.1377, FINAL-D3). Off by default. When on, the read-only client portal draws the expiry
 * chips only (never failed jobs or link health), limited to the registers and regions that client can already see. Own save, reason and audit row.
 */
export function GuestAlertsStripOption() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useGuestAlertsStrip();
  const set = useSetGuestAlertsStrip();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return null;
  const s = q.data;
  const cur = draft ?? s.enabled;
  const changed = cur !== s.enabled;
  return (
    <div className="space-y-2 border-t border-line pt-4" data-testid="guest-strip">
      <label className="flex items-start gap-2 text-sm" title={t("guestStrip.hint")}>
        <input type="checkbox" className="mt-1" data-testid="guest-strip-enabled" checked={cur} onChange={(e) => setDraft(e.target.checked)} />
        <span>
          <span className="font-semibold">{t("guestStrip.title")}</span>
          <span className="block text-xs text-mute">{t("guestStrip.note")}</span>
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
      <p className="mono text-xs text-mute" data-testid="guest-strip-version">{t("scopeMatch.version", { version: s.version })}</p>
      <button className="btn btn-accent" data-testid="guest-strip-save" disabled={!changed} onClick={() => setOpen(true)}>
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="guest-strip-dialog"
          title={t("guestStrip.title")}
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
