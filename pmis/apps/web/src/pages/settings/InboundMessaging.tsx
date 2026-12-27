import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useInboundSettings, useInboundTest, useInboundWipe, useSaveInboundSettings,
  type InboundTestResult,
} from "../../api/inboundMessaging";

const SECRET_FIELDS = [
  "whatsapp_app_secret", "whatsapp_verify_token", "whatsapp_access_token",
  "telegram_secret_token", "telegram_bot_token", "sms_secret", "smpp_password",
] as const;

/**
 * Package 45 settings surface: OFF by default, sealed write-only secrets
 * (shown as present/absent only), a real Test Connection whose fingerprint
 * must match before enabling, sender mapping for ACK/APPROVE, full delete.
 */
export function InboundMessaging() {
  const { t } = useTranslation();
  const q = useInboundSettings();
  const save = useSaveInboundSettings();
  const test = useInboundTest();
  const wipe = useInboundWipe();
  const [enabled, setEnabled] = useState(false);
  const [allowDecisions, setAllowDecisions] = useState(false);
  const [smppHost, setSmppHost] = useState("");
  const [smppPort, setSmppPort] = useState(2775);
  const [smppSystemId, setSmppSystemId] = useState("");
  const [phoneId, setPhoneId] = useState("");
  const [senderMap, setSenderMap] = useState("[]");
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<InboundTestResult | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!q.data) return;
    setEnabled(q.data.enabled);
    setAllowDecisions(q.data.allow_inbound_decisions);
    setSmppHost(q.data.smpp_host ?? "");
    setSmppPort(q.data.smpp_port);
    setSmppSystemId(q.data.smpp_system_id ?? "");
    setPhoneId(q.data.whatsapp_phone_number_id ?? "");
    setSenderMap(JSON.stringify(q.data.sender_map, null, 1));
  }, [q.data]);

  if (!q.data) return <section className="card p-4" data-testid="inbound-messaging">{t("inboundmsg.note")}</section>;
  const s = q.data;

  const onSave = () => {
    setError("");
    let map: unknown;
    try { map = JSON.parse(senderMap); } catch { setError(t("inboundmsg.sender_map_invalid")); return; }
    const entered = Object.fromEntries(Object.entries(secrets).filter(([, v]) => v.length > 0));
    save.mutate({
      reason,
      config: {
        enabled, allow_inbound_decisions: allowDecisions,
        smpp_host: smppHost || null, smpp_port: smppPort, smpp_system_id: smppSystemId || null,
        whatsapp_phone_number_id: phoneId || null, sender_map: map,
      },
      secrets: entered,
    }, {
      onSuccess: () => setSecrets({}),
      onError: (e) => setError(e instanceof Error ? e.message : String(e)),
    });
  };

  return (
    <section className="card space-y-3 p-4" data-testid="inbound-messaging">
      <h2 className="font-bold">{t("inboundmsg.title")}</h2>
      <p className="text-sm text-mute">{t("inboundmsg.note")}</p>
      <p className="text-sm" data-testid="inboundmsg-state">
        {s.enabled ? t("inboundmsg.on") : t("inboundmsg.off")}
        {" · "}{s.test_matches ? t("inboundmsg.test_ok") : t("inboundmsg.test_needed")}
      </p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} data-testid="inboundmsg-enabled" />
        {t("inboundmsg.enabled")}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={allowDecisions} onChange={(e) => setAllowDecisions(e.target.checked)} data-testid="inboundmsg-decisions" />
        {t("inboundmsg.allow_decisions")}
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm">{t("inboundmsg.smpp_host")}
          <input className="input w-full" value={smppHost} onChange={(e) => setSmppHost(e.target.value)} data-testid="inboundmsg-smpp-host" /></label>
        <label className="text-sm">{t("inboundmsg.smpp_port")}
          <input className="input w-full" type="number" value={smppPort} onChange={(e) => setSmppPort(Number(e.target.value))} data-testid="inboundmsg-smpp-port" /></label>
        <label className="text-sm">{t("inboundmsg.smpp_system_id")}
          <input className="input w-full" value={smppSystemId} onChange={(e) => setSmppSystemId(e.target.value)} data-testid="inboundmsg-smpp-system" /></label>
        <label className="text-sm">{t("inboundmsg.whatsapp_phone_id")}
          <input className="input w-full" value={phoneId} onChange={(e) => setPhoneId(e.target.value)} data-testid="inboundmsg-phone-id" /></label>
      </div>
      {SECRET_FIELDS.map((name) => (
        <label key={name} className="block text-sm">
          {t(`inboundmsg.secret_${name}`)}
          {s.has_secret[name] ? ` (${t("inboundmsg.secret_present")})` : ""}
          <input className="input w-full" type="password" autoComplete="new-password"
            value={secrets[name] ?? ""} placeholder={t("inboundmsg.secret_write_only")}
            onChange={(e) => setSecrets((v) => ({ ...v, [name]: e.target.value }))}
            data-testid={`inboundmsg-secret-${name}`} />
        </label>
      ))}
      <label className="block text-sm">{t("inboundmsg.sender_map")}
        <textarea className="input w-full font-mono text-xs" rows={4} value={senderMap}
          onChange={(e) => setSenderMap(e.target.value)} data-testid="inboundmsg-sender-map" /></label>
      <label className="block text-sm">{t("inboundmsg.reason")}
        <input className="input w-full" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="inboundmsg-reason" /></label>
      {error && <p className="text-sm text-danger" data-testid="inboundmsg-error">{error}</p>}
      {result && (
        <ul className="text-sm" data-testid="inboundmsg-test-result">
          {Object.entries(result.checks).map(([channel, check]) => (
            <li key={channel}>{channel}: {check.state} — {check.detail}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="inboundmsg-save" onClick={onSave}>{t("inboundmsg.save")}</button>
        <button type="button" className="btn" data-testid="inboundmsg-test"
          onClick={() => test.mutate(undefined, { onSuccess: setResult })}>{t("inboundmsg.test")}</button>
        <button type="button" className="btn" data-testid="inboundmsg-wipe"
          onClick={() => wipe.mutate(reason || "inbound messaging full delete")}>{t("inboundmsg.wipe")}</button>
      </div>
    </section>
  );
}
