import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useApprovalLimits, useSetApprovalLimits } from "@/api/approvalLimits";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fmtDateTime } from "@/lib/time";
import { UnsavedGuard } from "@/lib/unsavedGuard";

/**
 * Settings, Registers, Approval limits (contract 0.15.3824, GR-7c). One switch, off by default. The limit rows are the Approval Limits register. Own save with
 * a reason, If-Match and an audit row. The server decides who may save; a refused save shows its message.
 */
export function ApprovalLimitsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useApprovalLimits();
  const save = useSetApprovalLimits();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="approval-limits-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="approval-limits-loading" />;
  const s = q.data;
  const v = draft ?? s.enabled;
  const dirty = v !== s.enabled;
  const send = (reason: string) => save.mutate({ version: s.version, body: { enabled: v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } });
  return (
    <section className="card space-y-4 p-4" data-testid="page-approval-limits">
      <div><h2 className="font-bold">{t("approvalLimits.title")}</h2><p className="text-sm text-mute">{t("approvalLimits.note")}</p></div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="approval-limits-enabled" checked={v} onChange={(e) => setDraft(e.target.checked)} />
        <span><span className="font-semibold">{t("approvalLimits.enabled")}</span><span className="block text-xs text-mute">{t("approvalLimits.enabled_note")}</span></span>
      </label>
      <p className="text-xs text-mute" data-testid="approval-limits-updated">
        {s.updated_by && s.updated_at ? t("approvalLimits.updated", { name: s.updated_by.display_name, when: fmtDateTime(s.updated_at, i18n.language === "ar" ? "ar" : "en") }) : t("approvalLimits.never")}
      </p>
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="approval-limits-save" disabled={!dirty} onClick={() => setOpen(true)}>{t("common.save")}</button>
        <button type="button" className="btn" data-testid="approval-limits-discard" disabled={!dirty} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
      </div>
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t("ui.guard_settings")}
        onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { enabled: v, reason } }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="approval-limits-dialog" title={t("approvalLimits.title")} busy={save.isPending} error={save.isError ? errText(save.error, t) : null} onSubmit={send}>
          <p className="text-sm text-mute">{t("approvalLimits.confirm")}</p>
        </FormDialog>
      )}
    </section>
  );
}
