import { useTranslation } from "react-i18next";
import { useBiOdataReport } from "@/api/settings";

/** BI/OData Mobile surface: compact read-only state for System Admins;
 *  renders nothing when the report door refuses (non-admin). */
export function BiMobilePanel() {
  const { t } = useTranslation();
  const r = useBiOdataReport();
  if (!r.data?.report) return null;
  const d = r.data.report;
  return (
    <section className="card mb-3 space-y-1 p-3 md:hidden" data-testid="bi-mobile-panel">
      <h2 className="text-sm font-bold">{t("bifeed.mobile_title")}</h2>
      <p className="text-xs">
        {t("bifeed.datasets")} {d.datasets.length} · {t("bifeed.pending")} {d.pending} · {t("bifeed.dead")} {d.dead_letters}
      </p>
    </section>
  );
}
