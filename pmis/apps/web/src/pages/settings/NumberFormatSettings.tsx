import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDisplayNumbers, useSetDisplayNumbers, type DisplayNumbersInput } from "@/api/displayNumbers";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { FieldErr } from "./Calendar";

/**
 * Settings, Screens, Number format (contract 0.15.3914, settings deep review item 22): the one organization number format shared by
 * the dashboard and the tables. Each default is the behavior the screens had before, so nothing changes until a value is saved. The
 * dashboard keeps its own choice (Settings > Screens > Dashboard) as the more specific one. Read-only without the settings edit right.
 */
export function NumberFormatSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useDisplayNumbers();
  const save = useSetDisplayNumbers();
  const [draft, setDraft] = useState<DisplayNumbersInput | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="number-format-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="number-format-loading" />;
  const s = q.data;
  const v: DisplayNumbersInput = draft ?? { grouping: s.grouping, arabic_digits: s.arabic_digits, na_label: s.na_label };
  const ro = !s.can_edit;
  const bad = v.na_label.length > 20;
  return (
    <div className="space-y-4" data-testid="page-number-format">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t("numberFormat.title")}</h2><p className="text-sm text-mute">{t("numberFormat.note")}</p></div>
        <label className="flex items-start gap-2 text-sm" title={t("numberFormat.grouping_hint", { def: t(s.defaults.grouping ? "numberFormat.on" : "numberFormat.off") })}>
          <input type="checkbox" className="mt-1" data-testid="number-format-grouping" checked={v.grouping} disabled={ro} onChange={(e) => setDraft({ ...v, grouping: e.target.checked })} />
          <span><span className="font-semibold">{t("numberFormat.grouping")}</span><span className="block text-xs text-mute">{t("numberFormat.grouping_hint", { def: t(s.defaults.grouping ? "numberFormat.on" : "numberFormat.off") })}</span></span>
        </label>
        <label className="flex items-start gap-2 text-sm" title={t("numberFormat.arabic_digits_hint", { def: t(s.defaults.arabic_digits ? "numberFormat.on" : "numberFormat.off") })}>
          <input type="checkbox" className="mt-1" data-testid="number-format-arabic-digits" checked={v.arabic_digits} disabled={ro} onChange={(e) => setDraft({ ...v, arabic_digits: e.target.checked })} />
          <span><span className="font-semibold">{t("numberFormat.arabic_digits")}</span><span className="block text-xs text-mute">{t("numberFormat.arabic_digits_hint", { def: t(s.defaults.arabic_digits ? "numberFormat.on" : "numberFormat.off") })}</span></span>
        </label>
        <label className="block text-sm" title={t("numberFormat.na_label_hint")}>
          <span className="font-semibold">{t("numberFormat.na_label")}</span>
          <input type="text" className="input mt-1 w-48" data-testid="number-format-na-label" disabled={ro} placeholder="–"
            value={v.na_label} onChange={(e) => setDraft({ ...v, na_label: e.target.value })} />
          <span className="block text-xs text-mute">{t("numberFormat.na_label_hint")}</span>
          <FieldErr errs={errs} path="/na_label" />
        </label>
        <p className="text-sm text-mute" data-testid="number-format-preview">{t("numberFormat.preview", { n: v.grouping ? "12,345.6" : "12345.6", na: v.na_label || "–" })}</p>
      </section>
      {s.updated_by && <p className="text-xs text-mute">{t("tstd.settings_updated", { name: s.updated_by.display_name, at: s.updated_at ?? "" })}</p>}
      {!ro && (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="number-format-save" disabled={!draft || bad} onClick={() => setOpen(true)}>{t("common.save")}</button>
          <button type="button" className="btn" data-testid="number-format-discard" disabled={!draft} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
        </div>
      )}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="number-format-dialog" title={t("numberFormat.title")} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { ...v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })} />
      )}
    </div>
  );
}
