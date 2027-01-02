import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMultiProjectSettings, useProjectDirectory, useSetMultiProjectSettings, type MultiProjectSettingsInput } from "@/api/projects";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { Select } from '@/components/ui/Select';

type Draft = Omit<MultiProjectSettingsInput, "reason">;
const FLAGS = ["picker_after_login", "switcher_visible", "allow_cross_project_links", "portfolio_readonly"] as const;

/**
 * Settings, Screens, Projects (Multi Project, contract 0.15.7226): the master switch (off by default), the post-login picker, the switcher,
 * the default project and the cross-project and portfolio rules. Own save, reason and audit row (multi_project_update).
 */
export function MultiProjectSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useMultiProjectSettings();
  const dir = useProjectDirectory();
  const set = useSetMultiProjectSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="multi-project-settings-loading" />
      </fieldset>
    );
  const base: Draft = {
    enabled: q.data.enabled,
    picker_after_login: q.data.picker_after_login,
    switcher_visible: q.data.switcher_visible,
    default_project_code: q.data.default_project_code,
    allow_cross_project_links: q.data.allow_cross_project_links,
    portfolio_readonly: q.data.portfolio_readonly,
    isolation: q.data.isolation,
  };
  const cur = draft ?? base;
  const changed = draft !== null && JSON.stringify(draft) !== JSON.stringify(base);
  const patch = (p: Partial<Draft>) => setDraft({ ...cur, ...p });
  const submit = (reason: string, done: (ok: boolean) => void) =>
    set.mutate(
      { version: q.data!.version, body: { ...cur, reason } },
      {
        onSuccess: () => {
          toast(t("settings.audited"));
          setDraft(null);
          done(true);
        },
        onError: () => done(false),
      },
    );
  const projects = dir.data?.projects ?? [];
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="multi-project-settings">
      <legend className="px-1 text-sm font-semibold">{t("projects.settings_title")}</legend>
      <p className="text-xs text-mute">{t("projects.settings_note")}</p>
      <p className="mono text-xs text-mute" data-testid="multi-project-settings-version">
        {t("scopeMatch.version", { version: q.data.version })}
      </p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={cur.enabled} data-testid="multi-project-enabled" onChange={(e) => patch({ enabled: e.target.checked })} />
        {t("projects.settings_enabled")}
      </label>
      {FLAGS.map((k) => (
        <label key={k} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={cur[k]} disabled={!cur.enabled} data-testid={`multi-project-${k}`} onChange={(e) => patch({ [k]: e.target.checked })} />
          {t(`projects.settings_${k}`)}
        </label>
      ))}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={cur.isolation} disabled={!cur.enabled} data-testid="multi-project-isolation" onChange={(e) => patch({ isolation: e.target.checked })} />
        {t("projects.settings_isolation")}
      </label>
      <p className="text-xs text-mute">{t("projects.settings_isolation_note")}</p>
      <label className="block text-sm">
        <span className="me-2">{t("projects.settings_default_project_code")}</span>
        <Select className="input" data-testid="multi-project-default" disabled={!cur.enabled} value={cur.default_project_code} onChange={(e) => patch({ default_project_code: e.target.value })}>
          {!projects.some((p) => p.code === cur.default_project_code) && <option value={cur.default_project_code}>{cur.default_project_code}</option>}
          {projects.map((p) => (
            <option key={p.id} value={p.code}>
              {(i18n.language === "ar" && p.name_ar) || p.name_en}
            </option>
          ))}
        </Select>
      </label>
      <UnsavedGuard
        scope="settings"
        dirty={changed}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) => new Promise<boolean>((res) => submit(reason, res))}
      />
      <button type="button" className="btn btn-accent" data-testid="multi-project-save" disabled={!changed} onClick={() => setOpen(true)}>
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="multi-project-dialog"
          title={t("projects.settings_title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => submit(reason, (ok) => ok && setOpen(false))}
        />
      )}
    </fieldset>
  );
}
