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
      <div className={`grid ${compact ? "gap-2.5" : "gap-3.5"} lg:grid-cols-2 xl:grid-cols-3`} data-testid="portfolio-grid">
        {d.projects.map((p, i) => (
          <ProjectCard key={p.project?.id ?? "unassigned"} compact={compact} p={p} lang={lang} testid={`portfolio-project-${p.project?.code ?? "unassigned"}-${i}`} />
        ))}
      </div>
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
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full text-sm" aria-label={t("portfolio.region")}>
            <thead>
              <tr className="border-b border-line bg-hover text-xs text-mute">
                <th scope="col" className="px-2 py-1.5 text-start font-semibold">{t("portfolio.region")}</th>
                <th scope="col" className="px-2 py-1.5 text-end font-semibold">{t("portfolio.sites_short")}</th>
                <th scope="col" className="px-2 py-1.5 text-end font-semibold">{t("portfolio.progress")}</th>
                <th scope="col" className="px-2 py-1.5 text-end font-semibold">{t("portfolio.planned")}</th>
                <th scope="col" className="px-2 py-1.5 text-end font-semibold">{t("portfolio.spi")}</th>
              </tr>
            </thead>
            <tbody>
              {p.regions.map((r) => (
                <tr key={r.region_id} className="border-b border-line last:border-0 hover:bg-hover" data-testid={`${testid}-region-${r.region_id}`}>
                  <th scope="row" className={`px-2 ${compact ? "py-1" : "py-1.5"} text-start font-semibold`}>{(lang === "ar" && r.name_ar) || r.name_en}</th>
                  <td className={`px-2 ${compact ? "py-1" : "py-1.5"} text-end tnum`}>{r.sites}</td>
                  <td className={`px-2 ${compact ? "py-1" : "py-1.5"} text-end tnum`}>{pct(r.progress_pct)}</td>
                  <td className={`px-2 ${compact ? "py-1" : "py-1.5"} text-end tnum text-mute`}>{pct(r.planned_pct)}</td>
                  <td className={`px-2 ${compact ? "py-1" : "py-1.5"} text-end tnum`}>{idx(r.spi)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
