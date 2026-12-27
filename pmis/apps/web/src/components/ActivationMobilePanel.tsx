import { useTranslation } from "react-i18next";
import { useLicenseKey, usePaymentSettings } from "@/api/activation";

/** Activation Mobile surface: compact read-only payment/license state for
 *  System Admins; renders nothing when the doors refuse (non-admin). */
export function ActivationMobilePanel() {
  const { t } = useTranslation();
  const pay = usePaymentSettings();
  const lic = useLicenseKey();
  if (!pay.data && !lic.data) return null;
  return (
    <section className="card mb-3 space-y-1 p-3 md:hidden" data-testid="activation-mobile-panel">
      <h2 className="text-sm font-bold">{t("activation.mobile_title")}</h2>
      <p className="text-xs">
        {t("activation.mobile_payment")} {pay.data?.enabled ? t("activation.on") : t("activation.off")}
        {" · "}{t("activation.mobile_license")} {lic.data?.enabled ? t("activation.on") : t("activation.off")}
      </p>
    </section>
  );
}
