import { useTranslation } from "react-i18next";
import { useInboundTest } from "../../api/inboundMessaging";

/** Package 45 settings surface: OFF by default, Test before enable. */
export function InboundMessaging() {
  const { t } = useTranslation();
  const test = useInboundTest();
  return (
    <section className="card space-y-3 p-4" data-testid="inbound-messaging">
      <h2 className="font-bold">{t("inboundmsg.title")}</h2>
      <p className="text-sm text-mute">{t("inboundmsg.note")}</p>
      <button type="button" className="btn" data-testid="inboundmsg-test"
        onClick={() => test.mutate()}>{t("inboundmsg.test")}</button>
    </section>
  );
}
