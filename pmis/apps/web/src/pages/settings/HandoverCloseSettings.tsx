import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useHandoverCloseState, useSetHandoverClose, type HandoverCloseInput } from "@/api/handoverClose";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

type Draft = Omit<HandoverCloseInput, "reason">;

/**
 * Settings, Registers, Contractors: warehouse stock follows the site handover (contract 0.15.3640, G-16). Off by default. The handover task whose approval closes the stock of the site and
 * the variance tolerance. Own save, reason and audit row.
 */
export function HandoverCloseSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useHandoverCloseState();
  const set = useSetHandoverClose();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <fieldset className="rounded-md border border-line p-3"><QueryFallback queries={[q]} testid="hcs-loading" /></fieldset>;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, task: cur.task, tolerance: cur.tolerance };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const valid = v.task.trim() !== "" && Number.isFinite(v.tolerance) && v.tolerance >= 0 && v.tolerance <= 999999.999;
  return (
    <fieldset className="rounded-md border border-line p-3 space-y-3" data-testid="page-handover-close">
      <legend className="px-1 font-bold">{t("handoverClose.title")}</legend>
      <p className="text-sm text-mute">{t("handoverClose.note")}</p>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="hcs-enabled" checked={v.enabled} disabled={ro} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t("handoverClose.enabled")}</span><span className="block text-xs text-mute">{t("handoverClose.enabled_note")}</span></span></label>
      <label className="block text-sm"><span className="font-semibold">{t("handoverClose.task")}</span>
        <input className="input mt-1 w-40" maxLength={41} data-testid="hcs-task" value={v.task} disabled={ro} onChange={(e) => patch({ task: e.target.value.trim() })} /></label>
      <label className="block text-sm"><span className="font-semibold">{t("handoverClose.tolerance")}</span>
        <input className="input mt-1 w-28" type="number" min={0} step="any" data-testid="hcs-tolerance" value={v.tolerance} disabled={ro} onChange={(e) => patch({ tolerance: Number(e.target.value) })} /></label>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />}
      {ro ? <p className="text-sm text-mute" data-testid="hcs-readonly">{t("handoverClose.readonly")}</p>
        : <button className="btn btn-accent" data-testid="hcs-save" disabled={!dirty || !valid} onClick={() => setOpen(true)}>{t("common.save")}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="hcs-dialog" title={t("handoverClose.title")} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t("handoverClose.confirm")}</p>
        </FormDialog>
      )}
    </fieldset>
  );
}
