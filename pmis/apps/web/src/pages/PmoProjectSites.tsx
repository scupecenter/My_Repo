import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { usePmoProject } from "@/api/pmoFoundation";
import { QueryFallback } from "@/components/States";

/** The sites of one project (contract 0.15.9643, item 1k): the rows of the project the dashboard linked from, with a return link to /pmo. */
export function PmoProjectSites() {
  const { t, i18n } = useTranslation();
  const { projectId } = useParams();
  const q = usePmoProject(projectId ?? "");
  const ar = i18n.language.startsWith("ar");
  if (!q.data)
    return (
      <section className="card p-4" data-testid="page-pmo-project-sites">
        <QueryFallback queries={[q]} testid="pmo-project-sites-loading" />
      </section>
    );
  const p = q.data;
  return (
    <main className="space-y-4 p-4" data-testid="page-pmo-project-sites">
      <h1 className="text-xl font-bold">{ar ? p.name_ar ?? p.name_en : p.name_en}</h1>
      <p className="text-sm">
        <Link className="text-accent hover:underline" to="/pmo" data-testid="pmo-return-to-pmo">
          {t("pmo.return_to_pmo")}
        </Link>
      </p>
      <p className="text-sm text-mute" data-testid="pmo-project-sites-total">
        {t("pmo.project_sites_total", { total: p.sites.length, code: p.code })}
      </p>
      <ul className="divide-y divide-line rounded border border-line text-sm">
        <li className="grid grid-cols-4 gap-2 px-3 py-2 font-semibold text-mute">
          <span>{t("pmo.site_code")}</span>
          <span>{t("pmo.site_name")}</span>
          <span>{t("pmo.site_status")}</span>
          <span>{t("pmo.site_project")}</span>
        </li>
        {p.sites.map((s) => (
          <li key={s.site_id} data-testid="pmo-project-site-row" className="grid grid-cols-4 gap-2 px-3 py-2">
            <span>
              <Link className="text-accent hover:underline" to={`/sites/${s.site_id}?from=pmo`}>
                {s.site_code}
              </Link>
            </span>
            <span>{s.name}</span>
            <span>{t(`pmo.status_${s.overall_status}`)}</span>
            <span>{p.code}</span>
          </li>
        ))}
      </ul>
    </main>
  );
}
