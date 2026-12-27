import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useScanConnectorSave, useScanConnectorTest, useScanConnectorWipe } from "../../api/scanConnectors";

/** Packages 30/58 settings surface: OFF by default, sealed secret, Test before enable, full delete. */
export function ScanConnectors() {
  const { t } = useTranslation();
  const test = useScanConnectorTest();
  const wipe = useScanConnectorWipe();
  const save = useScanConnectorSave();
  const [apiKey, setApiKey] = useState("");
  const [icapUrl, setIcapUrl] = useState("");
  return (
    <section className="card space-y-3 p-4" data-testid="scan-connectors">
      <h2 className="font-bold">{t("scanconn.title")}</h2>
      <p className="text-sm text-mute">{t("scanconn.note")}</p>
      {([["documents.scan_connectors"], ["documents.virustotal_icap"]] as const).map(([key]) => (
        <div key={key} className="flex items-center gap-2">
          <span>{t(`scanconn.${key}`)}</span>
          <button type="button" className="btn" data-testid={`scanconn-test-${key}`}
            onClick={() => test.mutate(key)}>{t("scanconn.test")}</button>
          <button type="button" className="btn" data-testid={`scanconn-wipe-${key}`}
            onClick={() => wipe.mutate(key)}>{t("scanconn.wipe")}</button>
        </div>
      ))}
      <div className="flex items-center gap-2">
        <label>
          {t("scanconn.api_key")}
          <input type="password" autoComplete="off" data-testid="scanconn-api-key"
            value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
        </label>
        <label>
          {t("scanconn.icap_url")}
          <input type="text" dir="ltr" data-testid="scanconn-icap-url" placeholder="icap://host:1344/avscan"
            value={icapUrl} onChange={(e) => setIcapUrl(e.target.value)} />
        </label>
        <button type="button" className="btn" data-testid="scanconn-save-virustotal"
          onClick={() => save.mutate({
            key: "documents.virustotal_icap",
            api_key: apiKey || undefined,
            config: icapUrl ? { icap_url: icapUrl } : {},
          })}>{t("scanconn.save")}</button>
      </div>
      <p className="text-sm text-mute">{t("scanconn.sealed_note")}</p>
    </section>
  );
}
