import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { useOmWorkspace } from "@/api/omWorkspace";
import { ShareDashboardButton } from "./DashboardShare";

const STAGES = [
  "IN_EXECUTION", "READINESS", "PAC", "HYPERCARE_DLP",
  "FAULT", "CUSTOMER_SITE", "FAC", "RETENTION",
] as const;

/**
 * O&M dashboard inside the existing Dashboard engine (migration 999727,
 * carrier 8/8): shown on /dashboard?workspace=om while om.workspace is on.
 * Live counts from the API only; Site Hub, mobile/QR and the existing
 * dashboard share links (customer sharing) are linked, never duplicated.
 * AI/Ask is hidden from external accounts; can_execute stays false.
 */
export function OmWorkspacePanel() {
  const { t } = useTranslation();
  const [sp] = useSearchParams();
  const q = useOmWorkspace();
  if (sp.get("workspace") !== "om" || !q.data?.enabled) return null;
  const d = q.data.dashboard;
  return (
    <section className="card space-y-3 p-4" data-testid="om-workspace">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">{t("omWorkspace.title")}</h2>
        <span className="flex-1" />
        <Link className="btn px-2 py-1 text-xs" to={d.site_hub_route} data-testid="om-site-hub">
          {t("omWorkspace.site_hub")}
        </Link>
        <Link className="btn px-2 py-1 text-xs" to={d.mobile_route} data-testid="om-mobile">
          {t("omWorkspace.mobile_qr")}
        </Link>
        {d.customer_links_enabled && d.share_via_existing_share_links && (
          <span data-testid="om-customer-share"><ShareDashboardButton sp={sp} /></span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="om-stage-counts">
        {STAGES.map((s) => (
          <div key={s} className="rounded border border-line p-2" data-testid={`om-stage-${s}`}>
            <p className="text-[11px] text-mute">{t(`omWorkspace.stage_${s}`)}</p>
            <p className="text-lg font-semibold">{d.stage_counts[s] ?? 0}</p>
          </div>
        ))}
      </div>
      {q.data.settings.length > 0 && (
        <div data-testid="om-settings-visible">
          <h3 className="text-sm font-semibold">{t("omWorkspace.settings")}</h3>
          <ul className="mt-1 space-y-1 text-xs text-mute">
            {q.data.settings.map((s) => (
              <li key={s.key} data-testid={`om-setting-${s.key}`}>
                <code>{s.key}</code>
                {s.enabled !== undefined && (
                  <span> — {s.enabled ? t("omWorkspace.on") : t("omWorkspace.off")}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {q.data.ask.visible ? (
        <p className="text-xs text-mute" data-testid="om-ask">
          {t("omWorkspace.ask_note")}
        </p>
      ) : null}
    </section>
  );
}
