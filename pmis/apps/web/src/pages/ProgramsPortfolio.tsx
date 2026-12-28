import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "@/api/client";
import {
  useProgramDashboard, useProgramsPortfolio,
  type ProgramProjectFigure, type ProgramRollup,
} from "@/api/programs";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState, ErrorState, LoadingSkeleton, NoPermission } from "@/components/States";

const pct = (v: number | null) => (v == null ? "–" : `${v.toFixed(1)}%`);
const money = (v: number) => v.toLocaleString();

/**
 * Programs part 2: leadership portfolio screen. Programs sit beside
 * standalone projects (no pmo_programme_projects link) and O&M readiness; opening a
 * program shows only its projects. Totals count every project once.
 * Arabic/English through the programs i18n namespace.
 */
export function ProgramsPortfolio() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const q = useProgramsPortfolio();
  const [openId, setOpenId] = useState<string | null>(null);
  const detail = useProgramDashboard(openId);

  const name = (n: { name_en: string; name_ar: string | null }) =>
    (lang === "ar" && n.name_ar) || n.name_en;

  const body = () => {
    if (q.isLoading) return <LoadingSkeleton testid="programs-loading" />;
    if (q.error instanceof ApiError && q.error.status === 403) {
      return <NoPermission testid="programs-forbidden" />;
    }
    if (q.error instanceof ApiError && q.error.status === 404) {
      return <EmptyState title={t("programs.core_pending")} hint={t("programs.core_pending_hint")} testid="programs-core-pending" />;
    }
    if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} testid="programs-error" />;
    const d = q.data;
    return (
      <div className="grid gap-3.5">
        <section className="card p-3.5" data-testid="programs-totals">
          <h2 className="text-base font-semibold">{t("programs.totals")}</h2>
          <RollupFigures rollup={d.totals} testid="programs-totals-figures" />
        </section>
        <div className="grid gap-3.5 lg:grid-cols-2 xl:grid-cols-3" data-testid="programs-grid">
          {d.programs.map(({ program, projects, rollup }) => (
            <section key={program.id} className="card p-3.5" data-testid={`program-${program.code}`}>
              <header className="mb-2 flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold">{name(program)}</h2>
                <span className="chip">{program.status}</span>
                <button
                  type="button" className="btn ms-auto"
                  data-testid={`program-open-${program.code}`}
                  aria-expanded={openId === program.id}
                  onClick={() => setOpenId(openId === program.id ? null : program.id)}
                >
                  {t("programs.open")}
                </button>
              </header>
              <RollupFigures rollup={rollup} testid={`program-${program.code}-figures`} />
              <ProjectList projects={projects} lang={lang} testid={`program-${program.code}-projects`} />
            </section>
          ))}
          <section className="card p-3.5" data-testid="programs-standalone">
            <h2 className="mb-2 text-base font-semibold">{t("programs.standalone")}</h2>
            <RollupFigures rollup={d.standalone_rollup} testid="programs-standalone-figures" />
            <ProjectList projects={d.standalone_projects} lang={lang} testid="programs-standalone-projects" />
          </section>
        </div>
        {openId && detail.data && (
          <section className="card p-3.5" data-testid="program-detail">
            <h2 className="mb-2 text-base font-semibold">{name(detail.data.program)}</h2>
            <RollupFigures rollup={detail.data.rollup} testid="program-detail-figures" />
            <ProjectList projects={detail.data.projects} lang={lang} testid="program-detail-projects" />
          </section>
        )}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-7xl p-3" data-testid="page-programs-portfolio">
      <PageHeader title={t("programs.title")} subtitle={t("programs.subtitle")} testid="programs-header" />
      <p className="mb-3 text-sm"><Link className="btn" data-testid="programs-admin-link" to="/programs/admin">{t("programs.admin")}</Link></p>
      {body()}
    </div>
  );
}

function RollupFigures({ rollup, testid }: { rollup: ProgramRollup; testid: string }) {
  const { t } = useTranslation();
  const cells: Array<[string, string]> = [
    [t("programs.projects"), String(rollup.project_count)],
    [t("programs.progress"), pct(rollup.progress_pct)],
    [t("programs.planned"), pct(rollup.planned_pct)],
    [t("programs.spi"), rollup.spi == null ? "–" : rollup.spi.toFixed(3)],
    [t("programs.capex"), `${money(rollup.budget.capex_actual)} / ${money(rollup.budget.capex_planned)}`],
    [t("programs.opex"), `${money(rollup.budget.opex_actual)} / ${money(rollup.budget.opex_planned)}`],
    [t("programs.risks"), rollup.risks_open == null ? "–" : String(rollup.risks_open)],
    [t("programs.issues"), rollup.issues_open == null ? "–" : String(rollup.issues_open)],
    [t("programs.pac"), `${rollup.acceptance.pac_done ?? "–"}/${rollup.acceptance.pac_total ?? "–"}`],
    [t("programs.dlp"), rollup.acceptance.dlp_open == null ? "–" : String(rollup.acceptance.dlp_open)],
    [t("programs.fac"), `${rollup.acceptance.fac_done ?? "–"}/${rollup.acceptance.fac_total ?? "–"}`],
    [t("programs.om_readiness"), rollup.om_readiness ? pct(rollup.om_readiness.pct) : "–"],
    [t("programs.benefits"), pct(rollup.benefits.realization_pct)],
  ];
  return (
    <div className="mb-2 grid grid-cols-3 gap-px overflow-hidden rounded-md border border-line bg-line text-center sm:grid-cols-5" data-testid={testid}>
      {cells.map(([label, value]) => (
        <div key={label} className="bg-card px-2 py-2">
          <div className="text-base font-semibold tnum">{value}</div>
          <div className="text-xs text-mute">{label}</div>
        </div>
      ))}
    </div>
  );
}

function ProjectList({ projects, lang, testid }: {
  projects: ProgramProjectFigure[]; lang: string; testid: string;
}) {
  const { t } = useTranslation();
  if (!projects.length) {
    return <p className="text-sm text-mute" data-testid={`${testid}-empty`}>{t("programs.no_projects")}</p>;
  }
  return (
    <ul className="grid gap-1 text-sm" data-testid={testid}>
      {projects.map((p) => (
        <li key={p.project_id} className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">{(lang === "ar" && p.name_ar) || p.name_en}</span>
          <span className="chip">{p.code}</span>
          <span className="ms-auto tnum">{pct(p.progress_pct)}</span>
        </li>
      ))}
    </ul>
  );
}
