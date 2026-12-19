import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useRegisterDefaultSortSetting, useSetRegisterDefaultSort, type RegisterDefaultSort } from "@/api/registerDefaultSort";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { FieldErr } from "./Calendar";

const SORTS: RegisterDefaultSort["sort"][] = ["newest", "oldest"];

/**
 * Settings, Registers, Columns, the default-sort card (contract 0.15.4074, SET-PROP-8): the order of every register record list
 * by creation time. Newest first is the order the code used before, so nothing changes until an admin saves. Own save with a
 * reason, If-Match and one audit row.
 */
export function RegisterDefaultSortCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useRegisterDefaultSortSetting();
  const save = useSetRegisterDefaultSort();
  const [draft, setDraft] = useState<RegisterDefaultSort["sort"] | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="rds-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="rds-loading" />;
  const s = q.data;
  const value = draft ?? s.sort;
  const dirty = draft !== null && draft !== s.sort;
  return (
    <section className="card space-y-3 p-4" data-testid="card-register-default-sort">
      <div><h2 className="font-bold">{t("registerDefaultSort.title")}</h2><p className="text-sm text-mute">{t("registerDefaultSort.note")}</p></div>
      <select className="input w-56" aria-label={t("registerDefaultSort.title")} data-testid="rds-select" value={value} onChange={(e) => setDraft(e.target.value as RegisterDefaultSort["sort"])}>
        {SORTS.map((k) => <option key={k} value={k}>{t(`registerDefaultSort.${k}`)}</option>)}
      </select>
      <FieldErr errs={errs} path="/sort" />
      {s.updated_at && <p className="text-xs text-mute">{t("registerDefaultSort.updated", { at: s.updated_at })}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="rds-save" disabled={!dirty} onClick={() => setOpen(true)}>{t("common.save")}</button>
        <button type="button" className="btn" data-testid="rds-discard" disabled={draft === null} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
      </div>
      {save.isError && !Object.keys(errs).length && <p role="alert" className="text-sm text-lateInk" data-testid="rds-save-error">{errText(save.error, t)}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="rds-dialog" title={t("registerDefaultSort.title")} busy={save.isPending}
          error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) =>
            save.mutate({ version: s.version, body: { sort: value, reason } }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
