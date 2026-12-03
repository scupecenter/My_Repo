import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrgCurrency, useSetOrgCurrency, type OrgCurrency } from "@/api/orgCurrency";
import { errText, FormDialog } from "@/components/FormDialog";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { FieldErr } from "./Calendar";

type Draft = { code: string; symbol_position: "locale" | "before" | "after" };
const POSITIONS = ["locale", "before", "after"] as const;
const sample = (d: Draft, lang: string): string => {
  try {
    const nf = new Intl.NumberFormat(lang === "ar" ? "ar-LY-u-nu-latn" : "en-US", { style: "currency", currency: d.code, minimumFractionDigits: 0, maximumFractionDigits: 3 });
    if (d.symbol_position === "locale") return nf.format(12500);
    const parts = nf.formatToParts(12500);
    const mark = parts.filter((p) => p.type === "currency").map((p) => p.value).join("");
    const body = parts.filter((p) => p.type !== "currency").map((p) => p.value).join("").trim();
    return d.symbol_position === "before" ? `${mark} ${body}` : `${body} ${mark}`;
  } catch { return ""; }
};

/**
 * Settings, Screens, Finance hub (contract 0.15.2779): the organisation currency, the new setting org.currency (code and side of the mark). The Finance hub, the dashboard, the
 * panels and every money column without a code of its own show amounts in it. Display only: no amount is converted. Own save, reason, If-Match and audit row.
 */
export function OrgCurrencySettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useOrgCurrency();
  const save = useSetOrgCurrency();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="org-cur-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="org-cur-loading" />;
  const s: OrgCurrency = q.data;
  const v: Draft = draft ?? { code: s.code, symbol_position: s.symbol_position as Draft["symbol_position"] };
  const valid = /^[A-Z]{3}$/.test(v.code);
  const dirty = !!draft && (v.code !== s.code || v.symbol_position !== s.symbol_position);
  const body = (reason: string) => ({ code: v.code, symbol_position: v.symbol_position, reason });
  return (
    <div className="space-y-4" data-testid="page-org-currency">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t("orgCurrency.title")}</h2><p className="text-sm text-mute">{t("orgCurrency.note")}</p></div>
        <div className="flex flex-wrap gap-4">
          <label className="block text-sm">
            <span className="font-semibold">{t("orgCurrency.code")}</span>
            <input dir="ltr" className="input mt-1 w-28 font-mono uppercase" maxLength={3} data-testid="org-cur-code" value={v.code} onChange={(e) => setDraft({ ...v, code: e.target.value.toUpperCase() })} aria-invalid={!valid || undefined} />
            <span className="block text-xs text-mute">{t("orgCurrency.code_hint", { def: s.default_code })}</span>
            <FieldErr errs={errs} path="/code" />
          </label>
          <label className="block text-sm">
            <span className="font-semibold">{t("orgCurrency.position")}</span>
            <select className="input mt-1 w-48" data-testid="org-cur-position" value={v.symbol_position} onChange={(e) => setDraft({ ...v, symbol_position: e.target.value as Draft["symbol_position"] })}>
              {POSITIONS.map((p) => <option key={p} value={p}>{t(`orgCurrency.pos_${p}`)}</option>)}
            </select>
            <FieldErr errs={errs} path="/symbol_position" />
          </label>
        </div>
        {!valid && <p role="alert" className="text-xs text-lateInk" data-testid="org-cur-invalid">{t("orgCurrency.invalid")}</p>}
        <p className="text-sm" data-testid="org-cur-sample">{t("orgCurrency.sample")} <span dir="ltr" className="font-mono">{valid ? sample(v, i18n.language) : ""}</span></p>
        {s.updated_at && <p className="text-xs text-mute">{t("orgCurrency.updated", { at: s.updated_at })}</p>}
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="org-cur-save" disabled={!dirty || !valid} onClick={() => setOpen(true)}>{t("common.save")}</button>
          <button type="button" className="btn" data-testid="org-cur-discard" disabled={!draft} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
        </div>
      </section>
      <UnsavedGuard scope="settings" dirty={dirty && valid} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: body(reason) }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="org-cur-dialog" title={t("orgCurrency.title")} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: body(reason) }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })} />
      )}
    </div>
  );
}
