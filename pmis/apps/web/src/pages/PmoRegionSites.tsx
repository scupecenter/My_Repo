import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { usePmoRegionSites } from "@/api/pmoFoundation";
import { QueryFallback } from "@/components/States";

/** The sites of one region (contract 0.15.9643, item 1k): the rows of the region the dashboard linked from, with a return link to /pmo. */
export function PmoRegionSites() {
  const { t, i18n } = useTranslation();
  const { regionId } = useParams();
  const id = Number(regionId);
  const q = usePmoRegionSites(id);
  const ar = i18n.language.startsWith("ar");
  if (!q.data)
    return (
      <section className="card p-4" data-testid="page-pmo-region-sites">
        <QueryFallback queries={[q]} testid="pmo-region-sites-loading" />
      </section>
    );
  const r = q.data;
  return (
    <main className="space-y-4 p-4" data-testid="page-pmo-region-sites">
      <h1 className="text-xl font-bold">{ar ? r.region_name_ar ?? r.region_name_en : r.region_name_en}</h1>
      <p className="text-sm">
        <Link className="text-accent hover:underline" to={r.return_to} data-testid="pmo-return-to-pmo">
          {t("pmo.return_to_pmo")}
        </Link>
      </p>
      <p className="text-sm text-mute" data-testid="pmo-region-sites-total">
        {t("pmo.region_sites_total", { total: r.total, unassigned: r.unassigned })}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="text-mute">
              <th className="py-1 text-start">{t("pmo.site_code")}</th>
              <th className="px-2 text-start">{t("pmo.site_name")}</th>
              <th className="px-2 text-start">{t("pmo.site_status")}</th>
              <th className="px-2 text-start">{t("pmo.site_project")}</th>
            </tr>
          </thead>
          <tbody>
            {r.sites.map((s) => (
              <tr key={s.site_id} data-testid="pmo-region-site-row">
                <td className="py-1">
                  <Link className="text-accent hover:underline" to={`/sites/${s.site_id}?from=pmo`}>
                    {s.site_code}
                  </Link>
                </td>
                <td className="px-2">{s.name}</td>
                <td className="px-2">{t(`pmo.status_${s.overall_status}`)}</td>
                <td className="px-2">{s.project_code ?? t("pmo.unassigned")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
