import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSaveSnagSeverities, useSnagSeverities } from "@/api/qc";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { UnsavedGuard } from "@/lib/unsavedGuard";

interface Row { code: string; name_en: string; name_ar: string; blocks: boolean; is_active: boolean; in_use: boolean; fresh: boolean }
const CODE = /^[A-Z][A-Z0-9_]{1,30}$/;

/**
 * Settings, Documents, QC snag severities (C3-06, contract 0.12.4 Q233): the catalogue of severities of QC snags. A severity cannot be removed (deactivate it); an open snag of a
 * blocking severity blocks when its type blocks by severity. Own save, reason, If-Match and audit row. The Severity list of Settings, Lists mirrors this catalogue.
 */
export function SnagSeveritiesSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSnagSeverities();
  const save = useSaveSnagSeverities();
  const [draft, setDraft] = useState<Row[] | null>(null);
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="snag-sev-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="snag-sev-loading" />;
  const s = q.data;
  const rows: Row[] = draft ?? s.items.map((x) => ({ code: x.code, name_en: x.name_en, name_ar: x.name_ar ?? "", blocks: x.blocks, is_active: x.is_active, in_use: !!x.in_use, fresh: false }));
  const set = (i: number, p: Partial<Row>) => setDraft(rows.map((r, k) => (k === i ? { ...r, ...p } : r)));
  const move = (i: number, d: -1 | 1) => { const n = [...rows]; const j = i + d; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j]!, n[i]!]; setDraft(n); };
  const dup = CODE.test(code) && rows.some((r) => r.code === code);
  const bad = rows.some((r) => r.name_en.trim().length < 2) || !rows.some((r) => r.is_active);
  const body = () => ({ items: rows.map((r) => ({ code: r.code, name_en: r.name_en.trim(), name_ar: r.name_ar.trim() || null, blocks: r.blocks, is_active: r.is_active })) });
  return (
    <div className="space-y-4" data-testid="page-snag-severities">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t("snagSev.title")}</h2><p className="text-sm text-mute">{t("snagSev.note")}</p></div>
        <table className="w-full text-sm" data-testid="snag-sev-table">
          <thead><tr className="text-start text-mute"><th className="text-start">{t("snagSev.code")}</th><th className="text-start">{t("snagSev.name_en")}</th><th className="text-start">{t("snagSev.name_ar")}</th><th>{t("snagSev.blocks")}</th><th>{t("snagSev.active")}</th><th><span className="sr-only">{t("snagSev.order")}</span></th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.code} className="border-t border-line" data-testid={`snag-sev-row-${r.code}`}>
                <td className="py-1 font-mono" dir="ltr">{r.code}{r.in_use && <span className="ms-1 text-xs text-mute">{t("snagSev.in_use")}</span>}</td>
                <td><input className="input w-40" aria-label={`${r.code} ${t("snagSev.name_en")}`} data-testid={`snag-sev-en-${r.code}`} value={r.name_en} onChange={(e) => set(i, { name_en: e.target.value })} /></td>
                <td><input className="input w-40" dir="rtl" aria-label={`${r.code} ${t("snagSev.name_ar")}`} data-testid={`snag-sev-ar-${r.code}`} value={r.name_ar} onChange={(e) => set(i, { name_ar: e.target.value })} /></td>
                <td className="text-center"><input type="checkbox" aria-label={`${r.code} ${t("snagSev.blocks")}`} data-testid={`snag-sev-blocks-${r.code}`} checked={r.blocks} onChange={(e) => set(i, { blocks: e.target.checked })} /></td>
                <td className="text-center"><input type="checkbox" aria-label={`${r.code} ${t("snagSev.active")}`} data-testid={`snag-sev-active-${r.code}`} checked={r.is_active} onChange={(e) => set(i, { is_active: e.target.checked })} /></td>
                <td className="whitespace-nowrap">
                  <button type="button" className="btn" aria-label={t("snagSev.up")} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                  <button type="button" className="btn" aria-label={t("snagSev.down")} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>↓</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-wrap items-end gap-2">
          <label className="block text-sm"><span className="font-semibold">{t("snagSev.new_code")}</span>
            <input dir="ltr" className="input mt-1 w-40" data-testid="snag-sev-new-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} /></label>
          <button type="button" className="btn" data-testid="snag-sev-add" disabled={!CODE.test(code) || dup || rows.length >= 30}
            onClick={() => { setDraft([...rows, { code, name_en: "", name_ar: "", blocks: false, is_active: true, in_use: false, fresh: true }]); setCode(""); }}>{t("snagSev.add")}</button>
        </div>
        {code && !CODE.test(code) && <p className="text-xs text-lateInk">{t("snagSev.code_bad")}</p>}
        {dup && <p className="text-xs text-lateInk">{t("snagSev.code_dup")}</p>}
        {bad && <p role="alert" className="text-xs text-lateInk" data-testid="snag-sev-invalid">{t("snagSev.invalid")}</p>}
      </section>
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="snag-sev-save" disabled={!draft || bad} onClick={() => setOpen(true)}>{t("common.save")}</button>
        <button type="button" className="btn" data-testid="snag-sev-discard" disabled={!draft} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
      </div>
      <UnsavedGuard scope="settings" dirty={!!draft && !bad} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, reason, ...body() }, { onSuccess: () => { toast(t("settings.audited")); setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="snag-sev-dialog" title={t("snagSev.title")} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, reason, ...body() }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })} />
      )}
    </div>
  );
}
