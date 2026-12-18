import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSetSiteComplexityWeighting, useSiteComplexityWeighting } from "@/api/dashboardSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";

/**
 * Settings, Dashboard, site-complexity weighting (contract 0.15.4682, DAY1-16): the switch of the 0593 derived site
 * coefficients (setting `dashboard.site_complexity_weighting`, on by default). Off pins every coefficient to 1, exactly
 * the previous behaviour. Own save, reason and audit row. 0.15.9371 (DAY1-16b): the lowest and highest a coefficient can be are fields too
 * (defaults 0.25 and 4). A change applies from the next read of the dashboard.
 */
export function SiteComplexitySwitch() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSiteComplexityWeighting();
  const set = useSetSiteComplexityWeighting();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [lo, setLo] = useState<string | null>(null);
  const [hi, setHi] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="site-complexity-loading" />
      </fieldset>
    );
  const s = q.data;
  const cur = enabled ?? s.enabled;
  const loTxt = lo ?? String(s.min_coefficient);
  const hiTxt = hi ?? String(s.max_coefficient);
  const loNum = Number(loTxt);
  const hiNum = Number(hiTxt);
  const loBad = loTxt.trim() === "" || !Number.isFinite(loNum) || loNum < 0.05 || loNum > 1;
  const hiBad = hiTxt.trim() === "" || !Number.isFinite(hiNum) || hiNum < 1 || hiNum > 20;
  const changed = cur !== s.enabled || (!loBad && loNum !== s.min_coefficient) || (!hiBad && hiNum !== s.max_coefficient);
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="site-complexity">
      <legend className="px-1 text-sm font-semibold">{t("siteComplexity.title")}</legend>
      <p className="text-xs text-mute">{t("siteComplexity.note")}</p>
      <p className="mono text-xs text-mute" data-testid="site-complexity-version">{t("scopeMatch.version", { version: s.version })}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="site-complexity-enabled" checked={cur} onChange={(e) => setEnabled(e.target.checked)} />
        {t("siteComplexity.enabled")}
      </label>
      <p className="text-xs text-mute">{t("siteComplexity.boundsNote")}</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span>{t("siteComplexity.min")}</span>
          <input className="input w-full" inputMode="decimal" data-testid="site-complexity-min" value={loTxt} aria-invalid={loBad} onChange={(e) => setLo(e.target.value)} />
          {loBad && <span className="block text-xs text-danger" data-testid="site-complexity-min-error">{t("siteComplexity.minRange")}</span>}
        </label>
        <label className="space-y-1 text-sm">
          <span>{t("siteComplexity.max")}</span>
          <input className="input w-full" inputMode="decimal" data-testid="site-complexity-max" value={hiTxt} aria-invalid={hiBad} onChange={(e) => setHi(e.target.value)} />
          {hiBad && <span className="block text-xs text-danger" data-testid="site-complexity-max-error">{t("siteComplexity.maxRange")}</span>}
        </label>
      </div>
      <button type="button" className="btn btn-accent" data-testid="site-complexity-save" disabled={!changed || loBad || hiBad} onClick={() => setOpen(true)}>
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
            set.mutate({ version: s.version, body: { enabled: cur, min_coefficient: loNum, max_coefficient: hiNum, reason } }, { onSuccess: () => { toast(t("settings.audited")); setEnabled(null); setLo(null); setHi(null); setOpen(false); } })
          }
        />
      )}
    </fieldset>
  );
}
