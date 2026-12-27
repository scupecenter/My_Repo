import { useTranslation } from "react-i18next";
import { useOmConnectorTest, useOmUnmapped } from "../api/omConnector";

/** Packages 29/44/56 settings surface: OFF by default, Test before enable, unmapped queue. */
export function OmConnectorIngest() {
  const { t } = useTranslation();
  const unmapped = useOmUnmapped();
  const test = useOmConnectorTest();
  return (
    <section className="card space-y-3 p-4" data-testid="om-connector">
      <h2 className="font-bold">{t("omconn.title")}</h2>
      <p className="text-sm text-mute">{t("omconn.note")}</p>
      {(["om.oss_ingestion", "om.snmp_syslog", "om.kafka_mqtt_bridge"] as const).map((key) => (
        <div key={key} className="flex items-center gap-2">
          <span>{t(`omconn.${key}`)}</span>
          <button type="button" className="btn" data-testid={`omconn-test-${key}`}
            onClick={() => test.mutate(key)}>{t("omconn.test")}</button>
        </div>
      ))}
      <h3 className="font-semibold">{t("omconn.unmapped")}</h3>
      <ul>
        {(unmapped.data ?? []).map((row) => (
          <li key={row.id}>{row.source_ref} · {row.severity} · {row.alarm_code ?? ""} · ×{row.occurrence_count}</li>
        ))}
      </ul>
    </section>
  );
}
