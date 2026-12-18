import { useState } from "react";
import { useTranslation } from "react-i18next";
import { usePortfolioSettings, useSetPortfolioSettings } from "@/api/dashboardSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

/**
 * Settings, Dashboard, the portfolio rollup switch (N-133, contract 0.15.2003): the portfolio screen and its dashboard hub tile
 * show only while on (default off, so nothing changes on deploy). Own save, reason and audit row (portfolio_update).
 */
export function PortfolioSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePortfolioSettings();
  const set = useSetPortfolioSettings();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="portfolio-settings-loading" />
      </fieldset>
    );
  const cur = draft ?? q.data.enabled;
  const changed = draft !== null && draft !== q.data.enabled;
  const save = (reason: string, done: () => void) =>
    set.mutate(
      { version: q.data!.version, body: { enabled: cur, reason } },
      {
        onSuccess: () => {
          toast(t("settings.audited"));
          setDraft(null);
          done();
        },
      },
    );
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="portfolio-settings">
      <legend className="px-1 text-sm font-semibold">{t("portfolioSettings.title")}</legend>
      <p className="text-xs text-mute">{t("portfolioSettings.note")}</p>
      <p className="mono text-xs text-mute" data-testid="portfolio-settings-version">
        {t("scopeMatch.version", { version: q.data.version })}
      </p>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={cur}
          aria-label={t("portfolioSettings.enabled")}
          data-testid="portfolio-settings-on"
          onChange={(e) => setDraft(e.target.checked)}
        />
        {t("portfolioSettings.enabled")}
      </label>
      <UnsavedGuard
        scope="settings"
        dirty={changed}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: q.data!.version, body: { enabled: cur, reason } }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))}
      />
      <button type="button"
        className="btn btn-accent"
        data-testid="portfolio-settings-save"
        disabled={!changed}
        onClick={() => setOpen(true)}
      >
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="portfolio-settings-dialog"
          title={t("portfolioSettings.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => save(reason, () => setOpen(false))}
        />
      )}
    </fieldset>
  );
}
