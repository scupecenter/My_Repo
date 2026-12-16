import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  FILE_PROTECTION_FIELDS, useFileProtection, useSaveFileProtection,
  type FileProtectionField, type FileProtectionSection, type QuarantineSettings, type SanitizeSettings,
} from "@/api/fileProtection";
import { errText, FormDialog } from "@/components/FormDialog";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { FieldErr } from "./Calendar";

type Values = { sanitize: SanitizeSettings; quarantine: QuarantineSettings };

/**
 * Settings > Security > File protection (migration 12241, file protection items 6-7): every
 * sanitising setting (EXIF/GPS strip, image re-encode, PDF/OOXML/SVG CDR, isolated worker
 * limits, archive limits) and every quarantine setting (inbound encryption and scan, retention,
 * key rotation, identity scan, marketplace package scan). `admin.settings` view/edit on the API;
 * the section is system-admin-only in the navigation and the API refuses everyone else. A save
 * needs a reason and the loaded version (If-Match) and is audited; the database door validates
 * every key, range and enum again.
 */
export function FileProtectionSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useFileProtection();
  const save = useSaveFileProtection();
  const [draft, setDraft] = useState<Values | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="file-protection-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="file-protection-loading" />;
  const s = q.data;
  const v: Values = draft ?? { sanitize: s.sanitize, quarantine: s.quarantine };
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify({ sanitize: s.sanitize, quarantine: s.quarantine });
  const badField = (f: FileProtectionField) => {
    if (f.kind !== "integer") return false;
    const n = (v[f.section] as unknown as Record<string, unknown>)[f.key] as number;
    return !Number.isInteger(n) || n < (f.min ?? 0) || n > (f.max ?? 0);
  };
  const bad = FILE_PROTECTION_FIELDS.some(badField);
  const set = (f: FileProtectionField, value: boolean | number | string) =>
    setDraft({ ...v, [f.section]: { ...v[f.section], [f.key]: value } });

  const renderField = (f: FileProtectionField) => {
    const value = (v[f.section] as unknown as Record<string, unknown>)[f.key];
    const testid = `file-protection-${f.section}-${f.key}`;
    if (f.kind === "boolean") {
      return (
        <label key={testid} className="block text-sm">
          <span className="flex items-center gap-2">
            <input type="checkbox" checked={value === true} data-testid={testid} onChange={(e) => set(f, e.target.checked)} />
            <span className="font-semibold">{t(`fileProtection.${f.key}`)}</span>
          </span>
          <span className="block text-xs text-mute">{t(`fileProtection.${f.key}_hint`)}</span>
          <FieldErr errs={errs} path={`/${f.section}/${f.key}`} />
        </label>
      );
    }
    if (f.kind === "enum") {
      return (
        <label key={testid} className="block text-sm">
          <span className="font-semibold">{t(`fileProtection.${f.key}`)}</span>
          <select className="input mt-1 w-full" value={String(value)} data-testid={testid} onChange={(e) => set(f, e.target.value)}>
            {(f.values ?? []).map((x) => <option key={x} value={x}>{t(`fileProtection.opt_${x}`)}</option>)}
          </select>
          <span className="block text-xs text-mute">{t(`fileProtection.${f.key}_hint`)}</span>
          <FieldErr errs={errs} path={`/${f.section}/${f.key}`} />
        </label>
      );
    }
    const n = value as number;
    return (
      <label key={testid} className="block text-sm">
        <span className="font-semibold">{t(`fileProtection.${f.key}`)}</span>
        <input type="number" dir="ltr" className="input mt-1 w-40" min={f.min} max={f.max} step={1}
          aria-invalid={badField(f) || undefined} data-testid={testid}
          value={Number.isFinite(n) ? n : ""} onChange={(e) => set(f, e.target.value === "" ? NaN : Number(e.target.value))} />
        <span className="block text-xs text-mute">{t(`fileProtection.${f.key}_hint`, { min: f.min, max: f.max })}</span>
        <FieldErr errs={errs} path={`/${f.section}/${f.key}`} />
      </label>
    );
  };

  const section = (name: FileProtectionSection) => (
    <section className="card space-y-3 p-4" data-testid={`file-protection-${name}`}>
      <div>
        <h3 className="font-bold">{t(`fileProtection.${name}_title`)}</h3>
        <p className="text-sm text-mute">{t(`fileProtection.${name}_note`)}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {FILE_PROTECTION_FIELDS.filter((f) => f.section === name).map(renderField)}
      </div>
    </section>
  );

  const doSave = (reason: string, after: () => void) =>
    save.mutate({ version: s.version, body: { reason, sanitize: v.sanitize, quarantine: v.quarantine } },
      { onSuccess: () => { toast(t("settings.audited")); setDraft(null); after(); } });

  return (
    <div className="space-y-4" data-testid="page-file-protection">
      <section className="card space-y-2 p-4">
        <h2 className="font-bold">{t("fileProtection.title")}</h2>
        <p className="text-sm text-mute">{t("fileProtection.note")}</p>
        <p className="text-xs text-mute" data-testid="file-protection-version">{t("fileProtection.version_line", { version: s.version })}</p>
      </section>
      {section("sanitize")}
      {section("quarantine")}
      {bad && <p role="alert" className="text-xs text-lateInk" data-testid="file-protection-invalid">{t("fileProtection.invalid")}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="file-protection-save" disabled={!dirty || bad} onClick={() => setOpen(true)}>{t("common.save")}</button>
        <button type="button" className="btn" data-testid="file-protection-discard" disabled={!draft} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
      </div>
      <UnsavedGuard scope="settings" dirty={dirty && !bad} needsReason label={t("ui.guard_settings")}
        onSave={(reason) => new Promise<boolean>((res) => save.mutate(
          { version: s.version, body: { reason, sanitize: v.sanitize, quarantine: v.quarantine } },
          { onSuccess: () => { toast(t("settings.audited")); setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="file-protection-dialog" title={t("fileProtection.title")} busy={save.isPending}
          error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => doSave(reason, () => setOpen(false))} />
      )}
    </div>
  );
}
