import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { usePmoRegionSites } from "@/api/pmoFoundation";
import { QueryFallback } from "@/components/States";
import { PmoSitesTable } from "./PmoSitesTable";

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
      <PmoSitesTable rowTestid="pmo-region-site-row" sites={r.sites.map((s) => ({ ...s, project: s.project_code ?? t("pmo.unassigned") }))} />
    </main>
  );
}
