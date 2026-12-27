import { useTranslation } from "react-i18next";

/** Package 41 settings surface: disputes beside checkout/settlement/refund. */
export function PaymentDisputes() {
  const { t } = useTranslation();
  return (
    <section className="card space-y-3 p-4" data-testid="payment-disputes">
      <h2 className="font-bold">{t("paydispute.title")}</h2>
      <p className="text-sm text-mute">{t("paydispute.note")}</p>
    </section>
  );
}
