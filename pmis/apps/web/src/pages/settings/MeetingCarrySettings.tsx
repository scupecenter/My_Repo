import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMeetingCarryOver, useSetMeetingCarryOver } from "@/api/meetingCarry";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fmtDateTime } from "@/lib/time";
import { UnsavedGuard } from "@/lib/unsavedGuard";

/**
 * Settings, Registers, Carry open actions (contract 0.15.6021, item 29). One switch, off by default. When on, a meeting in entry shows the Carry open actions button. Own save with
 * a reason, If-Match and an audit row. The server decides who may save; a refused save shows its message.
 */
export function MeetingCarrySettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useMeetingCarryOver();
  const save = useSetMeetingCarryOver();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="meeting-carry-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="meeting-carry-loading" />;
  const s = q.data;
  const v = draft ?? s.enabled;
  const dirty = v !== s.enabled;
  const send = (reason: string) => save.mutate({ version: s.version, body: { enabled: v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } });
  return (
    <section className="card space-y-4 p-4" data-testid="page-meeting-carry">
      <div><h2 className="font-bold">{t("meetingCarry.title")}</h2><p className="text-sm text-mute">{t("meetingCarry.note")}</p></div>
      <label aria-label={t('meetingCarry.enabled')} className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="meeting-carry-enabled" checked={v} onChange={(e) => setDraft(e.target.checked)} />
        <span><span className="font-semibold">{t("meetingCarry.enabled")}</span><span className="block text-xs text-mute">{t("meetingCarry.enabled_note")}</span></span>
      </label>
      <p className="text-xs text-mute" data-testid="meeting-carry-updated">
        {s.updated_by && s.updated_at ? t("meetingCarry.updated", { name: s.updated_by.display_name, when: fmtDateTime(s.updated_at, i18n.language === "ar" ? "ar" : "en") }) : t("meetingCarry.never")}
      </p>
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="meeting-carry-save" disabled={!dirty} onClick={() => setOpen(true)}>{t("common.save")}</button>
        <button type="button" className="btn" data-testid="meeting-carry-discard" disabled={!dirty} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
      </div>
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t("ui.guard_settings")}
        onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { enabled: v, reason } }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="meeting-carry-dialog" title={t("meetingCarry.title")} busy={save.isPending} error={save.isError ? errText(save.error, t) : null} onSubmit={send}>
          <p className="text-sm text-mute">{t("meetingCarry.confirm")}</p>
        </FormDialog>
      )}
    </section>
  );
}
