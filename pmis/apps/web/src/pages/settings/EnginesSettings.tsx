import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useEnginesSettings, useSetEnginesSettings, type EnginesSettingsInput } from "@/api/enginesSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { FieldErr } from "./Calendar";

type Group = keyof EnginesSettingsInput;
const GROUPS: { key: Group; bools: string[]; ints: { key: string; min: number; max: number }[] }[] = [
  { key: "import", bools: ["enabled", "inbox_enabled"], ints: [{ key: "paste_max_rows", min: 1, max: 50000 }] },
  { key: "export", bools: ["enabled", "notify_on_done"], ints: [{ key: "retention_days", min: 1, max: 90 }] },
  { key: "templates", bools: ["enabled", "render_preview", "sanitize_html"], ints: [] },
];

/**
 * Settings, Data, Engines (contract 0.15.10900): the complete switches of the three unified engines — import,
 * export/print and templates/forms. Defaults keep every engine on, exactly as the migrated behaviour, so nothing
 * changes until a value is saved. System Admin only: reason, step-up, If-Match and an audit row on every save.
 */
export function EnginesSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useEnginesSettings();
  const save = useSetEnginesSettings();
  const [draft, setDraft] = useState<EnginesSettingsInput | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="engines-settings-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="engines-settings-loading" />;
  const s = q.data;
  const v: EnginesSettingsInput = draft ?? { import: s.import, export: s.export, templates: s.templates };
  const bad = GROUPS.some((g) => g.ints.some((i) => {
    const n = (v[g.key] as Record<string, unknown>)[i.key];
    return typeof n !== "number" || !Number.isInteger(n) || n < i.min || n > i.max;
  }));
  const set = (g: Group, k: string, val: boolean | number) => setDraft({ ...v, [g]: { ...v[g], [k]: val } });
  const submit = (reason: string, done: (ok: boolean) => void) =>
    save.mutate({ version: s.version, body: { ...v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setDraft(null); done(true); }, onError: () => done(false) });
  return (
    <div className="space-y-4" data-testid="page-engines-settings">
      <p className="text-sm text-mute">{t("enginesSettings.note")}</p>
      {GROUPS.map((g) => (
        <section key={g.key} className="card space-y-3 p-4" data-testid={`engines-settings-${g.key}`}>
          <div><h2 className="font-bold">{t(`enginesSettings.${g.key}_title`)}</h2><p className="text-sm text-mute">{t(`enginesSettings.${g.key}_note`)}</p></div>
          <div className="flex flex-wrap gap-4">
            {g.bools.map((k) => (
              <label key={k} className="block text-sm">
                <span className="font-semibold">{t(`enginesSettings.${g.key}_${k}`)}</span>
                <input type="checkbox" className="mt-1 block" data-testid={`engines-settings-${g.key}-${k}`} disabled={!s.can_edit}
                  checked={(v[g.key] as Record<string, unknown>)[k] === true} onChange={(e) => set(g.key, k, e.target.checked)} />
                <span className="block max-w-xs text-xs text-mute">{t(`enginesSettings.${g.key}_${k}_hint`)}</span>
              </label>
            ))}
            {g.ints.map((i) => {
              const n = (v[g.key] as Record<string, unknown>)[i.key] as number;
              return (
                <label key={i.key} className="block text-sm">
                  <span className="font-semibold">{t(`enginesSettings.${g.key}_${i.key}`)}</span>
                  <input type="number" dir="ltr" className="input mt-1 w-32" min={i.min} max={i.max} step={1} disabled={!s.can_edit}
                    aria-invalid={!Number.isInteger(n) || n < i.min || n > i.max || undefined} data-testid={`engines-settings-${g.key}-${i.key}`}
                    value={Number.isFinite(n) ? n : ""} onChange={(e) => set(g.key, i.key, e.target.value === "" ? NaN : Number(e.target.value))} />
                  <span className="block max-w-xs text-xs text-mute">{t(`enginesSettings.${g.key}_${i.key}_hint`, { min: i.min, max: i.max })}</span>
                  <FieldErr errs={errs} path={`/${g.key}/${i.key}`} />
                </label>
              );
            })}
          </div>
        </section>
      ))}
      {bad && <p role="alert" className="text-xs text-lateInk" data-testid="engines-settings-invalid">{t("enginesSettings.invalid")}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="engines-settings-save" disabled={!draft || bad || !s.can_edit} onClick={() => setOpen(true)}>{t("common.save")}</button>
        <button type="button" className="btn" data-testid="engines-settings-discard" disabled={!draft} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
      </div>
      <UnsavedGuard scope="settings" dirty={!!draft && !bad} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => submit(reason, res))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="engines-settings-dialog" title={t("enginesSettings.title")} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => submit(reason, (ok) => { if (ok) setOpen(false); })} />
      )}
    </div>
  );
}
import { useTranslation } from 'react-i18next';
import { useAttachmentProfiles, useContractSchemas, useEngineStatus, useLabels, useScoreProfiles, useSearchCorpora } from '@/api/engines';
import { QueryFallback } from '@/components/States';
 * Settings > Data > Engines: the complete search, scoring, validation, labels and attachments
 * engine settings in one clear bilingual screen. Each engine shows its live status and how many
 * corpora, profiles, schemas, labels and attachment profiles the admin has registered; nothing
 * is on by itself — an admin registers data here through the engines door, no coding needed.
  const status = useEngineStatus();
  const corpora = useSearchCorpora();
  const profiles = useScoreProfiles();
  const schemas = useContractSchemas();
  const labels = useLabels();
  const attachments = useAttachmentProfiles();
  const count = (x: unknown): number => {
    if (Array.isArray(x)) return x.length;
    if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      for (const k of ['items', 'corpora', 'profiles', 'schemas', 'labels', 'entries']) if (Array.isArray(o[k])) return (o[k] as unknown[]).length;
    }
    return 0;
  };
  const rows = [
    { key: 'search', n: count(corpora.data), q: corpora },
    { key: 'scoring', n: count(profiles.data), q: profiles },
    { key: 'validation', n: count(schemas.data), q: schemas },
    { key: 'labels', n: count(labels.data), q: labels },
    { key: 'attachments', n: count(attachments.data), q: attachments },
  ];
    <section className="card space-y-3 p-4" data-testid="page-engines-settings">
      <div>
        <h2 className="font-bold">{t('enginesSet.title')}</h2>
        <p className="text-sm text-mute">{t('enginesSet.note')}</p>
        <p className="text-xs text-mute">{t('enginesSet.off_by_default')}</p>
      {!status.data ? <QueryFallback queries={[status]} testid="engines-set-loading" /> : (
        <p className="text-sm" data-testid="engines-set-status">{t('enginesSet.status')}: {JSON.stringify(status.data)}</p>
      <div className="grid gap-3 md:grid-cols-2">
        {rows.map((r) => (
          <div key={r.key} className="rounded border border-line p-3" data-testid={`engines-set-${r.key}`}>
            <h3 className="font-semibold">{t(`enginesSet.${r.key}`)}</h3>
            <p className="text-sm text-mute">{t(`enginesSet.${r.key}_note`)}</p>
            <p className="text-sm">{r.q.isLoading ? t('enginesSet.loading') : t('enginesSet.registered', { count: r.n })}</p>
        ))}
    </section>
