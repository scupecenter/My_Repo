import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { relationTypeKey, useRelationTypes, useSetRelationTypes, type RelationTypeDef } from "@/api/relationTypes";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";

const SEEDED = ["blocks", "duplicates", "relates"];

/**
 * Settings, Registers, Relation types (contract 0.15.4996). The types a record can be related by (blocks, duplicates, relates and the ones added here), each with
 * its label and the label seen from the other record, in both languages. A blocking type drives the loop check and the "blocked by an open record" warning.
 * A type is switched off, not removed, once relations use it; the three seeded types stay. Needs admin.settings edit and a reason.
 */
export function RelationTypesSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useRelationTypes();
  const set = useSetRelationTypes();
  const [draft, setDraft] = useState<RelationTypeDef[] | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-reltypes"><QueryFallback queries={[q]} testid="reltypes-loading" /></section>;
  const s = q.data;
  const rows = draft ?? s.types;
  const change = (i: number, patch: Partial<RelationTypeDef>) => setDraft(rows.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const invalid = rows.some((x) => [x.label_en, x.label_ar, x.inverse_label_en, x.inverse_label_ar].some((v) => v.trim() === ""));
  const body = (reason: string) => ({ types: rows.map((x) => ({ ...x, label_en: x.label_en.trim(), label_ar: x.label_ar.trim(), inverse_label_en: x.inverse_label_en.trim(), inverse_label_ar: x.inverse_label_ar.trim() })), reason });
  const field = (i: number, k: "label_en" | "label_ar" | "inverse_label_en" | "inverse_label_ar", ar: boolean) => (
    <label className="block space-y-1"><span className="text-xs font-semibold text-mute">{t(`reltypes.${k}`)}</span>
      <input className="input w-full" dir={ar ? "rtl" : undefined} maxLength={60} data-testid={`reltype-${k}-${rows[i]!.key}`} value={rows[i]![k]} onChange={(e) => change(i, { [k]: e.target.value })} /></label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="page-reltypes">
      <h2 className="font-bold">{t("reltypes.title")}</h2>
      <p className="text-sm text-mute">{t("reltypes.note")}</p>
      <p className="mono text-xs text-mute" data-testid="reltypes-version">
        {t("scopeMatch.version", { version: s.version })}
        {draft && <span className="chip ms-2">{t("scopeMatch.unsaved")}</span>}
      </p>
      <ul className="space-y-3">
        {rows.map((x, i) => (
          <li key={x.key} className="space-y-2 rounded-lg border border-line p-3" data-testid={`reltype-row-${x.key}`}>
            <div className="mono text-xs text-mute">{x.key}{SEEDED.includes(x.key) ? ` · ${t("reltypes.seeded")}` : ""}</div>
            <div className="grid gap-2 md:grid-cols-2">{field(i, "label_en", false)}{field(i, "label_ar", true)}{field(i, "inverse_label_en", false)}{field(i, "inverse_label_ar", true)}</div>
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" data-testid={`reltype-blocking-${x.key}`} checked={x.blocking} disabled={x.key === "blocks"} onChange={(e) => change(i, { blocking: e.target.checked })} />{t("reltypes.blocking")}</label>
              <label className="flex items-center gap-2"><input type="checkbox" data-testid={`reltype-active-${x.key}`} checked={x.active} onChange={(e) => change(i, { active: e.target.checked })} />{t("reltypes.active")}</label>
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button className="btn" data-testid="reltype-add" disabled={rows.length >= 30}
          onClick={() => setDraft([...rows, { key: relationTypeKey("type", rows.map((x) => x.key)), label_en: "", label_ar: "", inverse_label_en: "", inverse_label_ar: "", blocking: false, active: true }])}>
          <Plus size={16} aria-hidden="true" /> {t("reltypes.add")}
        </button>
        <button className="btn btn-accent" data-testid="reltype-save" disabled={!draft || invalid} onClick={() => setOpen(true)}>{t("common.save")}</button>
        {draft && <button className="btn" data-testid="reltype-discard" onClick={() => setDraft(null)}>{t("common.cancel")}</button>}
      </div>
      <UnsavedGuard scope="settings" dirty={!!draft} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: s.version, body: body(reason) }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      <FormDialog inline open={open} onClose={() => setOpen(false)} title={t("reltypes.save_title")} testid="reltype-save-dialog" busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
        onSubmit={(reason) => set.mutate({ version: s.version, body: body(reason) }, { onSuccess: () => { setDraft(null); setOpen(false); toast(t("settings.audited")); } })} />
    </section>
  );
}
