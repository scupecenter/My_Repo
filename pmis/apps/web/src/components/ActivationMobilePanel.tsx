import { useTranslation } from "react-i18next";
import { useLicenseKey } from "@/api/activation";

/** Activation Mobile surface: compact read-only license state for
 *  System Admins; renders nothing when the door refuses (non-admin). */
export function ActivationMobilePanel() {
  const { t } = useTranslation();
  const lic = useLicenseKey();
  if (!lic.data) return null;
  return (
    <section className="card mb-3 space-y-1 p-3 md:hidden" data-testid="activation-mobile-panel">
      <h2 className="text-sm font-bold">{t("activation.mobile_title")}</h2>
      <p className="text-xs">
        {t("activation.mobile_license")} {lic.data?.enabled ? t("activation.on") : t("activation.off")}
      </p>
    </section>
  );
}
