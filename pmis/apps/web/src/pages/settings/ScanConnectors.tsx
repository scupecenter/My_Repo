import { useTranslation } from "react-i18next";
import { useScanConnectorTest, useScanConnectorWipe } from "../../api/scanConnectors";

/** Packages 30/58 settings surface: OFF by default, Test before enable, full delete. */
export function ScanConnectors() {
  const { t } = useTranslation();
  const test = useScanConnectorTest();
  const wipe = useScanConnectorWipe();
  return (
    <section className="card space-y-3 p-4" data-testid="scan-connectors">
      <h2 className="font-bold">{t("scanconn.title")}</h2>
      <p className="text-sm text-mute">{t("scanconn.note")}</p>
      {(["documents.scan_connectors", "documents.virustotal_icap"] as const).map((key) => (
        <div key={key} className="flex items-center gap-2">
          <span>{t(`scanconn.${key}`)}</span>
          <button type="button" className="btn" data-testid={`scanconn-test-${key}`}
            onClick={() => test.mutate(key)}>{t("scanconn.test")}</button>
          <button type="button" className="btn" data-testid={`scanconn-wipe-${key}`}
            onClick={() => wipe.mutate(key)}>{t("scanconn.wipe")}</button>
        </div>
      ))}
    </section>
  );
}
