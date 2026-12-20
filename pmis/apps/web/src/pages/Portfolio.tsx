import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ApiError } from "@/api/client";
import { usePortfolioSettings } from "@/api/dashboardSettings";
import { usePortfolioRollup, type PortfolioProject } from "@/api/portfolio";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState, ErrorState, LoadingSkeleton, NoPermission } from "@/components/States";
import { RAG_CLASS } from "@/lib/progressRag";
import { useDashPrefs } from "@/lib/dashPrefs";
import { DashboardDensityToggle } from "./dashboardDensity";

const pct = (v: number | null) => (v == null ? "–" : `${v.toFixed(1)}%`);
const idx = (v: number | null) => (v == null ? "–" : v.toFixed(3));

/**
 * N-133 (contract 0.15.2003, migration 2640): the portfolio rollup. One card per project: its weighted progress against plan,
 * the SPI, its site count, the same figures per region, and its best and worst site. The cards sit side by side for comparison
 * (one column on the phone). The figures come from GET /portfolio/rollup (the dashboard's own weighting, the caller's regions).
 * The RAG chip follows the saved SPI thresholds of Settings > Dashboard and stays uncoloured until an admin saves them; it moves
 * to the unified RAG engine ENG-19 once that exists. The screen shows only while the setting dashboard.portfolio is on
 * (Settings > Dashboard > Portfolio); opened directly while off, it says so.
 */
export function Portfolio() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { prefs } = useDashPrefs();
  const compact = prefs.density === "compact";
  const settings = usePortfolioSettings();
  const on = settings.data?.enabled === true;
  const q = usePortfolioRollup(on);

  const body = () => {
    if (settings.isLoading) return <LoadingSkeleton testid="portfolio-loading" />;
    if (settings.error instanceof ApiError && settings.error.status === 403) return <NoPermission testid="portfolio-forbidden" />;
    if (!on)
      return (
        <EmptyState
          title={t("portfolio.off")}
          hint={t("portfolio.off_hint")}
          action={<Link className="btn" to="/settings/dashboard">{t("portfolio.off_open_settings")}</Link>}
          testid="portfolio-off"
        />
      );
    if (q.isLoading) return <LoadingSkeleton testid="portfolio-loading" />;
    if (q.error instanceof ApiError && q.error.status === 403) return <NoPermission testid="portfolio-forbidden" />;
    if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} testid="portfolio-error" />;
    const d = q.data;
    if (!d.projects.length) return <EmptyState title={t("portfolio.empty")} hint={t("portfolio.empty_hint")} testid="portfolio-empty" />;
    return (
      <>
        {d.partial ? (
          <p className="mb-3 rounded border border-line p-2 text-sm text-mute" title={t("portfolio.partial_hint")} data-testid="portfolio-partial">
            {t("portfolio.partial", { sites: d.excluded?.sites ?? 0, regions: d.excluded?.regions ?? 0 })}
          </p>
        ) : null}
        <div className={`grid ${compact ? "gap-2.5" : "gap-3.5"} lg:grid-cols-2 xl:grid-cols-3`} data-testid="portfolio-grid">
          {d.projects.map((p, i) => (
            <ProjectCard key={p.project?.id ?? "unassigned"} compact={compact} p={p} lang={lang} testid={`portfolio-project-${p.project?.code ?? "unassigned"}-${i}`} />
          ))}
        </div>
      </>
    );
  };

  return (
    <div className="mx-auto max-w-7xl p-3" data-testid="page-portfolio" data-density={prefs.density}>
      <PageHeader title={t("portfolio.title")} subtitle={t("portfolio.subtitle")} testid="portfolio-header" />
      <div className="mb-3 flex border-b border-line pb-2">
        <DashboardDensityToggle testid="portfolio-density" />
      </div>
      {body()}
    </div>
  );
}

function ProjectCard({ compact, p, lang, testid }: { compact: boolean; p: PortfolioProject; lang: string; testid: string }) {
  const { t } = useTranslation();
  const name = p.project ? ((lang === "ar" && p.project.name_ar) || p.project.name_en) : t("portfolio.unassigned");
  return (
    <section className={`card ${compact ? "p-2.5" : "p-3.5"}`} data-testid={testid}>
      <header className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">{name}</h2>
        {p.rag && <span className={`chip ${RAG_CLASS[p.rag]}`} data-testid={`${testid}-rag`}>{t(`portfolio.rag_${p.rag}`)}</span>}
        <span className="ms-auto text-xs text-mute">{t("portfolio.sites", { n: p.sites })}</span>
      </header>
      <div className="mb-2 grid grid-cols-3 gap-px overflow-hidden rounded-md border border-line bg-line text-center">
        <div className="bg-card px-2 py-2">
          <div className={`${compact ? "text-lg" : "text-xl"} font-semibold tnum`} data-testid={`${testid}-progress`}>{pct(p.progress_pct)}</div>
          <div className="text-xs text-mute">{t("portfolio.progress")}</div>
        </div>
        <div className="bg-card px-2 py-2">
          <div className={`${compact ? "text-lg" : "text-xl"} font-semibold tnum text-mute`} data-testid={`${testid}-planned`}>{pct(p.planned_pct)}</div>
          <div className="text-xs text-mute">{t("portfolio.planned")}</div>
        </div>
        <div className="bg-card px-2 py-2">
          <div className={`${compact ? "text-lg" : "text-xl"} font-semibold tnum`} data-testid={`${testid}-spi`}>{idx(p.spi)}</div>
          <div className="text-xs text-mute">{t("portfolio.spi")}</div>
        </div>
      </div>
      <p className="mb-2 flex flex-wrap gap-2 text-xs" data-testid={`${testid}-accountability`}>
        <span className="chip">{t("portfolio.owner")}: {p.owner?.display_name ?? t("portfolio.unassigned_owner")}</span>
        <span className="chip">{t("portfolio.team")}: {p.team_code ?? "—"}</span>
        <span className="chip">{t("portfolio.go_live")}: {p.go_live_date ?? "—"}</span>
      </p>
      {(p.best_site || p.worst_site) && (
        <p className="mb-2 flex flex-wrap gap-2 text-xs" data-testid={`${testid}-standouts`}>
          {p.best_site && (
            <span className={`chip ${RAG_CLASS.green}`} data-testid={`${testid}-best`}>
              {t("portfolio.best", { site: p.best_site.site_code, pct: pct(p.best_site.progress_pct) })}
            </span>
          )}
          {p.worst_site && (
            <span className={`chip ${RAG_CLASS.red}`} data-testid={`${testid}-worst`}>
              {t("portfolio.worst", { site: p.worst_site.site_code, pct: pct(p.worst_site.progress_pct) })}
            </span>
          )}
        </p>
      )}
      {p.regions.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-line" role="table" aria-label={t("portfolio.region")}>
          <div role="row" className="grid grid-cols-[minmax(8rem,1fr)_repeat(4,minmax(4.5rem,auto))] border-b border-line bg-hover text-xs text-mute">
            <span role="columnheader" className="px-2 py-1.5 text-start font-semibold">{t("portfolio.region")}</span>
            <span role="columnheader" className="px-2 py-1.5 text-end font-semibold">{t("portfolio.sites_short")}</span>
            <span role="columnheader" className="px-2 py-1.5 text-end font-semibold">{t("portfolio.progress")}</span>
            <span role="columnheader" className="px-2 py-1.5 text-end font-semibold">{t("portfolio.planned")}</span>
            <span role="columnheader" className="px-2 py-1.5 text-end font-semibold">{t("portfolio.spi")}</span>
          </div>
          {p.regions.map((r) => (
            <div key={r.region_id} role="row" className="grid grid-cols-[minmax(8rem,1fr)_repeat(4,minmax(4.5rem,auto))] border-b border-line text-sm last:border-0 hover:bg-hover" data-testid={`${testid}-region-${r.region_id}`}>
              <span role="rowheader" className={`px-2 ${compact ? "py-1" : "py-1.5"} text-start font-semibold`}>{(lang === "ar" && r.name_ar) || r.name_en}</span>
              <span role="cell" className={`px-2 ${compact ? "py-1" : "py-1.5"} text-end tnum`}>{r.sites}</span>
              <span role="cell" className={`px-2 ${compact ? "py-1" : "py-1.5"} text-end tnum`}>{pct(r.progress_pct)}</span>
              <span role="cell" className={`px-2 ${compact ? "py-1" : "py-1.5"} text-end tnum text-mute`}>{pct(r.planned_pct)}</span>
              <span role="cell" className={`px-2 ${compact ? "py-1" : "py-1.5"} text-end tnum`}>{idx(r.spi)}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
