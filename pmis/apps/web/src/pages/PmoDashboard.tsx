/** PMO foundation dashboard (bundle J-1): portfolio rollup, metrics dictionary values, reconciliation, alerts, export.
 * The PMO entry page (3-level portfolio dashboard) is the separate entry carrier; this dashboard is its foundation
 * consumer section, renamed so the two carriers no longer both add pages/Pmo.tsx. One route `pmo` at merge:
 * entry page on top, this dashboard's sections composed into it. */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useComputePmoMetrics, usePmoMetricDefinitions, usePmoMetricValue, usePmoPortfolioSites, usePmoPortfolios, usePmoProjects, usePmoReconciliation, usePmoRegions, usePmoRollup } from "@/api/pmoFoundation";
import { PmoAlertsBar } from "@/components/PmoAlertsBar";
import { PmoExportDialog } from "@/components/PmoExportDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { Select } from '@/components/ui/Select';

/**
 * One row of the shared metrics dictionary: the definition plus its LIVE value
 * for the chosen scope and ref_date. A value is shown only when the API has a
 * computed row for it; a metric with no computed row (its dependency is not
 * merged yet) shows the dependency note instead — never a written-in number.
 */
function PmoMetricRow({ metricKey, name, recomputable, dependency, refDate }: { metricKey: string; name: string; recomputable: boolean; dependency: string | null; refDate?: string }) {
  const { t } = useTranslation();
  const v = usePmoMetricValue(metricKey, "all", refDate);
  return (
    <li data-testid="pmo-metric-row">
      <span className="font-semibold">{metricKey}</span> — {name}
      {v.data ? (
        <span data-testid="pmo-metric-value"> · {t("pmo.metric_value", { value: v.data.value })}</span>
      ) : null}
      {!recomputable && <span className="text-mute"> ({t("pmo.metric_depends", { dependency: dependency ?? "" })})</span>}
    </li>
  );
}

/**
 * The PMO dashboard (contract 0.15.9643): one portfolio at a time, any number of projects, the shared metrics
 * dictionary with its ref_date, the live reconciliation check, the alerts bar and the export dialog.
 */
export function PmoDashboard() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const portfolios = usePmoPortfolios();
  const [portfolioId, setPortfolioId] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [exportSiteIds, setExportSiteIds] = useState<string[]>([]);
  const [refDate, setRefDate] = useState("");
  const id = portfolioId || portfolios.data?.portfolios[0]?.id || "";
  const rollup = usePmoRollup(id, refDate || undefined);
  const projects = usePmoProjects(id || undefined);
  const portfolioSites = usePmoPortfolioSites(id);
  const regions = usePmoRegions();
  const defs = usePmoMetricDefinitions();
  const rec = usePmoReconciliation("all", refDate || undefined);
  const compute = useComputePmoMetrics();
  const ar = i18n.language.startsWith("ar");
  if (!portfolios.data)
    return (
      <section className="card p-4" data-testid="page-pmo-foundation">
        <QueryFallback queries={[portfolios]} testid="pmo-loading" />
      </section>
    );
  const list = portfolios.data.portfolios;
  const totals = rollup.data?.totals;
  return (
    <main className="space-y-4 p-4" data-testid="page-pmo-foundation">
      <h1 className="text-xl font-bold">{t("pmo.title")}</h1>
      <p className="text-sm text-mute">{t("pmo.note")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm font-semibold" htmlFor="pmo-portfolio">
          {t("pmo.portfolio")}
        </label>
        <Select
          id="pmo-portfolio"
          data-testid="pmo-portfolio"
          className="input"
          value={id}
          onChange={(e) => { setPortfolioId(e.target.value); setExportSiteIds([]); }}
        >
          {list.map((p) => (
            <option key={p.id} value={p.id}>
              {ar ? p.name_ar ?? p.name_en : p.name_en}
            </option>
          ))}
        </Select>
        <label className="text-sm font-semibold" htmlFor="pmo-ref-date">
          {t("pmo.ref_date")}
        </label>
        <input id="pmo-ref-date" data-testid="pmo-ref-date" className="input" type="date" value={refDate} onChange={(e) => setRefDate(e.target.value)} />
        <button
          type="button"
          className="btn btn-accent"
          data-testid="pmo-compute"
          disabled={compute.isPending}
          onClick={() => compute.mutate({ scope_key: "all", ref_date: refDate || undefined }, { onSuccess: () => toast(t("pmo.computed")) })}
        >
          {t("pmo.compute")}
        </button>
        <button type="button" className="btn" data-testid="pmo-export-open" onClick={() => setExportOpen(true)}>
          {t("pmo.export_open")}
        </button>
        <Link className="btn" to="/admin/settings/pmo/overview" data-testid="pmo-link-settings">
          {t("pmo.link_settings")}
        </Link>
      </div>
      <section className="card space-y-2 p-4" data-testid="pmo-export-sites">
        <h2 className="font-bold">{t("pmo.export_sites_title")}</h2>
        <p className="text-sm text-mute">{t("pmo.export_sites_note")}</p>
        {portfolioSites.data ? (
          <div className="flex flex-wrap gap-3 text-sm">
            {portfolioSites.data.sites.map((s) => (
              <label key={s.site_id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  data-testid={`pmo-export-site-${s.site_code}`}
                  checked={exportSiteIds.includes(s.site_id)}
                  onChange={(e) => setExportSiteIds((prev) => (e.target.checked ? [...prev, s.site_id] : prev.filter((x) => x !== s.site_id)))}
                />
                {s.site_code}
              </label>
            ))}
          </div>
        ) : (
          <QueryFallback queries={[portfolioSites]} testid="pmo-export-sites-loading" />
        )}
        <p className="text-sm" data-testid="pmo-export-selected">{t("pmo.export_sites_selected", { count: exportSiteIds.length })}</p>
      </section>
      {id && <PmoAlertsBar portfolioId={id} />}
      <section className="card space-y-2 p-4" data-testid="pmo-rollup">
        <h2 className="font-bold">{t("pmo.rollup_title")}</h2>
        {rollup.data ? (
          <>
            <p className="text-sm" data-testid="pmo-rollup-totals">
              {t("pmo.rollup_totals", {
                projects: totals?.projects ?? 0,
                sites: totals?.sites ?? 0,
                completed: totals?.sites_completed ?? 0,
                refDate: rollup.data.ref_date,
              })}
            </p>
            <p className="text-sm text-mute" data-testid="pmo-rollup-computed">
              {t("pmo.rollup_computed", { computed: rollup.data.computed_at })}
            </p>
          </>
        ) : (
          <QueryFallback queries={[rollup]} testid="pmo-rollup-loading" />
        )}
        {rollup.data?.partial && <p className="text-sm text-lateInk">{t("pmo.rollup_partial")}</p>}
      </section>
      <section className="card space-y-2 p-4" data-testid="pmo-projects">
        <h2 className="font-bold">{t("pmo.projects_title")}</h2>
        {projects.data ? (
          <ul className="space-y-1 text-sm">
            {projects.data.projects.map((p) => (
              <li key={p.id} data-testid="pmo-project-row">
                <Link className="font-semibold text-accent hover:underline" to={`/pmo/projects/${p.id}`} data-testid="pmo-project-link">
                  {p.code}
                </Link>{" "}
                — {ar ? p.name_ar ?? p.name_en : p.name_en} ({t(`pmo.status_${p.status}`)}) · {t("pmo.sites_count", { count: p.site_count ?? 0 })}
              </li>
            ))}
          </ul>
        ) : (
          <QueryFallback queries={[projects]} testid="pmo-projects-loading" />
        )}
      </section>
      <section className="card space-y-2 p-4" data-testid="pmo-regions">
        <h2 className="font-bold">{t("pmo.regions_title")}</h2>
        {regions.data ? (
          <ul className="space-y-1 text-sm">
            {regions.data.regions.map((r) => (
              <li key={r.region_id}>
                <Link className="text-accent hover:underline" to={`/pmo/regions/${r.region_id}`} data-testid="pmo-region-link">
                  {ar ? r.name_ar ?? r.name_en : r.name_en}
                </Link>{" "}
                · {t("pmo.sites_count", { count: r.site_count })}
              </li>
            ))}
          </ul>
        ) : (
          <QueryFallback queries={[regions]} testid="pmo-regions-loading" />
        )}
      </section>
      <section className="card space-y-2 p-4" data-testid="pmo-metrics">
        <h2 className="font-bold">{t("pmo.metrics_title")}</h2>
        {defs.data ? (
          <ul className="space-y-1 text-sm">
            {defs.data.definitions.map((d) => (
              <PmoMetricRow key={d.key} metricKey={d.key} name={ar ? d.name_ar ?? d.name_en : d.name_en} recomputable={d.recomputable} dependency={d.dependency} refDate={refDate || undefined} />
            ))}
          </ul>
        ) : (
          <QueryFallback queries={[defs]} testid="pmo-metrics-loading" />
        )}
        {rec.data && (
          <p className="text-sm" data-testid="pmo-reconciliation">
            {rec.data.reconciled ? t("pmo.reconciled") : t("pmo.not_reconciled")} · {t("pmo.deviation_bound", { bound: rec.data.bound })}
          </p>
        )}
      </section>
      <PmoExportDialog
        open={exportOpen}
        sites={(portfolioSites.data?.sites ?? []).filter((s) => exportSiteIds.includes(s.site_id)).map((s) => ({ id: s.site_id, code: s.site_code }))}
        onClose={() => setExportOpen(false)}
      />
    </main>
  );
}
