import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

export interface PmoSiteRow {
  site_id: string;
  site_code: string;
  name: string;
  overall_status: string;
  project: string;
}

/** The one PMO sites table (jscpd wave 3): header and rows for the project and region site pages, testids unchanged. */
export function PmoSitesTable({ sites, rowTestid }: { sites: PmoSiteRow[]; rowTestid: string }) {
  const { t } = useTranslation();
  return (
    <ul className="divide-y divide-line rounded border border-line text-sm">
      <li className="grid grid-cols-4 gap-2 px-3 py-2 font-semibold text-mute">
        <span>{t("pmo.site_code")}</span>
        <span>{t("pmo.site_name")}</span>
        <span>{t("pmo.site_status")}</span>
        <span>{t("pmo.site_project")}</span>
      </li>
      {sites.map((s) => (
        <li key={s.site_id} data-testid={rowTestid} className="grid grid-cols-4 gap-2 px-3 py-2">
          <span>
            <Link className="text-accent hover:underline" to={`/sites/${s.site_id}?from=pmo`}>
              {s.site_code}
            </Link>
          </span>
          <span>{s.name}</span>
          <span>{t(`pmo.status_${s.overall_status}`)}</span>
          <span>{s.project}</span>
        </li>
      ))}
    </ul>
  );
}
