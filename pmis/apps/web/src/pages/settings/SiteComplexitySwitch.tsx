import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSetSiteComplexityWeighting, useSiteComplexityWeighting } from "@/api/dashboardSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";

/**
 * Settings, Dashboard, site-complexity weighting (contract 0.15.4682, DAY1-16): the switch of the 0593 derived site
 * coefficients (setting `dashboard.site_complexity_weighting`, on by default). Off pins every coefficient to 1, exactly
 * the previous behaviour. Own save, reason and audit row. A change applies from the next read of the dashboard.
 */
export function SiteComplexitySwitch() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSiteComplexityWeighting();
  const set = useSetSiteComplexityWeighting();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="site-complexity-loading" />
      </fieldset>
    );
  const s = q.data;
  const cur = enabled ?? s.enabled;
  const changed = cur !== s.enabled;
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="site-complexity">
      <legend className="px-1 text-sm font-semibold">{t("siteComplexity.title")}</legend>
      <p className="text-xs text-mute">{t("siteComplexity.note")}</p>
      <p className="mono text-xs text-mute" data-testid="site-complexity-version">{t("scopeMatch.version", { version: s.version })}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="site-complexity-enabled" checked={cur} onChange={(e) => setEnabled(e.target.checked)} />
        {t("siteComplexity.enabled")}
      </label>
      <button type="button" className="btn btn-accent" data-testid="site-complexity-save" disabled={!changed} onClick={() => setOpen(true)}>
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="site-complexity-dialog"
          title={t("siteComplexity.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate({ version: s.version, body: { enabled: cur, reason } }, { onSuccess: () => { toast(t("settings.audited")); setEnabled(null); setOpen(false); } })
          }
        />
      )}
    </fieldset>
  );
}
