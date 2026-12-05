import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSetWarrantyPacAuto, useWarrantyPacState, type WarrantyPacInput } from "@/api/warrantyPac";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

type Draft = Omit<WarrantyPacInput, "reason">;

/**
 * Settings, Registers, Contractors: the warranty counter of a site starts by itself on its PAC date (contract 0.15.3610, G-13). Off by default. Per warranty kind: the PAC task
 * that starts the counter and the FAC task that closes it. A Warranty / DLP record of the site wins over the derived dates. Own save, reason and audit row.
 */
export function WarrantyPacAuto() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWarrantyPacState();
  const set = useSetWarrantyPacAuto();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <fieldset className="rounded-md border border-line p-3"><QueryFallback queries={[q]} testid="wpa-loading" /></fieldset>;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, lead_days: cur.lead_days, tasks: cur.tasks };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const task = (kind: string, f: "pac" | "fac", val: string) =>
    patch({ tasks: { ...v.tasks, [kind]: { pac: v.tasks[kind]?.pac ?? "", fac: v.tasks[kind]?.fac ?? null, [f]: f === "fac" && val === "" ? null : val } } });
  const valid = Object.values(v.tasks).every((x) => x.pac.trim() !== "") && Number.isInteger(v.lead_days) && v.lead_days >= 0 && v.lead_days <= 999;
  const save = (reason: string, done: () => void) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: done });
  return (
    <fieldset className="rounded-md border border-line p-3 space-y-3" data-testid="page-warranty-pac">
      <legend className="px-1 font-bold">{t("warrantyPac.title")}</legend>
      <p className="text-sm text-mute">{t("warrantyPac.note")}</p>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="wpa-enabled" checked={v.enabled} disabled={ro} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t("warrantyPac.enabled")}</span><span className="block text-xs text-mute">{t("warrantyPac.enabled_note")}</span></span></label>
      <label className="block text-sm"><span className="font-semibold">{t("warrantyPac.lead")}</span>
        <input className="input mt-1 w-28" type="number" min={0} max={999} data-testid="wpa-lead" value={v.lead_days} disabled={ro} onChange={(e) => patch({ lead_days: Number(e.target.value) })} /></label>
      <ul className="space-y-2" data-testid="wpa-tasks">
        {Object.entries(v.tasks).map(([kind, x]) => (
          <li key={kind} className="grid gap-2 sm:grid-cols-3">
            <span className="self-center text-sm font-semibold">{kind}</span>
            <label className="text-sm"><span className="block text-xs text-mute">{t("warrantyPac.pac")}</span><input className="input w-full" maxLength={41} value={x.pac} disabled={ro} onChange={(e) => task(kind, "pac", e.target.value.trim())} /></label>
            <label className="text-sm"><span className="block text-xs text-mute">{t("warrantyPac.fac")}</span><input className="input w-full" maxLength={41} value={x.fac ?? ""} disabled={ro} onChange={(e) => task(kind, "fac", e.target.value.trim())} /></label>
          </li>))}
      </ul>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />}
      {ro ? <p className="text-sm text-mute" data-testid="wpa-readonly">{t("warrantyPac.readonly")}</p>
        : <button className="btn btn-accent" data-testid="wpa-save" disabled={!dirty || !valid} onClick={() => setOpen(true)}>{t("common.save")}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="wpa-dialog" title={t("warrantyPac.title")} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => save(reason, () => { toast(t("settings.audited")); setOpen(false); setDraft(null); })}>
          <p className="text-sm text-mute">{t("warrantyPac.confirm")}</p>
        </FormDialog>
      )}
    </fieldset>
  );
}
