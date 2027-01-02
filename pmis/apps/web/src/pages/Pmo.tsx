import { Component, Suspense, lazy, useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { useProjectStatusSnapshots, useSiteMap } from '@/api/dashboard';
import { useMe } from '@/api/hooks';
import {
  PMO_TOTAL_METRIC_KEYS,
  pmoDashboardModel,
  pmoHierarchyReconcile,
  pmoP95,
  pmoTabAllowed,
  pmoTrend,
  usePmoExceptionSettings,
  pmoInsightCounts,
  usePmoInsight,
  usePmoInsightSettings,
  usePmoPortfolioRollup,
  usePmoPortfolioSettings,
  usePmoReconciliation,
  pmoReconciliationSummary,
  usePmoPortfoliosRollup,
  PMO_TYPES,
  usePmoTypeSetting,
  type PmoDashboardModel,
  type PmoException,
  type PortfolioEntry,
  type PortfolioProject,
  type PmoType,
} from '@/api/pmo';
import { PageHeader } from '@/components/PageHeader';
import { RolloutPlanPanel } from '@/components/RolloutPlanPanel';
import { EmptyState, ErrorState, LoadingSkeleton, NoPermission } from '@/components/States';
import { RAG_CLASS } from '@/lib/progressRag';
import { useDashPrefs } from '@/lib/dashPrefs';
import { DashboardDensityToggle } from './dashboardDensity';
import { Select } from '@/components/ui/Select';
import { PmoPortfolioManager } from '@/components/PmoPortfolioManager';

const pct = (v: number | null) => (v == null ? '–' : `${v.toFixed(1)}%`);
const idx = (v: number | null) => (v == null ? '–' : v.toFixed(3));

type PmoLevel = 'executive' | 'pmo' | 'delivery';
const LEVELS: readonly PmoLevel[] = ['executive', 'pmo', 'delivery'];
const isLevel = (v: string | null): v is PmoLevel => !!v && (LEVELS as readonly string[]).includes(v);

/**
 * The PMO foundation dashboard sections (portfolio rollup, metrics dictionary,
 * reconciliation, alerts, export) are composed into this entry page under the
 * one `pmo` route — there is no second PMO page or route. The foundation
 * carrier merges independently, so the section is resolved through a build-time
 * glob: while pages/PmoDashboard.tsx is absent the entry page renders exactly
 * as before, and once it lands the next build mounts it here with no edit.
 */
type PmoFoundationModule = { PmoDashboard?: ComponentType };
type PmoFoundationLoader = () => Promise<PmoFoundationModule>;

export function pickPmoFoundation(mods: Record<string, PmoFoundationLoader>): ComponentType | null {
  const load = mods['./PmoDashboard.tsx'];
  if (!load) return null;
  return lazy(async () => {
    const m = await load();
    return { default: m.PmoDashboard ?? (() => null) };
  });
}

const PmoFoundation = pickPmoFoundation(
  import.meta.glob('./PmoDashboard.tsx') as Record<string, PmoFoundationLoader>,
);

/** A foundation section that fails to load or render never takes the entry page down. */
class PmoFoundationBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function PmoFoundationSection() {
  const { t } = useTranslation();
  if (!PmoFoundation) return null;
  return (
    <section aria-label={t('pmo.foundation')} data-testid="pmo-foundation" className="mt-4">
      <PmoFoundationBoundary>
        <Suspense fallback={null}>
          <PmoFoundation />
        </Suspense>
      </PmoFoundationBoundary>
      <PmoPortfolioManager />
    </section>
  );
}

/**
 * PMO-01: the PMO entry and portfolio dashboard. Role-based (0163): the page opens only when the PMO dashboard tab
 * is among the caller's roles. Three levels — executive, PMO, delivery — from ONE dataset, the portfolio rollup
 * (GET /portfolio/rollup, with the portfolio layer of GET /project-portfolios/rollup on the executive level), with
 * health (RAG, SPI) and the programme trend of the frozen weekly snapshots. Flow: PMO page → choose a project →
 * site → record (the site page holds the registers); the breadcrumb and the level tabs are the return path. The
 * current site dashboard stays: the delivery level links out to it. The PMO type (a setting owned by PMO-13,
 * #3865) is shown and never gates a feature. The rollup answers 404 until the portfolio layer lands; the page says so plainly. The foundation dashboard sections mount below, guarded, under this same route.
 */
export function Pmo() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [sp, setSp] = useSearchParams();
  const level: PmoLevel = isLevel(sp.get('level')) ? (sp.get('level') as PmoLevel) : 'executive';
  const projectCode = sp.get('project') ?? '';
  const portfolioCode = sp.get('portfolio') ?? '';
  const { prefs } = useDashPrefs();
  const compact = prefs.density === 'compact';
  const me = useMe(true);
  const typeQ = usePmoTypeSetting();
  const settings = usePmoPortfolioSettings();
  const on = settings.data?.enabled === true;
  const rollup = usePmoPortfolioRollup(on);
  const exceptionSettings = usePmoExceptionSettings(on);
  // Portfolio insight (10947) is off by default: only its settings read runs while off;
  // the insight section and its queries mount only when the setting is enabled.
  const insightSettings = usePmoInsightSettings(on);
  const insightOn = on && insightSettings.data?.settings.enabled === true;
  const insight = usePmoInsight(insightOn);
  // Exception-first + same-source: totals, exceptions and reconciliation come from ONE
  // memoised pass over the one rollup dataset; drill-down reads the same rows, no extra
  // fetch, permission scope unchanged. Settings 404 (route not landed yet) -> defaults.
  // The compute time is measured in an effect (render stays pure): it times the same
  // one memoised pass over the same inputs and feeds the perf line only.
  const [computeMs, setComputeMs] = useState(0);
  // Real p95 samples: every measured dashboard compute in this session is
  // kept (capped), so p95 is over repeated real measurements — never one
  // sample dressed up as a percentile. The count travels with the value.
  const [computeSamples, setComputeSamples] = useState<number[]>([]);
  useEffect(() => {
    if (!rollup.data) return;
    const started = performance.now();
    pmoDashboardModel(
      rollup.data.projects,
      rollup.data.ref_date,
      exceptionSettings.data ?? undefined,
      new Date().toISOString().slice(0, 10),
    );
    const elapsed = performance.now() - started;
    const raf = requestAnimationFrame(() => {
      setComputeMs(elapsed);
      setComputeSamples((prev) => [...prev.slice(-199), elapsed]);
    });
    return () => cancelAnimationFrame(raf);
  }, [rollup.data, exceptionSettings.data]);
  const model = useMemo(() => {
    if (!rollup.data) return null;
    const built = pmoDashboardModel(
      rollup.data.projects,
      rollup.data.ref_date,
      exceptionSettings.data ?? undefined,
      new Date().toISOString().slice(0, 10),
    );
    return { ...built, compute_ms: computeMs, compute_samples: computeSamples };
  }, [rollup.data, exceptionSettings.data, computeMs, computeSamples]);
  const portfolios = usePmoPortfoliosRollup(on);
  const snapshots = useProjectStatusSnapshots(on);
  const siteMap = useSiteMap(on);
  const siteByCode = useMemo(
    () => new Map((siteMap.data?.items ?? []).map((s) => [s.site_code, s.id])),
    [siteMap.data],
  );

  const setParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '') next.delete(k);
      else next.set(k, v);
    }
    setSp(next, { replace: true });
  };

  const body = () => {
    if (me.isLoading || settings.isLoading) return <LoadingSkeleton testid="pmo-loading" />;
    if (me.data && !pmoTabAllowed(me.data.effective.dashboard_tabs)) return <NoPermission testid="pmo-forbidden" />;
    if (settings.error instanceof ApiError && settings.error.status === 403) return <NoPermission testid="pmo-forbidden" />;
    if (settings.isError && settings.error instanceof ApiError && (settings.error.status === 404 || settings.error.status === 501))
      return (
        <EmptyState
          title={t('pmo.unavailable')}
          hint={t('pmo.unavailable_hint')}
          action={<Link className="btn" to="/dashboard">{t('pmo.unavailable_open_dashboard')}</Link>}
          testid="pmo-unavailable"
        />
      );
    if (settings.isError || !settings.data) return <ErrorState onRetry={() => void settings.refetch()} testid="pmo-error" />;
    if (!on)
      return (
        <EmptyState
          title={t('pmo.off')}
          hint={t('pmo.off_hint')}
          action={<Link className="btn" to="/settings/dashboard">{t('pmo.off_open_settings')}</Link>}
          testid="pmo-off"
        />
      );
    if (rollup.isLoading) return <LoadingSkeleton testid="pmo-loading" />;
    if (rollup.error instanceof ApiError && rollup.error.status === 403) return <NoPermission testid="pmo-forbidden" />;
    if (rollup.isError && rollup.error instanceof ApiError && (rollup.error.status === 404 || rollup.error.status === 501))
      return (
        <EmptyState
          title={t('pmo.unavailable')}
          hint={t('pmo.unavailable_hint')}
          action={<Link className="btn" to="/dashboard">{t('pmo.unavailable_open_dashboard')}</Link>}
          testid="pmo-unavailable"
        />
      );
    if (rollup.isError || !rollup.data) return <ErrorState onRetry={() => void rollup.refetch()} testid="pmo-error" />;
    const projects = rollup.data.projects;
    if (!projects.length) return <EmptyState title={t('pmo.empty')} hint={t('pmo.empty_hint')} testid="pmo-empty" />;

    const portfolioEntry = portfolioCode
      ? (portfolios.data?.portfolios ?? []).find((e) => e.portfolio.code === portfolioCode)
      : undefined;
    const visibleProjects = portfolioEntry
      ? projects.filter((p) => p.project !== null
          && portfolioEntry.projects.some((fp) => fp.project?.code === p.project?.code))
      : projects;
    const selected = projectCode ? visibleProjects.find((p) => p.project?.code === projectCode) : undefined;
    const portfolioName = portfolioEntry ? ((lang === 'ar' && portfolioEntry.portfolio.name_ar) || portfolioEntry.portfolio.name_en) : '';
    const projectName = selected && selected.project ? ((lang === 'ar' && selected.project.name_ar) || selected.project.name_en) : '';

    return (
      <>
        <nav aria-label={t('pmo.crumb_label')} data-testid="pmo-crumb" className="mb-2 text-sm text-mute">
          <Link className="hover:text-ink" to="/pmo">{t('pmo.crumb_pmo')}</Link>
          {portfolioName && (<> / <Link className="hover:text-ink" to={`/pmo?level=pmo&portfolio=${portfolioCode}`}>{portfolioName}</Link></>)}
          {projectName && (<> / <span className="text-ink">{projectName}</span></>)}
        </nav>
        <div aria-label={t('pmo.levels')} data-carbon="underline-nav" className="mb-3 flex flex-wrap items-end gap-1 border-b border-line">
          {LEVELS.map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={level === l}
              data-testid={`pmo-level-${l}`}
              className={
                level === l
                  ? '-mb-px border-b-2 border-accent px-3 py-1.5 text-sm font-semibold text-ink'
                  : '-mb-px border-b-2 border-transparent px-3 py-1.5 text-sm font-semibold text-mute hover:border-line hover:text-ink'
              }
              onClick={() => setParams({ level: l })}
            >
              {t(`pmo.level_${l}`)}
            </button>
          ))}
          <span className="ms-auto flex items-center gap-2 pb-1">
            <Link className="btn" data-testid="pmo-create-project" to="/pmo/plc-creation?from=pmo">
              {t('pmo.create_project')}
            </Link>
            <DashboardDensityToggle testid="pmo-density" />
          </span>
        </div>
        {level === 'executive' && (
          <Executive
            compact={compact}
            enabled={on}
            model={model}
            projects={projects}
            portfolios={portfolios}
            snapshots={snapshots}
            lang={lang}
            onOpenPortfolio={(code) => setParams({ level: 'pmo', portfolio: code })}
          />
        )}
        {level === 'pmo' && (
          <PmoLevelView
            compact={compact}
            projects={visibleProjects}
            selected={selected}
            projectCode={projectCode}
            portfolioName={portfolioName}
            lang={lang}
            siteByCode={siteByCode}
            onPick={(code) => setParams({ project: code || null })}
            onOpenDelivery={(code) => setParams({ level: 'delivery', project: code })}
            onClearProject={() => setParams({ project: null })}
          />
        )}
        {level === 'delivery' && (
          <DeliveryLevel
            compact={compact}
            project={selected ?? visibleProjects[0]}
            lang={lang}
            siteByCode={siteByCode}
            onBack={() => setParams({ level: 'pmo' })}
          />
        )}
      </>
    );
  };

  const type = typeQ.data && (PMO_TYPES as readonly string[]).includes(typeQ.data.type) ? (typeQ.data.type as PmoType) : undefined;
  return (
    <div className="mx-auto max-w-7xl p-3" data-testid="page-pmo" data-density={prefs.density}>
      <PageHeader
        title={t('pmo.title')}
        subtitle={t('pmo.subtitle')}
        testid="pmo-header"
        context={
          typeQ.data ? (
            <span className="chip" data-testid="pmo-type">
              {type ? t(`pmo.type_${type}`) : t('pmo.type_unset')}
            </span>
          ) : undefined
        }
      />
      <p><Link to="/pmo/initiation">{t('pmo_initiation.title')}</Link></p>
      {body()}
      {insightOn && me.data && pmoTabAllowed(me.data.effective.dashboard_tabs) && (
        <PmoInsightSection insight={insight} compact={compact} />
      )}
      {on && me.data && pmoTabAllowed(me.data.effective.dashboard_tabs) && !(settings.error instanceof ApiError && settings.error.status === 403) && (
        <PmoFoundationSection />
      )}
      {on && me.data && pmoTabAllowed(me.data.effective.dashboard_tabs) && (
        <RolloutPlanPanel />
      )}
    </div>
  );
}

function SiteLink({ code, progress, siteByCode, testid }: { code: string; progress: number | null; siteByCode: Map<string, string>; testid: string }) {
  const { t } = useTranslation();
  const id = siteByCode.get(code);
  const label = `${code} (${pct(progress)})`;
  if (!id) return <span className="chip" data-testid={testid}>{label}</span>;
  return (
    <Link className="chip" to={`/sites/${id}`} data-testid={testid} aria-label={t('pmo.site_open', { site: code })}>
      {label}
    </Link>
  );
}

function RagChip({ rag, testid }: { rag: 'green' | 'amber' | 'red' | null; testid: string }) {
  const { t } = useTranslation();
  if (!rag) return <span className="chip" data-testid={testid}>{t('pmo.rag_none')}</span>;
  return <span className={`chip ${RAG_CLASS[rag]}`} data-testid={testid}>{t(`pmo.rag_${rag}`)}</span>;
}

function ProjectName({ p, lang }: { p: PortfolioProject; lang: string }) {
  const { t } = useTranslation();
  return <>{p.project ? ((lang === 'ar' && p.project.name_ar) || p.project.name_en) : t('pmo.unassigned')}</>;
}

function ProjectCard({ p, lang, siteByCode, testid, onSelect, compact }: { p: PortfolioProject; lang: string; siteByCode: Map<string, string>; testid: string; onSelect?: () => void; compact: boolean }) {
  const { t } = useTranslation();
  const code = p.project?.code;
  return (
    <section className={`card ${compact ? 'p-2.5' : 'p-3.5'}`} data-testid={testid}>
      <header className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold"><ProjectName p={p} lang={lang} /></h2>
        <RagChip rag={p.rag} testid={`${testid}-rag`} />
        <span className="ms-auto text-xs text-mute">{t('pmo.project_sites', { n: p.sites })}</span>
      </header>
      <div className="mb-2 grid grid-cols-3 gap-px overflow-hidden rounded-md border border-line bg-line text-center">
        <div className="bg-card px-2 py-2">
          <div className={`${compact ? 'text-lg' : 'text-xl'} font-semibold tnum`} data-testid={`${testid}-progress`}>{pct(p.progress_pct)}</div>
          <div className="text-xs text-mute">{t('pmo.project_progress')}</div>
        </div>
        <div className="bg-card px-2 py-2">
          <div className={`${compact ? 'text-lg' : 'text-xl'} font-semibold tnum text-mute`} data-testid={`${testid}-planned`}>{pct(p.planned_pct)}</div>
          <div className="text-xs text-mute">{t('pmo.project_planned')}</div>
        </div>
        <div className="bg-card px-2 py-2">
          <div className={`${compact ? 'text-lg' : 'text-xl'} font-semibold tnum`} data-testid={`${testid}-spi`}>{idx(p.spi)}</div>
          <div className="text-xs text-mute">{t('pmo.project_spi')}</div>
        </div>
      </div>
      {(p.best_site || p.worst_site) && (
        <p className="mb-2 flex flex-wrap gap-2 text-xs" data-testid={`${testid}-standouts`}>
          {p.best_site && (
            <SiteLink code={p.best_site.site_code} progress={p.best_site.progress_pct} siteByCode={siteByCode} testid={`${testid}-best`} />
          )}
          {p.worst_site && (
            <SiteLink code={p.worst_site.site_code} progress={p.worst_site.progress_pct} siteByCode={siteByCode} testid={`${testid}-worst`} />
          )}
        </p>
      )}
      {onSelect && code && (
        <button type="button" className="btn" data-testid={`${testid}-open`} onClick={onSelect}>
          {t('pmo.project_open')}
        </button>
      )}
    </section>
  );
}

function RegionsTable({ p, lang, testid, compact }: { p: PortfolioProject; lang: string; testid: string; compact: boolean }) {
  const { t } = useTranslation();
  if (!p.regions.length) return null;
  return (
    <div className="overflow-x-auto rounded-md border border-line" role="table" aria-label={t('pmo.project_region')}>
      <div role="row" className="grid grid-cols-[minmax(8rem,1fr)_repeat(4,minmax(4.5rem,auto))] border-b border-line bg-hover text-xs text-mute">
        <span role="columnheader" className="px-2 py-1.5 text-start font-semibold">{t('pmo.project_region')}</span>
        <span role="columnheader" className="px-2 py-1.5 text-end font-semibold">{t('pmo.project_sites_short')}</span>
        <span role="columnheader" className="px-2 py-1.5 text-end font-semibold">{t('pmo.project_progress')}</span>
        <span role="columnheader" className="px-2 py-1.5 text-end font-semibold">{t('pmo.project_planned')}</span>
        <span role="columnheader" className="px-2 py-1.5 text-end font-semibold">{t('pmo.project_spi')}</span>
      </div>
      {p.regions.map((r) => (
        <div key={r.region_id} role="row" data-testid={`${testid}-region-${r.region_id}`} className="grid grid-cols-[minmax(8rem,1fr)_repeat(4,minmax(4.5rem,auto))] border-b border-line text-sm last:border-0 hover:bg-hover">
          <span role="rowheader" className={`px-2 ${compact ? 'py-1' : 'py-1.5'} text-start font-semibold`}>{(lang === 'ar' && r.name_ar) || r.name_en}</span>
          <span role="cell" className={`px-2 ${compact ? 'py-1' : 'py-1.5'} text-end tnum`}>{r.sites}</span>
          <span role="cell" className={`px-2 ${compact ? 'py-1' : 'py-1.5'} text-end tnum`}>{pct(r.progress_pct)}</span>
          <span role="cell" className={`px-2 ${compact ? 'py-1' : 'py-1.5'} text-end tnum text-mute`}>{pct(r.planned_pct)}</span>
          <span role="cell" className={`px-2 ${compact ? 'py-1' : 'py-1.5'} text-end tnum`}>{idx(r.spi)}</span>
        </div>
      ))}
    </div>
  );
}

function Executive({ compact, enabled, model, projects, portfolios, snapshots, lang, onOpenPortfolio }: {
  compact: boolean;
  enabled: boolean;
  model: (PmoDashboardModel & { compute_ms: number; compute_samples: number[] }) | null;
  projects: PortfolioProject[];
  portfolios: ReturnType<typeof usePmoPortfoliosRollup>;
  snapshots: ReturnType<typeof useProjectStatusSnapshots>;
  lang: string;
  onOpenPortfolio: (code: string) => void;
}) {
  const { t } = useTranslation();
  const today = new Date().toISOString().slice(0, 10);
  const totals = model?.totals ?? pmoDashboardModel(projects, today, undefined, today).totals;
  const trend = pmoTrend(snapshots.data?.items);
  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-3.5'} data-testid="pmo-executive">
      {model && model.settings.enabled && <ExceptionsFirst compact={compact} model={model} />}
      <ReconciliationSections compact={compact} enabled={enabled} />
      <section className={`card ${compact ? 'p-2.5' : 'p-3.5'}`} data-testid="pmo-totals"
        data-hierarchy-reconciled={pmoHierarchyReconcile(projects, portfolios.data ?? null).reconciled}
        data-region-sites-diff={model?.reconcile.region_sites_diff ?? 0}
        data-real-projects={totals.real_projects}
        data-unassigned-sites={totals.unassigned_sites}>
        <h2 className="mb-2 text-base font-semibold">{t('pmo.totals_title')}</h2>
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line text-center sm:grid-cols-3 xl:grid-cols-6">
          <div className="bg-card px-2 py-2">
            <div className={`${compact ? 'text-lg' : 'text-xl'} font-semibold tnum`} data-testid="pmo-totals-projects" data-metric-key={PMO_TOTAL_METRIC_KEYS.projects}>{totals.projects}</div>
            <div className="text-xs text-mute">{t('pmo.totals_projects')}</div>
          </div>
          <div className="bg-card px-2 py-2">
            <div className={`${compact ? 'text-lg' : 'text-xl'} font-semibold tnum`} data-testid="pmo-totals-sites" data-metric-key={PMO_TOTAL_METRIC_KEYS.sites}>{totals.sites}</div>
            <div className="text-xs text-mute">{t('pmo.totals_sites')}</div>
          </div>
          <div className="bg-card px-2 py-2">
            <div className={`${compact ? 'text-lg' : 'text-xl'} font-semibold tnum`} data-testid="pmo-totals-progress" data-metric-key={PMO_TOTAL_METRIC_KEYS.progress}>{pct(totals.progress)}</div>
            <div className="text-xs text-mute">{t('pmo.totals_progress')}</div>
          </div>
          <div className="bg-card px-2 py-2">
            <div className={`${compact ? 'text-lg' : 'text-xl'} font-semibold tnum text-mute`} data-testid="pmo-totals-planned" data-metric-key={PMO_TOTAL_METRIC_KEYS.planned}>{pct(totals.planned)}</div>
            <div className="text-xs text-mute">{t('pmo.totals_planned')}</div>
          </div>
          <div className="bg-card px-2 py-2">
            <div className={`${compact ? 'text-lg' : 'text-xl'} font-semibold tnum`} data-testid="pmo-totals-spi" data-metric-key={PMO_TOTAL_METRIC_KEYS.spi}>{idx(totals.spi)}</div>
            <div className="text-xs text-mute">{t('pmo.totals_spi')}</div>
          </div>
          <div className="bg-card px-2 py-2">
            <div className={`${compact ? 'text-lg' : 'text-xl'} font-semibold tnum`} data-testid="pmo-totals-rag" data-metric-key={PMO_TOTAL_METRIC_KEYS.green}>
              {t('pmo.totals_rag', { green: totals.green, amber: totals.amber, red: totals.red })}
            </div>
            <div className="text-xs text-mute">{t('pmo.totals_health')}</div>
          </div>
        </div>
        {(totals.best || totals.worst) && (
          <p className="mt-3 flex flex-wrap gap-2 text-xs">
            {totals.best?.project && <span className="chip" data-testid="pmo-totals-best">{t('pmo.totals_best', { project: totals.best.project.code, spi: idx(totals.best.spi) })}</span>}
            {totals.worst?.project && <span className="chip" data-testid="pmo-totals-worst">{t('pmo.totals_worst', { project: totals.worst.project.code, spi: idx(totals.worst.spi) })}</span>}
          </p>
        )}
      </section>
      <section className={`card ${compact ? 'p-2.5' : 'p-3.5'}`} data-testid="pmo-trend">
        <h2 className="mb-2 text-base font-semibold">{t('pmo.trend_title')}</h2>
        {snapshots.isLoading ? (
          <LoadingSkeleton rows={3} testid="pmo-trend-loading" />
        ) : trend.length === 0 ? (
          <p className="text-sm text-mute">{t('pmo.trend_empty')}</p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-line" role="table" aria-label={t('pmo.trend_title')}>
            <div role="row" className="grid grid-cols-[minmax(7rem,1fr)_repeat(3,minmax(5rem,auto))] border-b border-line bg-hover text-xs text-mute">
              <span role="columnheader" className="px-2 py-1.5 text-start font-semibold">{t('pmo.trend_date')}</span>
              <span role="columnheader" className="px-2 py-1.5 text-end font-semibold">{t('pmo.trend_progress')}</span>
              <span role="columnheader" className="px-2 py-1.5 text-end font-semibold">{t('pmo.trend_planned')}</span>
              <span role="columnheader" className="px-2 py-1.5 text-end font-semibold">{t('pmo.trend_spi')}</span>
            </div>
            {trend.map((point) => (
              <div key={point.date} role="row" data-testid={`pmo-trend-${point.date}`} className="grid grid-cols-[minmax(7rem,1fr)_repeat(3,minmax(5rem,auto))] border-b border-line text-sm last:border-0 hover:bg-hover">
                <span role="rowheader" className={`px-2 ${compact ? 'py-1' : 'py-1.5'} text-start font-semibold tnum`}>{point.date}</span>
                <span role="cell" className={`px-2 ${compact ? 'py-1' : 'py-1.5'} text-end tnum`}>{pct(point.progress)}</span>
                <span role="cell" className={`px-2 ${compact ? 'py-1' : 'py-1.5'} text-end tnum text-mute`}>{pct(point.planned)}</span>
                <span role="cell" className={`px-2 ${compact ? 'py-1' : 'py-1.5'} text-end tnum`}>{idx(point.spi)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
      <section data-testid="pmo-portfolios">
        <h2 className="mb-2 text-base font-semibold">{t('pmo.portfolio_title')}</h2>
        {portfolios.isLoading ? (
          <LoadingSkeleton rows={2} testid="pmo-portfolios-loading" />
        ) : portfolios.isError ? (
          <p className="text-sm text-mute" data-testid="pmo-portfolios-unavailable">{t('pmo.portfolio_unavailable')}</p>
        ) : (portfolios.data?.portfolios ?? []).length === 0 && !portfolios.data?.unassigned ? (
          <p className="text-sm text-mute">{t('pmo.portfolio_empty')}</p>
        ) : (
          <div className={`grid ${compact ? 'gap-2.5' : 'gap-3.5'} lg:grid-cols-2`}>
            {(portfolios.data?.portfolios ?? []).map((e) => (
              <PortfolioCard key={e.portfolio.id} compact={compact} entry={e} lang={lang} onOpen={() => onOpenPortfolio(e.portfolio.code)} />
            ))}
            {portfolios.data?.unassigned && portfolios.data.unassigned.projects.length > 0 && (
              <section className={`card ${compact ? 'p-2.5' : 'p-3.5'}`} data-testid="pmo-portfolio-unassigned">
                <header className="mb-2 flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold">{t('pmo.portfolio_unassigned')}</h2>
                  <span className="ms-auto text-xs text-mute">{t('pmo.project_sites', { n: portfolios.data.unassigned.sites })}</span>
                </header>
                <p className="text-sm text-mute">
                  {t('pmo.portfolio_unassigned_hint', {
                    n: portfolios.data.unassigned.projects.length,
                    progress: pct(portfolios.data.unassigned.progress_pct),
                    spi: idx(portfolios.data.unassigned.spi),
                  })}
                </p>
              </section>
            )}
          </div>
        )}
      </section>
    </div>
  );
}


/** Decision exceptions first: reason, accountable owner and next (decision) date, from the same rollup rows as the totals. */
function ExceptionsFirst({ compact, model }: { compact: boolean; model: PmoDashboardModel & { compute_ms: number; compute_samples: number[] } }) {
  const { t } = useTranslation();
  const m = model.exception_metrics;
  const reason = (e: PmoException): string => {
    if (e.kind === 'late_site') return t('pmo.exception_late_site', { site: e.site_code ?? '', lag: pct(e.lag_pp) });
    if (e.kind === 'region_behind') return t('pmo.exception_region_behind', { region: e.region_code ?? '', spi: idx(e.spi), lag: pct(e.lag_pp) });
    if (e.kind === 'unassigned_sites') return t('pmo.exception_unassigned');
    return t('pmo.exception_behind_plan', { spi: idx(e.spi), lag: pct(e.lag_pp) });
  };
  return (
    <section className={`card ${compact ? 'p-2.5' : 'p-3.5'}`} data-testid="pmo-exceptions">
      <header className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">{t('pmo.exceptions_title')}</h2>
        <span className="chip" data-testid="pmo-exceptions-metrics">
          {t('pmo.exceptions_metrics', { total: m.total, overduePct: m.overdue_pct.toFixed(1), days: m.decision_window_days })}
        </span>
        <span
          className="ms-auto text-xs text-mute"
          data-testid="pmo-perf"
          data-open-ms={model.compute_ms.toFixed(2)}
          data-p95-ms={pmoP95(model.compute_samples)?.toFixed(2) ?? ''}
          data-p95-samples={model.compute_samples.length}
          data-p95-budget-ms={model.settings.perf_p95_budget_ms}
          data-freshness-days={model.freshness_days}
          data-totals-details-diff={model.reconcile.sites_diff}
        >
          {t('pmo.perf_line', { freshness: model.freshness_days, diff: model.reconcile.sites_diff })}
          {' · p95 '}
          {model.compute_samples.length >= 2
            ? `${pmoP95(model.compute_samples)?.toFixed(2)} ms (n=${model.compute_samples.length})`
            : `— (n=${model.compute_samples.length})`}
          {model.freshness_days > model.settings.freshness_warn_days && (
            <span className="chip" data-testid="pmo-freshness-warn">{t('pmo.freshness_warn')}</span>
          )}
        </span>
      </header>
      {model.exceptions.length === 0 ? (
        <p className="text-sm text-mute" data-testid="pmo-exceptions-empty">{t('pmo.exceptions_empty')}</p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-line" role="table" aria-label={t('pmo.exceptions_title')}>
          <div role="row" className="grid grid-cols-[minmax(7rem,auto)_minmax(14rem,1fr)_minmax(8rem,auto)_minmax(8rem,auto)_minmax(6rem,auto)] border-b border-line bg-hover text-xs text-mute">
            <span role="columnheader" className="px-2 py-1.5 text-start font-semibold">{t('pmo.exception_col_project')}</span>
            <span role="columnheader" className="px-2 py-1.5 text-start font-semibold">{t('pmo.exception_col_reason')}</span>
            <span role="columnheader" className="px-2 py-1.5 text-start font-semibold">{t('pmo.exception_col_owner')}</span>
            <span role="columnheader" className="px-2 py-1.5 text-start font-semibold">{t('pmo.exception_col_next')}</span>
            <span role="columnheader" className="px-2 py-1.5 text-start font-semibold">{t('pmo.exception_col_status')}</span>
          </div>
          {model.exceptions.map((e) => (
            <div key={e.id} role="row" className="grid grid-cols-[minmax(7rem,auto)_minmax(14rem,1fr)_minmax(8rem,auto)_minmax(8rem,auto)_minmax(6rem,auto)] border-b border-line text-sm last:border-0 hover:bg-hover" data-testid={`pmo-exception-${e.id}`}>
              <span role="rowheader" className={`px-2 ${compact ? 'py-1' : 'py-1.5'} text-start font-semibold`}>{e.project_code ?? t('pmo.unassigned')}</span>
              <span role="cell" className={`px-2 ${compact ? 'py-1' : 'py-1.5'}`}>{reason(e)}</span>
              <span role="cell" className={`px-2 ${compact ? 'py-1' : 'py-1.5'} text-mute`}>{t('pmo.exception_owner', { owner: e.owner_name ?? t('pmo.unassigned') })}</span>
              <span role="cell" className={`px-2 ${compact ? 'py-1' : 'py-1.5'} tnum`}>{t('pmo.exception_next', { date: e.next_date })}</span>
              <span role="cell" className={`px-2 ${compact ? 'py-1' : 'py-1.5'}`}>{e.overdue && <span className="chip" data-testid={`pmo-exception-${e.id}-overdue`}>{t('pmo.exception_overdue')}</span>}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** Finance/risk/benefits reconciliation sections (P0-9); absent door or section renders nothing. */
function ReconciliationSections({ compact, enabled }: { compact: boolean; enabled: boolean }) {
  const { t } = useTranslation();
  const rec = usePmoReconciliation(enabled);
  const rows = pmoReconciliationSummary(rec.data);
  if (!rows.length) return null;
  return (
    <section className={`card ${compact ? 'p-2.5' : 'p-3.5'}`} data-testid="pmo-reconciliation-sections">
      <h2 className="mb-2 text-base font-semibold">{t('pmo.reconciliation_title')}</h2>
      <ul className="divide-y divide-line overflow-hidden rounded-md border border-line text-sm">
        {rows.map((r) => (
          <li key={r.section} data-testid={`pmo-reconciliation-${r.section}`} className={`flex flex-wrap items-center gap-2 px-2 ${compact ? 'py-1' : 'py-1.5'} hover:bg-hover`}>
            <span className="font-semibold">{t(`pmo.reconciliation_${r.section}`)}</span>
            {r.live ? (
              <span>{t('pmo.reconciliation_live', { checks: r.checks, deviation: r.worst_deviation })}</span>
            ) : (
              <span className="text-mute">{t('pmo.reconciliation_unavailable')}</span>
            )}
            {r.live && !r.within_bound && <span className="chip">{t('pmo.reconciliation_out_of_bound')}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function PortfolioCard({ compact, entry, lang, onOpen }: { compact: boolean; entry: PortfolioEntry; lang: string; onOpen: () => void }) {
  const { t } = useTranslation();
  const name = (lang === 'ar' && entry.portfolio.name_ar) || entry.portfolio.name_en;
  return (
    <section className={`card ${compact ? 'p-2.5' : 'p-3.5'}`} data-testid={`pmo-portfolio-${entry.portfolio.code}`}>
      <header className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">{name}</h2>
        <RagChip rag={entry.rag} testid={`pmo-portfolio-${entry.portfolio.code}-rag`} />
        <span className="ms-auto text-xs text-mute">{t('pmo.project_sites', { n: entry.sites })}</span>
      </header>
      <div className="mb-2 grid grid-cols-3 gap-px overflow-hidden rounded-md border border-line bg-line text-center">
        <div className="bg-card px-2 py-2">
          <div className={`${compact ? 'text-lg' : 'text-xl'} font-semibold tnum`} data-testid={`pmo-portfolio-${entry.portfolio.code}-progress`}>{pct(entry.progress_pct)}</div>
          <div className="text-xs text-mute">{t('pmo.project_progress')}</div>
        </div>
        <div className="bg-card px-2 py-2">
          <div className={`${compact ? 'text-lg' : 'text-xl'} font-semibold tnum text-mute`} data-testid={`pmo-portfolio-${entry.portfolio.code}-planned`}>{pct(entry.planned_pct)}</div>
          <div className="text-xs text-mute">{t('pmo.project_planned')}</div>
        </div>
        <div className="bg-card px-2 py-2">
          <div className={`${compact ? 'text-lg' : 'text-xl'} font-semibold tnum`} data-testid={`pmo-portfolio-${entry.portfolio.code}-spi`}>{idx(entry.spi)}</div>
          <div className="text-xs text-mute">{t('pmo.project_spi')}</div>
        </div>
      </div>
      <p className="mb-2 text-sm text-mute">{t('pmo.portfolio_projects', { n: entry.projects.length })}</p>
      {(entry.best_project || entry.worst_project) && (
        <p className="mb-2 flex flex-wrap gap-2 text-xs">
          {entry.best_project?.code && <span className="chip" data-testid={`pmo-portfolio-${entry.portfolio.code}-best`}>{t('pmo.portfolio_best', { project: entry.best_project.code, progress: pct(entry.best_project.progress_pct) })}</span>}
          {entry.worst_project?.code && <span className="chip" data-testid={`pmo-portfolio-${entry.portfolio.code}-worst`}>{t('pmo.portfolio_worst', { project: entry.worst_project.code, progress: pct(entry.worst_project.progress_pct) })}</span>}
        </p>
      )}
      <button type="button" className="btn" data-testid={`pmo-portfolio-${entry.portfolio.code}-open`} onClick={onOpen}>
        {t('pmo.portfolio_open')}
      </button>
    </section>
  );
}

function PmoLevelView({ compact, projects, selected, projectCode, portfolioName, lang, siteByCode, onPick, onOpenDelivery, onClearProject }: {
  compact: boolean;
  projects: PortfolioProject[];
  selected: PortfolioProject | undefined;
  projectCode: string;
  portfolioName: string;
  lang: string;
  siteByCode: Map<string, string>;
  onPick: (code: string) => void;
  onOpenDelivery: (code: string) => void;
  onClearProject: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-3.5'} data-testid="pmo-level-pmo">
      <div className="card flex flex-wrap items-center gap-2 px-3 py-2" data-testid="pmo-filter-bar">
        <label className="text-sm font-semibold" htmlFor="pmo-picker">{t('pmo.picker_label')}</label>
        <Select
          id="pmo-picker"
          className="input w-auto min-w-56 py-1.5"
          data-testid="pmo-picker"
          value={projectCode}
          onChange={(e) => onPick(e.target.value)}
        >
          <option value="">{t('pmo.picker_all')}</option>
          {projects.map((p) => (
            <option key={p.project?.code ?? 'unassigned'} value={p.project?.code ?? ''}>
              {p.project ? ((lang === 'ar' && p.project.name_ar) || p.project.name_en) : t('pmo.unassigned')}
            </option>
          ))}
        </Select>
        {portfolioName && <span className="chip" data-testid="pmo-portfolio-filter">{portfolioName}</span>}
      </div>
      {selected ? (
        <section className={`card space-y-2.5 ${compact ? 'p-2.5' : 'p-3.5'}`} data-testid="pmo-project-detail">
          <header className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold"><ProjectName p={selected} lang={lang} /></h2>
            <RagChip rag={selected.rag} testid="pmo-project-detail-rag" />
            <span className="ms-auto flex gap-2">
              <button type="button" className="btn" data-testid="pmo-project-delivery" onClick={() => selected.project && onOpenDelivery(selected.project.code)}>
                {t('pmo.project_open_delivery')}
              </button>
              <button type="button" className="btn" data-testid="pmo-project-back" onClick={onClearProject}>
                {t('pmo.project_back')}
              </button>
            </span>
          </header>
          <RegionsTable compact={compact} p={selected} lang={lang} testid="pmo-project-detail" />
          {(selected.best_site || selected.worst_site) && (
            <p className="flex flex-wrap gap-2 text-xs" data-testid="pmo-project-detail-standouts">
              {selected.best_site && (
                <SiteLink code={selected.best_site.site_code} progress={selected.best_site.progress_pct} siteByCode={siteByCode} testid="pmo-project-detail-best" />
              )}
              {selected.worst_site && (
                <SiteLink code={selected.worst_site.site_code} progress={selected.worst_site.progress_pct} siteByCode={siteByCode} testid="pmo-project-detail-worst" />
              )}
            </p>
          )}
        </section>
      ) : (
        <div className={`grid ${compact ? 'gap-2.5' : 'gap-3.5'} lg:grid-cols-2 xl:grid-cols-3`} data-testid="pmo-project-grid">
          {projects.map((p, i) => (
            <ProjectCard
              compact={compact}
              key={p.project?.id ?? 'unassigned'}
              p={p}
              lang={lang}
              siteByCode={siteByCode}
              testid={`pmo-project-${p.project?.code ?? 'unassigned'}-${i}`}
              onSelect={p.project?.code ? () => onPick(p.project?.code ?? '') : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function DeliveryLevel({ compact, project, lang, siteByCode, onBack }: {
  compact: boolean;
  project: PortfolioProject | undefined;
  lang: string;
  siteByCode: Map<string, string>;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  if (!project)
    return <EmptyState title={t('pmo.empty')} hint={t('pmo.empty_hint')} testid="pmo-empty" />;
  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-3.5'} data-testid="pmo-level-delivery">
      <section className={`card space-y-2.5 ${compact ? 'p-2.5' : 'p-3.5'}`} data-testid="pmo-delivery">
        <header className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold"><ProjectName p={project} lang={lang} /></h2>
          <RagChip rag={project.rag} testid="pmo-delivery-rag" />
          <span className="ms-auto text-xs text-mute">{t('pmo.project_sites', { n: project.sites })}</span>
        </header>
        <p className="text-sm text-mute">{t('pmo.delivery_hint')}</p>
        <RegionsTable compact={compact} p={project} lang={lang} testid="pmo-delivery" />
        {(project.best_site || project.worst_site) && (
          <p className="flex flex-wrap gap-2 text-xs" data-testid="pmo-delivery-standouts">
            {project.best_site && (
              <SiteLink code={project.best_site.site_code} progress={project.best_site.progress_pct} siteByCode={siteByCode} testid="pmo-delivery-best" />
            )}
            {project.worst_site && (
              <SiteLink code={project.worst_site.site_code} progress={project.worst_site.progress_pct} siteByCode={siteByCode} testid="pmo-delivery-worst" />
            )}
          </p>
        )}
        <p className="flex flex-wrap gap-2">
          <Link className="btn" to="/pmo/plc-surfaces" data-testid="pmo-plc-surfaces">
            {t('plc15.title')}
          </Link>
          <Link className="btn" to="/pmo/plc-automation" data-testid="pmo-plc-automation">
            {t('plc32.title')}
          </Link>
          <Link className="btn" to="/pmo/plc-foundation" data-testid="pmo-plc-foundation">
            {t('plc28.title')}
          </Link>
          <Link className="btn" to="/pmo/plc-creation" data-testid="pmo-project-initiation">
            {lang === 'ar' ? 'تأسيس المشروع واللجنة العليا' : 'Project initiation and Steering Committee'}
          </Link>
          <Link className="btn" to="/dashboard?tab=pmo" data-testid="pmo-delivery-dashboard">
            {t('pmo.delivery_open_dashboard')}
          </Link>
          <button type="button" className="btn" data-testid="pmo-delivery-back" onClick={onBack}>
            {t('pmo.project_back')}
          </button>
        </p>
      </section>
    </div>
  );
}

/** Portfolio insight (10947): mounted only while portfolio.insight is enabled; while off nothing here renders or queries. */
function PmoInsightSection({ insight, compact }: { insight: ReturnType<typeof usePmoInsight>; compact: boolean }) {
  const { t } = useTranslation();
  const counts = pmoInsightCounts(insight.overview.data);
  const areas = counts
    ? [
        { key: 'stakeholder', n: counts.stakeholder },
        { key: 'benchmarking', n: counts.benchmarking },
        { key: 'capability', n: counts.capability },
        { key: 'contractor360', n: insight.contractors.data?.contractors.length ?? 0 },
        { key: 'coverage', n: counts.coverage },
        { key: 'lessons', n: counts.lessons },
      ]
    : [];
  return (
    <section className={`card mt-4 ${compact ? 'p-2.5' : 'p-3.5'}`} data-testid="pmo-insight" aria-label={t('pmo.insight_title')}>
      <h2 className="text-base font-semibold">{t('pmo.insight_title')}</h2>
      {insight.overview.isLoading ? (
        <p className="text-sm text-mute">{t('pmo.insight_loading')}</p>
      ) : insight.overview.isError || !counts ? (
        <p className="text-sm text-mute" data-testid="pmo-insight-unavailable">{t('pmo.insight_unavailable')}</p>
      ) : (
        <>
          <div className="mt-2 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line text-center sm:grid-cols-3">
            {areas.map((a) => (
              <div key={a.key} className="bg-card px-2 py-2" data-testid={`pmo-insight-${a.key}`}>
                <div className="text-lg font-semibold tnum">{a.n}</div>
                <div className="text-xs text-mute">{t(`pmo.insight_${a.key}`)}</div>
              </div>
            ))}
          </div>
          <p className="mt-2 flex flex-wrap gap-2 text-xs" data-testid="pmo-insight-summary">
            <span className="chip">{t('pmo.insight_overdue_actions', { n: insight.engagement.data?.overdue_actions ?? 0 })}</span>
            <span className="chip">{t('pmo.insight_capability_domains', { n: insight.capability.data?.domains.length ?? 0 })}</span>
            <span className="chip">{t('pmo.insight_coverage_sites', { n: insight.coverage.data?.layer.length ?? 0 })}</span>
          </p>
          {(insight.contractors.data?.contractors ?? []).slice(0, 5).map((c) => (
            <p key={c.party_id} className="mt-1 text-sm" data-testid={`pmo-insight-contractor-${c.party_id}`}>
              {c.name}: {c.score == null ? t('pmo.insight_score_none') : t('pmo.insight_score', { score: c.score })}
              {' · '}{t('pmo.insight_contractor_detail', { issues: c.issues_open, snags: c.snags_overdue, contracts: c.contracts_active })}
            </p>
          ))}
          <p className="mt-2 text-xs text-mute">{t('pmo.insight_hint')}</p>
        </>
      )}
    </section>
  );
}
