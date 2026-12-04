import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useCurrencies, useSetCurrencies, type Currencies } from "@/api/currencies";
import { useOrgCurrency, useSetOrgCurrency } from "@/api/orgCurrency";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { fmtMoney } from "@/lib/money";
import { FieldErr } from "./Calendar";

type Row = Currencies["list"][number];
type Position = "locale" | "before" | "after";
type Draft = { base: string; list: Row[]; position: Position };
const POSITIONS: Position[] = ["locale", "before", "after"];

/**
 * Settings, Screens, Currencies (contract 0.15.2775, stage 1): the list of currencies and the base currency, the setting org.currencies. Display only: amounts are stored as entered and nothing is
 * converted. One screen for the list (org.currencies, 0.15.2775) and the base currency with the side of its mark (org.currency, 0.15.2779): the base is the default for every amount that names no
 * currency. One Save with one reason: the list is saved first (it checks the base is listed and active), then the base; each keeps its own If-Match and audit row.
 */
export function CurrenciesSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useCurrencies();
  const save = useSetCurrencies();
  const oq = useOrgCurrency();
  const osave = useSetOrgCurrency();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  const oerrs = fieldErrors(osave.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="cur-error">{errText(q.error, t)}</p>;
  if (!q.data || !oq.data) return <QueryFallback queries={[q, oq]} testid="cur-loading" />;
  const s = q.data;
  const o = oq.data;
  const stored: Draft = { base: o.version > 0 ? o.code : s.base, list: s.list, position: o.symbol_position as Position };
  const d: Draft = draft ?? stored;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(stored);
  const listChanged = d.base !== s.base || JSON.stringify(d.list) !== JSON.stringify(s.list);
  const orgChanged = d.base !== o.code || d.position !== o.symbol_position;
  const busy = save.isPending || osave.isPending;
  const submit = (reason: string) => {
    const done = () => { toast(t("settings.audited")); setOpen(false); setDraft(null); };
    const saveOrg = () => (orgChanged ? osave.mutate({ version: o.version, body: { code: d.base, symbol_position: d.position, reason } }, { onSuccess: done }) : done());
    if (listChanged) save.mutate({ version: s.version, body: { base: d.base, list: d.list, reason } }, { onSuccess: saveOrg });
    else saveOrg();
  };
  const patch = (i: number, p: Partial<Row>) => setDraft({ ...d, list: d.list.map((r, k) => (k === i ? { ...r, ...p } : r)) });
  const add = () => setDraft({ ...d, list: [...d.list, { code: "", symbol: "", decimals: 2, active: true, symbol_after: false }] });
  const drop = (i: number) => setDraft({ ...d, list: d.list.filter((_, k) => k !== i) });
  const sample = (r: Row) => { try { return r.code.length === 3 ? fmtMoney(1234.5, i18n.language, r.code) : ""; } catch { return ""; } };
  return (
    <div className="space-y-4" data-testid="page-currencies">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t("currencies.title")}</h2><p className="text-sm text-mute">{t("currencies.note")}</p></div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-start text-mute">
              <th className="p-1 text-start">{t("currencies.base")}</th><th className="p-1 text-start">{t("currencies.code")}</th><th className="p-1 text-start">{t("currencies.symbol")}</th>
              <th className="p-1 text-start">{t("currencies.decimals")}</th><th className="p-1 text-start">{t("currencies.after")}</th><th className="p-1 text-start">{t("currencies.active")}</th>
              <th className="p-1 text-start">{t("currencies.sample")}</th><th />
            </tr></thead>
            <tbody>
              {d.list.map((r, i) => (
                <tr key={i} data-testid={`cur-row-${i}`}>
                  <td className="p-1"><input type="radio" name="cur-base" aria-label={t("currencies.base")} data-testid={`cur-base-${i}`} checked={d.base === r.code && r.code !== ""} onChange={() => setDraft({ ...d, base: r.code })} /></td>
                  <td className="p-1"><input dir="ltr" className="input w-20 font-mono uppercase" maxLength={3} aria-label={t("currencies.code")} data-testid={`cur-code-${i}`} value={r.code} onChange={(e) => { const code = e.target.value.toUpperCase(); setDraft({ base: d.base === r.code ? code : d.base, position: d.position, list: d.list.map((x, k) => (k === i ? { ...x, code } : x)) }); }} /><FieldErr errs={errs} path={`/list/${i}/code`} /></td>
                  <td className="p-1"><input dir="auto" className="input w-20" maxLength={8} aria-label={t("currencies.symbol")} data-testid={`cur-symbol-${i}`} value={r.symbol} onChange={(e) => patch(i, { symbol: e.target.value })} /></td>
                  <td className="p-1"><select className="input w-16" aria-label={t("currencies.decimals")} data-testid={`cur-decimals-${i}`} value={r.decimals} onChange={(e) => patch(i, { decimals: Number(e.target.value) })}>{[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}</select></td>
                  <td className="p-1"><input type="checkbox" aria-label={t("currencies.after")} data-testid={`cur-after-${i}`} checked={r.symbol_after} onChange={(e) => patch(i, { symbol_after: e.target.checked })} /></td>
                  <td className="p-1"><input type="checkbox" aria-label={t("currencies.active")} data-testid={`cur-active-${i}`} checked={r.active} onChange={(e) => patch(i, { active: e.target.checked })} /></td>
                  <td className="p-1" dir="ltr"><bdi className="font-mono">{sample(r)}</bdi></td>
                  <td className="p-1"><button type="button" className="btn" data-testid={`cur-drop-${i}`} disabled={d.list.length <= 1 || d.base === r.code} onClick={() => drop(i)}>{t("common.remove")}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <label className="block text-sm">
          <span className="font-semibold">{t("orgCurrency.position")}</span>
          <select className="input mt-1 w-48" data-testid="cur-position" value={d.position} onChange={(e) => setDraft({ ...d, position: e.target.value as Position })}>
            {POSITIONS.map((p) => <option key={p} value={p}>{t(`orgCurrency.pos_${p}`)}</option>)}
          </select>
          <span className="block text-xs text-mute">{t("orgCurrency.position_hint")}</span>
          <FieldErr errs={oerrs} path="/symbol_position" />
        </label>
        <FieldErr errs={errs} path="/base" />
        <FieldErr errs={oerrs} path="/code" />
        <FieldErr errs={errs} path="/list" />
        <button type="button" className="btn" data-testid="cur-add" disabled={d.list.length >= 30} onClick={add}>{t("currencies.add")}</button>
        {s.updated_at && <p className="text-xs text-mute">{t("currencies.updated", { at: s.updated_at })}</p>}
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="cur-save" disabled={!dirty} onClick={() => setOpen(true)}>{t("common.save")}</button>
          <button type="button" className="btn" data-testid="cur-discard" disabled={!draft} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
        </div>
      </section>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="cur-dialog" title={t("currencies.title")} busy={busy} error={(save.isError && !Object.keys(errs).length ? errText(save.error, t) : null) ?? (osave.isError && !Object.keys(oerrs).length ? errText(osave.error, t) : null)}
          onSubmit={submit} />
      )}
    </div>
  );
}
