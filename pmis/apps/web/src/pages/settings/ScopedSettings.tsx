import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDeleteScopedSetting, useSaveScopedSetting, useResolvedSetting, useResolvedSettings, useScopedSettings, type ScopedOwner, type SettingScope } from "@/api/scopedSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { FieldErr } from "./Calendar";

const SCOPES: SettingScope[] = ["system", "global", "project", "user", "device"];
type Tab = SettingScope | "effective";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));

/**
 * Settings, Data, Settings lists (P-18, contract 0.15.9152): the four lists of scoped values (system defaults, one project, one user, one device) and the global list from the
 * `settings` table, read only. The value a person sees is resolved user, then device, then project, then global, then system. Every save and delete has a reason and one audit row.
 */
export function ScopedSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("system");
  const scope: SettingScope = tab === "effective" ? "system" : tab;
  const setScope = (s: Tab) => setTab(s);
  const [ownerText, setOwnerText] = useState("");
  const owner: ScopedOwner = scope === "project" ? { project: ownerText.trim() } : scope === "user" ? { user: ownerText.trim() } : scope === "device" ? { device: ownerText.trim() } : {};
  const needsOwner = scope === "project" || scope === "user" || scope === "device";
  const ownerOk = !needsOwner || (scope === "project" ? ownerText.trim().length >= 2 : scope === "user" ? UUID.test(ownerText.trim()) : ownerText.trim().length >= 1);
  const q = useScopedSettings(scope, owner, ownerOk && tab !== "effective");
  const keys = (q.data?.items ?? []).map((it) => it.key);
  const eff = useResolvedSettings(keys, { project: scope === "project" ? ownerText.trim() : undefined, device: scope === "device" ? ownerText.trim() : undefined }, tab !== "effective" && !!q.data);
  const effOf = new Map((eff.data?.items ?? []).map((r) => [r.key, r]));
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
            <button key={s} type="button" role="tab" aria-selected={tab === s} className={`btn ${tab === s ? "btn-accent" : ""}`} data-testid={`scoped-tab-${s}`}
              onClick={() => { setScope(s); setOwnerText(""); setEdit(null); }}>{t(`scopedSettings.scope_${s}`)}</button>
          ))}
          <button type="button" role="tab" aria-selected={tab === "effective"} className={`btn ${tab === "effective" ? "btn-accent" : ""}`} data-testid="scoped-tab-effective"
            onClick={() => { setTab("effective"); setOwnerText(""); setEdit(null); }}>{t("scopedSettings.scope_effective")}</button>
        </div>
        {tab !== "effective" && needsOwner && (
          <label className="block text-sm">
            <span className="font-semibold">{t(`scopedSettings.owner_${scope}`)}</span>
            <input dir="ltr" className="input mt-1 w-full max-w-md" data-testid="scoped-owner" value={ownerText} onChange={(e) => setOwnerText(e.target.value)} aria-invalid={(ownerText !== "" && !ownerOk) || undefined} />
            <span className="block text-xs text-mute">{t(`scopedSettings.owner_${scope}_hint`)}</span>
          </label>
        )}
        {tab !== "effective" && !writable && <p className="text-xs text-mute" data-testid="scoped-global-note">{t("scopedSettings.global_note")}</p>}
      </section>
      {tab === "effective" ? <EffectiveValue /> : needsOwner && !ownerOk ? (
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
              <thead><tr className="text-start"><th className="text-start">{t("scopedSettings.col_key")}</th><th className="text-start">{t("scopedSettings.col_value")}</th><th className="text-start">{t("scopedSettings.col_updated")}</th><th className="text-start" data-testid="scoped-col-effective">{t("scopedSettings.col_effective")}</th><th /></tr></thead>
              <tbody>
                {q.data.items.map((it) => (
                  <tr key={it.key} data-testid={`scoped-row-${it.key}`}>
                    <td dir="ltr" className="font-mono">{it.key}</td>
                    <td dir="ltr" className="font-mono break-all">{show(it.value)}</td>
                    <td dir="ltr" className="text-xs text-mute">{it.updated_at ?? ""}</td>
                    <td className="text-xs" data-testid={`scoped-effective-${it.key}`}>{(() => {
                      const r = effOf.get(it.key);
                      if (!r) return eff.isError ? "-" : "";
                      if (!r.found || !r.scope) return t("scopedSettings.effective_none_short");
                      return r.scope === scope ? t(`scopedSettings.scope_${r.scope}`) : `${t(`scopedSettings.scope_${r.scope}`)}: ${show(r.value)}`;
                    })()}</td>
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
            <input dir="ltr" className="input mt-1 w-full" data-testid="scoped-key" readOnly={!edit.isNew} value={edit.key} onChange={(e) => setEdit({ ...edit, key: e.target.value })} />
            <FieldErr errs={errs} path="/key" />
          </label>
          <label className="mt-2 block text-sm">
            <span className="font-semibold">{t("scopedSettings.col_value")}</span>
            <textarea dir="ltr" className="input mt-1 w-full font-mono" rows={3} data-testid="scoped-value" value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })} aria-invalid={(edit.value !== "" && !parsed.ok) || undefined} />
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

/** The Effective tab (P-18): the value a key resolves to for the signed-in admin and the layer it comes from, optionally for one project and one device. Read only. */
function EffectiveValue() {
  const { t } = useTranslation();
  const [key, setKey] = useState("");
  const [project, setProject] = useState("");
  const [device, setDevice] = useState("");
  const k = key.trim();
  const q = useResolvedSetting(k, { project: project.trim() || undefined, device: device.trim() || undefined }, true);
  const none = q.isError && (q.error as { status?: number }).status === 404;
  return (
    <section className="card space-y-3 p-4" data-testid="effective-panel">
      <p className="text-sm text-mute">{t("scopedSettings.effective_note")}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm"><span className="font-semibold">{t("scopedSettings.col_key")}</span>
          <input dir="ltr" className="input mt-1 w-full" data-testid="effective-key" value={key} onChange={(e) => setKey(e.target.value)} /></label>
        <label className="block text-sm"><span className="font-semibold">{t("scopedSettings.owner_project")}</span>
          <input dir="ltr" className="input mt-1 w-full" data-testid="effective-project" value={project} onChange={(e) => setProject(e.target.value)} /></label>
        <label className="block text-sm"><span className="font-semibold">{t("scopedSettings.owner_device")}</span>
          <input dir="ltr" className="input mt-1 w-full" data-testid="effective-device" value={device} onChange={(e) => setDevice(e.target.value)} /></label>
      </div>
      {!k ? (
        <p className="text-sm text-mute" data-testid="effective-need-key">{t("scopedSettings.effective_need_key")}</p>
      ) : q.isLoading ? (
        <p className="text-sm text-mute" data-testid="effective-loading">{t("scopedSettings.effective_loading")}</p>
      ) : none || (q.data && !q.data.found) ? (
        <p className="text-sm text-mute" data-testid="effective-none">{t("scopedSettings.effective_none")}</p>
      ) : q.isError ? (
        <p role="alert" className="text-lateInk" data-testid="effective-error">{errText(q.error, t)}</p>
      ) : q.data ? (
        <dl className="text-sm" data-testid="effective-result">
          <dt className="font-semibold">{t("scopedSettings.effective_value")}</dt>
          <dd dir="ltr" className="font-mono break-all" data-testid="effective-value">{show(q.data.value)}</dd>
          <dt className="mt-2 font-semibold">{t("scopedSettings.effective_layer")}</dt>
          <dd data-testid="effective-scope">{q.data.scope ? t(`scopedSettings.scope_${q.data.scope}`) : ""}</dd>
        </dl>
      ) : null}
    </section>
  );
}
