import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useRegisterDefs } from "@/api/registers";
import { useSiteRollupsSettings, useSetSiteRollups, type SiteRollupEntry } from "@/api/siteRollups";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

const KINDS = ["count", "sum", "avg", "min", "max", "latest"] as const;

/** Site rollup cards catalogue (migration 9534, F11): which read-only figures the site page shows from its register records.
 *  At most 20; kind count needs no field, latest reads the newest approved record, the rest need a numeric field. Own save, reason, audit. */
export function SiteRollups() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useSiteRollupsSettings();
  const set = useSetSiteRollups();
  const defs = useRegisterDefs();
  const blank: SiteRollupEntry = { key: "", register_key: "", label_en: "", label_ar: "", kind: "count" };
  const [draft, setDraft] = useState<SiteRollupEntry[] | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="site-rollups-loading" />
      </fieldset>
    );
  const s = q.data;
  const entries = draft ?? s.entries;
  const dirty = draft !== null;
  const ready = entries.every((e) => /^[a-z][a-z0-9_]{0,39}$/.test(e.key) && e.register_key && e.label_en.trim() && e.label_ar.trim() && (e.kind === "count" || (e.field ?? "").trim()));
  const upd = (i: number, patch: Partial<SiteRollupEntry>) => setDraft(entries.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="site-rollups-settings">
      <legend className="px-1 text-sm font-semibold">{t("siteRollups.title")}</legend>
      <p className="text-xs text-mute">{t("siteRollups.note")}</p>
      <p className="mono text-xs text-mute" data-testid="site-rollups-version">{t("scopeMatch.version", { version: s.version })}</p>
      {entries.map((e, i) => (
        <div key={i} className="flex flex-wrap items-end gap-2 rounded-md border border-line p-2" data-testid={`site-rollups-entry-${i}`}>
          <label className="block text-xs">{t("siteRollups.key")}
            <input className="input mt-1 w-32" data-testid={`site-rollups-key-${i}`} value={e.key} disabled={!s.can_edit}
              onChange={(ev) => upd(i, { key: ev.target.value })} /></label>
          <label className="block text-xs">{t("siteRollups.register")}
            <select className="input mt-1 w-48" data-testid={`site-rollups-register-${i}`} value={e.register_key} disabled={!s.can_edit}
              onChange={(ev) => upd(i, { register_key: ev.target.value })}>
              <option value="">{t("siteRollups.register")}</option>
              {(defs.data ?? []).map((d) => <option key={d.register_key} value={d.register_key}>{(i18n.language === "ar" && d.name_ar) || d.name_en}</option>)}
            </select></label>
          <label className="block text-xs">{t("siteRollups.label_en")}
            <input className="input mt-1 w-40" data-testid={`site-rollups-label-en-${i}`} value={e.label_en} disabled={!s.can_edit}
              onChange={(ev) => upd(i, { label_en: ev.target.value })} /></label>
          <label className="block text-xs">{t("siteRollups.label_ar")}
            <input className="input mt-1 w-40" dir="rtl" data-testid={`site-rollups-label-ar-${i}`} value={e.label_ar} disabled={!s.can_edit}
              onChange={(ev) => upd(i, { label_ar: ev.target.value })} /></label>
          <label className="block text-xs">{t("siteRollups.kind")}
            <select className="input mt-1 w-28" data-testid={`site-rollups-kind-${i}`} value={e.kind} disabled={!s.can_edit}
              onChange={(ev) => upd(i, { kind: ev.target.value as SiteRollupEntry["kind"] })}>
              {KINDS.map((k) => <option key={k} value={k}>{t(`siteRollups.kind_${k}`)}</option>)}
            </select></label>
          {e.kind !== "count" && (
            <label className="block text-xs">{t("siteRollups.field")}
              <input className="input mt-1 w-36" data-testid={`site-rollups-field-${i}`} value={e.field ?? ""} disabled={!s.can_edit}
                onChange={(ev) => upd(i, { field: ev.target.value })} /></label>
          )}
          {s.can_edit && (
            <button type="button" className="btn text-xs" data-testid={`site-rollups-remove-${i}`}
              onClick={() => setDraft(entries.filter((_, j) => j !== i))}>{t("siteRollups.remove")}</button>
          )}
        </div>
      ))}
      {s.can_edit && entries.length < s.max && (
        <button type="button" className="btn text-sm" data-testid="site-rollups-add" onClick={() => setDraft([...entries, blank])}>
          {t("siteRollups.add")}
        </button>
      )}
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate({ version: s.version, body: { entries, reason } }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {s.can_edit && (
        <button className="btn btn-accent" data-testid="site-rollups-save" disabled={!dirty || !ready} onClick={() => setOpen(true)}>
          {t("scopeMatch.save")}
        </button>
      )}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="site-rollups-dialog" title={t("siteRollups.title")} busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: s.version, body: { entries, reason } }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })} />
      )}
    </fieldset>
  );
}
