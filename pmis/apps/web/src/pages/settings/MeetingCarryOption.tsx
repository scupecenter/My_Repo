import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMeetingCarryOver, useSetMeetingCarryOver } from "@/api/meetingCarry";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

/**
 * Settings, Registers: the button that carries the open actions of the previous meeting into a new meeting (contract 0.15.1487, item 29). Off by default. This switch is only the option; the carry
 * is allowed to the people who may edit the meeting. Own save, reason and audit row.
 */
export function MeetingCarryOption() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useMeetingCarryOver();
  const set = useSetMeetingCarryOver();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return null;
  const s = q.data;
  const cur = draft ?? s.enabled;
  const changed = cur !== s.enabled;
  return (
    <div className="space-y-2 border-t border-line pt-4" data-testid="meeting-carry">
      <label className="flex items-start gap-2 text-sm" title={t("meetingCarry.opt_hint")}>
        <input type="checkbox" className="mt-1" data-testid="meeting-carry-enabled" checked={cur} onChange={(e) => setDraft(e.target.checked)} />
        <span>
          <span className="font-semibold">{t("meetingCarry.opt_title")}</span>
          <span className="block text-xs text-mute">{t("meetingCarry.opt_note")}</span>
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
      <p className="mono text-xs text-mute" data-testid="meeting-carry-version">{t("scopeMatch.version", { version: s.version })}</p>
      <button className="btn btn-accent" data-testid="meeting-carry-save" disabled={!changed} onClick={() => setOpen(true)}>
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="meeting-carry-dialog"
          title={t("meetingCarry.opt_title")}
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
