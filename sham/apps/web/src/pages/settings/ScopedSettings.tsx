import { useState } from "react";
import { fieldAria } from '@/lib/fields';
import { useTranslation } from "react-i18next";
import { useDeleteScopedSetting, useSaveScopedSetting, useScopedSettings, type ScopedOwner, type SettingScope } from "@/api/scopedSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { FieldErr } from "./Calendar";

const SCOPES: SettingScope[] = ["system", "global", "project", "user", "device"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));

/**
 * Settings, Data, Settings lists (P-18, contract 0.15.9152): the four lists of scoped values (system defaults, one project, one user, one device) and the global list from the
 * `settings` table, read only. The value a person sees is resolved user, then device, then project, then global, then system. Every save and delete has a reason and one audit row.
 */
export function ScopedSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const [scope, setScope] = useState<SettingScope>("system");
  const [ownerText, setOwnerText] = useState("");
  const owner: ScopedOwner = scope === "project" ? { project: ownerText.trim() } : scope === "user" ? { user: ownerText.trim() } : scope === "device" ? { device: ownerText.trim() } : {};
  const needsOwner = scope === "project" || scope === "user" || scope === "device";
  const ownerOk = !needsOwner || (scope === "project" ? ownerText.trim().length >= 2 : scope === "user" ? UUID.test(ownerText.trim()) : ownerText.trim().length >= 1);
  const q = useScopedSettings(scope, owner, ownerOk);
  const save = useSaveScopedSetting();
  const del = useDeleteScopedSetting();
  const [edit, setEdit] = useState<{ key: string; value: string; isNew: boolean } | null>(null);
  const [drop, setDrop] = useState<string | null>(null);
  const writable = scope !== "global";
  let parsed: { ok: true; v: unknown } | { ok: false } = { ok: false };
  if (edit) { try { parsed = { ok: true, v: JSON.parse(edit.value) }; } catch { parsed = { ok: false }; } }
  const errs = fieldErrors(save.error);

  return (
    <div className="space-y-4" data-testid="page-scoped-settings">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t("scopedSettings.title")}</h2><p className="text-sm text-mute">{t("scopedSettings.note")}</p></div>
        <div role="tablist" className="flex flex-wrap gap-2">
          {SCOPES.map((s) => (
            <button key={s} type="button" role="tab" aria-selected={scope === s} className={`btn ${scope === s ? "btn-accent" : ""}`} data-testid={`scoped-tab-${s}`}
              onClick={() => { setScope(s); setOwnerText(""); setEdit(null); }}>{t(`scopedSettings.scope_${s}`)}</button>
          ))}
        </div>
        {needsOwner && (
          <label className="block text-sm">
            <span className="font-semibold">{t(`scopedSettings.owner_${scope}`)}</span>
            <input dir="ltr" className="input mt-1 w-full max-w-md" data-testid="scoped-owner" value={ownerText} onChange={(e) => setOwnerText(e.target.value)} aria-invalid={(ownerText !== "" && !ownerOk) || undefined} />
            <span className="block text-xs text-mute">{t(`scopedSettings.owner_${scope}_hint`)}</span>
          </label>
        )}
        {!writable && <p className="text-xs text-mute" data-testid="scoped-global-note">{t("scopedSettings.global_note")}</p>}
      </section>
      {needsOwner && !ownerOk ? (
        <p className="card p-4 text-sm text-mute" data-testid="scoped-need-owner">{t("scopedSettings.need_owner")}</p>
      ) : q.isError ? (
        <p role="alert" className="card p-4 text-lateInk" data-testid="scoped-error">{errText(q.error, t)}</p>
      ) : !q.data ? (
        <QueryFallback queries={[q]} testid="scoped-loading" />
      ) : (
        <section className="card space-y-2 p-4">
          {q.data.items.length === 0 ? (
            <p className="text-sm text-mute" data-testid="scoped-empty">{t("scopedSettings.empty")}</p>
          ) : (
            <table className="w-full text-sm" data-testid="scoped-table">
              <caption className="sr-only">{t('scopedSettings.title')}</caption>
              <thead><tr className="text-start"><th className="text-start">{t("scopedSettings.col_key")}</th><th className="text-start">{t("scopedSettings.col_value")}</th><th className="text-start">{t("scopedSettings.col_updated")}</th><th /></tr></thead>
              <tbody>
                {q.data.items.map((it) => (
                  <tr key={it.key} data-testid={`scoped-row-${it.key}`}>
                    <td dir="ltr" className="font-mono">{it.key}</td>
                    <td dir="ltr" className="font-mono break-all">{show(it.value)}</td>
                    <td dir="ltr" className="text-xs text-mute">{it.updated_at ?? ""}</td>
                    <td className="space-x-2 text-end">
                      {writable && <button type="button" className="btn" data-testid={`scoped-edit-${it.key}`} onClick={() => { save.reset(); setEdit({ key: it.key, value: JSON.stringify(it.value), isNew: false }); }}>{t("scopedSettings.edit")}</button>}
                      {writable && <button type="button" className="btn" data-testid={`scoped-delete-${it.key}`} onClick={() => { del.reset(); setDrop(it.key); }}>{t("scopedSettings.delete")}</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {writable && <button type="button" className="btn btn-accent" data-testid="scoped-add" onClick={() => { save.reset(); setEdit({ key: "", value: "", isNew: true }); }}>{t("scopedSettings.add")}</button>}
        </section>
      )}
      {edit && (
        <FormDialog open onClose={() => setEdit(null)} testid="scoped-dialog" title={t(edit.isNew ? "scopedSettings.add" : "scopedSettings.edit")} busy={save.isPending}
          disabled={!edit.key.trim() || !parsed.ok} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => {
            if (!parsed.ok) return;
            save.mutate({ reason, key: edit.key.trim(), scope: scope as "system" | "project" | "user" | "device", ...owner, value: parsed.v }, { onSuccess: () => { toast(t("settings.audited")); setEdit(null); } });
          }}>
          <label className="block text-sm">
            <span className="font-semibold">{t("scopedSettings.col_key")}</span>
            <input dir="ltr" className="input mt-1 w-full" data-testid="scoped-key" readOnly={!edit.isNew} value={edit.key} onChange={(e) => setEdit({ ...edit, key: e.target.value })}  {...fieldAria(errs, '/key')}/>
            <FieldErr errs={errs} path="/key" />
          </label>
          <label className="mt-2 block text-sm">
            <span className="font-semibold">{t("scopedSettings.col_value")}</span>
            <textarea dir="ltr" className="input mt-1 w-full font-mono" rows={3} data-testid="scoped-value" value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })}  {...fieldAria(errs, '/value')}/>
            <span className="block text-xs text-mute">{t("scopedSettings.value_hint")}</span>
            {edit.value !== "" && !parsed.ok && <span role="alert" className="block text-xs text-lateInk" data-testid="scoped-value-invalid">{t("scopedSettings.value_invalid")}</span>}
            <FieldErr errs={errs} path="/value" />
          </label>
        </FormDialog>
      )}
      {drop && (
        <FormDialog open onClose={() => setDrop(null)} testid="scoped-drop-dialog" danger title={t("scopedSettings.delete_title", { key: drop })} busy={del.isPending} error={del.isError ? errText(del.error, t) : null}
          onSubmit={(reason) => del.mutate({ reason, key: drop, scope: scope as "system" | "project" | "user" | "device", ...owner }, { onSuccess: () => { toast(t("settings.audited")); setDrop(null); } })} />
      )}
    </div>
  );
}
