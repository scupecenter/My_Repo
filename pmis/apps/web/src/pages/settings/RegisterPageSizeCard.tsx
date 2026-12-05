import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useRegisterPageSizeSetting, useSetRegisterPageSize } from "@/api/registerPageSize";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { FieldErr } from "./Calendar";

/**
 * Settings, Registers, Columns, the page-size card (contract 0.15.4070, SET-DEEP-21): the rows a page of every register record
 * list (10 to 200; the default 100 is the size the code used before). Own save with a reason, If-Match and one audit row.
 */
export function RegisterPageSizeCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useRegisterPageSizeSetting();
  const save = useSetRegisterPageSize();
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="rps-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="rps-loading" />;
  const s = q.data;
  const value = draft ?? String(s.page_size);
  const n = Number(value);
  const dirty = draft !== null && n !== s.page_size;
  return (
    <section className="card space-y-3 p-4" data-testid="card-register-page-size">
      <UnsavedGuard scope="settings" dirty={dirty && Number.isInteger(n)} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { page_size: n, reason } }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      <div><h2 className="font-bold">{t("registerPageSize.title")}</h2><p className="text-sm text-mute">{t("registerPageSize.note")}</p></div>
      <div className="flex items-center gap-2">
        <input type="number" dir="ltr" className="input w-24" min={10} max={200} step={1} aria-label={t("registerPageSize.title")}
          data-testid="rps-input" value={value} onChange={(e) => setDraft(e.target.value)} />
        <span className="text-sm text-mute">{t("registerPageSize.bounds")}</span>
      </div>
      <FieldErr errs={errs} path="/page_size" />
      {s.updated_at && <p className="text-xs text-mute">{t("registerPageSize.updated", { at: s.updated_at })}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="rps-save" disabled={!dirty || !Number.isInteger(n)} onClick={() => setOpen(true)}>{t("common.save")}</button>
        <button type="button" className="btn" data-testid="rps-discard" disabled={draft === null} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
      </div>
      {save.isError && !Object.keys(errs).length && <p role="alert" className="text-sm text-lateInk" data-testid="rps-save-error">{errText(save.error, t)}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="rps-dialog" title={t("registerPageSize.title")} busy={save.isPending}
          error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) =>
            save.mutate({ version: s.version, body: { page_size: n, reason } }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
