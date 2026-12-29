import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useInboundMessages, useInboundReport, useInboundSettings, useInboundTest, useInboundWipe, useSaveInboundSettings,
  type InboundMessageRow, type InboundTestResult,
} from "../api/inboundMessaging";
import {
  INBOUND_MESSAGING_ENDPOINTS, INBOUND_MESSAGING_LABELS, INBOUND_MESSAGING_PERMISSION_KEY,
  INBOUND_MESSAGING_ROUTE_ID, evaluateInboundTest, inboundMessagingEnabled, inboundMessagingSurface,
  type InboundMessagingLanguage, type InboundMessagingRefusal, type InboundMessagingRequest,
} from "../../../connectmobile/src/inbound-messaging";

const SECRET_FIELDS = [
  "whatsapp_app_secret", "whatsapp_verify_token", "whatsapp_access_token",
  "telegram_secret_token", "telegram_bot_token", "sms_secret", "smpp_password",
] as const;
const SENDER_CHANNELS = ["whatsapp", "telegram", "sms", "smpp"] as const;
type SenderRow = { channel: string; from: string; user_id: string };

/**
 * Package 45 settings surface: OFF by default, sealed write-only secrets
 * (shown as present/absent only, clearable), a real Test Connection whose
 * fingerprint must match before enabling, structured sender mapping for
 * ACK/APPROVE, recorded messages with cursor pagination, full delete.
 */
export function InboundMessaging() {
  const { t, i18n } = useTranslation();
  const q = useInboundSettings();
  const save = useSaveInboundSettings();
  const test = useInboundTest();
  const wipe = useInboundWipe();
  const report = useInboundReport();
  const [enabled, setEnabled] = useState(false);
  const [allowDecisions, setAllowDecisions] = useState(false);
  const [smppHost, setSmppHost] = useState("");
  const [smppPort, setSmppPort] = useState(2775);
  const [smppTls, setSmppTls] = useState(false);
  const [smppSystemId, setSmppSystemId] = useState("");
  const [phoneId, setPhoneId] = useState("");
  const [refFields, setRefFields] = useState("ref, code, number, ticket_ref, permit_ref");
  const [senderRows, setSenderRows] = useState<SenderRow[]>([]);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [clearSecrets, setClearSecrets] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<InboundTestResult | null>(null);
  const [error, setError] = useState("");
  const [cursor, setCursor] = useState<{ before: string; before_id: string } | null>(null);
  const [older, setOlder] = useState<InboundMessageRow[]>([]);
  const messages = useInboundMessages(cursor);

  const [seededFor, setSeededFor] = useState<unknown>(null);
  // Seed the form from the stored values: adjusting state during render is
  // the React-recommended alternative to an effect for this.
  if (q.data && seededFor !== q.data) {
    setSeededFor(q.data);
    setEnabled(q.data.enabled);
    setAllowDecisions(q.data.allow_inbound_decisions);
    setSmppHost(q.data.smpp_host ?? "");
    setSmppPort(q.data.smpp_port);
    setSmppTls(q.data.smpp_tls);
    setSmppSystemId(q.data.smpp_system_id ?? "");
    setPhoneId(q.data.whatsapp_phone_number_id ?? "");
    setRefFields((q.data.ref_fields ?? []).join(", "));
    setSenderRows(q.data.sender_map.map((m) => ({ ...m })));
  }

  if (q.isError) {
    return (
      <section className="card p-4" data-testid="inbound-messaging">
        <p className="text-sm text-danger">{t("inboundmsg.load_error")}</p>
      </section>
    );
  }
  if (!q.data) return <section className="card p-4" data-testid="inbound-messaging">{t("inboundmsg.note")}</section>;
  const s = q.data;
  const lang: InboundMessagingLanguage = i18n.language === "ar" ? "ar" : "en";
  const surface = inboundMessagingSurface(lang);
  const testVerdict = evaluateInboundTest(s);
  const testRefusal: InboundMessagingRefusal | undefined = testVerdict.refusal;
  const settingsDoor: InboundMessagingRequest = { method: "GET", path: INBOUND_MESSAGING_ENDPOINTS.settings };
  const dirty = enabled !== s.enabled || allowDecisions !== s.allow_inbound_decisions
    || smppHost !== (s.smpp_host ?? "") || smppPort !== s.smpp_port || smppTls !== s.smpp_tls
    || smppSystemId !== (s.smpp_system_id ?? "") || phoneId !== (s.whatsapp_phone_number_id ?? "")
    || refFields !== (s.ref_fields ?? []).join(", ")
    || JSON.stringify(senderRows) !== JSON.stringify(s.sender_map)
    || Object.values(secrets).some((v) => v.length > 0)
    || Object.values(clearSecrets).some(Boolean);
  const shownMessages = [...older, ...(messages.data?.items ?? [])];

  const onSave = () => {
    setError("");
    const entered: Record<string, string | null> = Object.fromEntries(
      Object.entries(secrets).filter(([, v]) => v.length > 0),
    );
    for (const name of SECRET_FIELDS) if (clearSecrets[name]) entered[name] = null;
    save.mutate({
      reason,
      config: {
        enabled, allow_inbound_decisions: allowDecisions,
        smpp_host: smppHost || null, smpp_port: smppPort, smpp_tls: smppTls, smpp_system_id: smppSystemId || null,
        whatsapp_phone_number_id: phoneId || null,
        ref_fields: refFields.split(",").map((f) => f.trim()).filter(Boolean),
        sender_map: senderRows.filter((r) => r.from.trim() || r.user_id.trim()),
      },
      secrets: entered,
    }, {
      onSuccess: () => { setSecrets({}); setClearSecrets({}); },
      onError: (e) => setError(e instanceof Error ? e.message : String(e)),
    });
  };

  return (
    <section className="card space-y-3 p-4" data-testid="inbound-messaging"
      data-route={INBOUND_MESSAGING_ROUTE_ID} data-permission={INBOUND_MESSAGING_PERMISSION_KEY}
      data-settings-door={settingsDoor.path}>
      <h2 className="font-bold">{t("inboundmsg.title")}</h2>
      <p className="text-sm text-mute">{t("inboundmsg.note")}</p>
      <p className="text-sm" data-testid="inboundmsg-state">
        {inboundMessagingEnabled(s) ? t("inboundmsg.on") : t("inboundmsg.off")}
        {" · "}{s.test_matches ? t("inboundmsg.test_ok") : t("inboundmsg.test_needed")}
      </p>
      <div className="text-sm" data-testid="inboundmsg-webhooks">
        <p className="font-semibold">{t("inboundmsg.webhooks")}</p>
        <ul className="font-mono text-xs">
          <li>POST {INBOUND_MESSAGING_ENDPOINTS.whatsappWebhook}</li>
          <li>POST {INBOUND_MESSAGING_ENDPOINTS.telegramWebhook}</li>
          <li>POST {INBOUND_MESSAGING_ENDPOINTS.smsWebhook}</li>
        </ul>
        <p className="text-xs text-mute">{t("inboundmsg.webhooks_note")}</p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} data-testid="inboundmsg-enabled" />
        {t("inboundmsg.enabled")}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={allowDecisions} onChange={(e) => setAllowDecisions(e.target.checked)} data-testid="inboundmsg-decisions" />
        {t("inboundmsg.allow_decisions")}
      </label>
      <p className="text-xs text-mute">{t("inboundmsg.decisions_note")}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm">{t("inboundmsg.smpp_host")}
          <input className="input w-full" value={smppHost} onChange={(e) => setSmppHost(e.target.value)} data-testid="inboundmsg-smpp-host" /></label>
        <label className="text-sm">{t("inboundmsg.smpp_port")}
          <input className="input w-full" type="number" min={1} max={65535} value={smppPort} onChange={(e) => setSmppPort(Number(e.target.value))} data-testid="inboundmsg-smpp-port" /></label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={smppTls} onChange={(e) => setSmppTls(e.target.checked)} data-testid="inboundmsg-smpp-tls" />
          {t("inboundmsg.smpp_tls")}
        </label>
        <label className="text-sm">{t("inboundmsg.smpp_system_id")}
          <input className="input w-full" value={smppSystemId} onChange={(e) => setSmppSystemId(e.target.value)} data-testid="inboundmsg-smpp-system" /></label>
        <label className="text-sm">{t("inboundmsg.whatsapp_phone_id")}
          <input className="input w-full" inputMode="numeric" value={phoneId} onChange={(e) => setPhoneId(e.target.value)} data-testid="inboundmsg-phone-id" /></label>
      </div>
      <label className="block text-sm">{t("inboundmsg.ref_fields")}
        <input className="input w-full" value={refFields} onChange={(e) => setRefFields(e.target.value)} data-testid="inboundmsg-ref-fields" />
        <span className="text-xs text-mute">{t("inboundmsg.ref_fields_note")}</span>
      </label>
      {SECRET_FIELDS.map((name) => (
        <div key={name} className="text-sm">
          <label className="block">
            {t(`inboundmsg.secret_${name}`)}
            {s.has_secret[name] ? ` (${t("inboundmsg.secret_present")})` : ""}
            <input className="input w-full" type="password" autoComplete="new-password"
              value={secrets[name] ?? ""} aria-label={t("inboundmsg.secret_write_only")}
              onChange={(e) => setSecrets((v) => ({ ...v, [name]: e.target.value }))}
              data-testid={`inboundmsg-secret-${name}`} />
          </label>
          {s.has_secret[name] && (
            <label className="mt-1 flex items-center gap-2 text-xs">
              <input type="checkbox" checked={Boolean(clearSecrets[name])}
                onChange={(e) => setClearSecrets((v) => ({ ...v, [name]: e.target.checked }))}
                data-testid={`inboundmsg-secret-clear-${name}`} />
              {t("inboundmsg.secret_clear")}
            </label>
          )}
        </div>
      ))}
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t("inboundmsg.sender_map")}</legend>
        <p className="text-xs text-mute">{t("inboundmsg.sender_map_note")}</p>
        {senderRows.map((row, i) => (
          <div key={i} className="grid gap-2 sm:grid-cols-4">
            <label className="text-xs">{t("inboundmsg.sender_channel")}
              <select className="input w-full" value={row.channel} data-testid={`inboundmsg-sender-channel-${i}`}
                onChange={(e) => setSenderRows((rows) => rows.map((r, j) => (j === i ? { ...r, channel: e.target.value } : r)))}>
                {SENDER_CHANNELS.map((c) => <option key={c} value={c}>{c}</option>)}
              </select></label>
            <label className="text-xs">{t("inboundmsg.sender_from")}
              <input className="input w-full" value={row.from} data-testid={`inboundmsg-sender-from-${i}`}
                onChange={(e) => setSenderRows((rows) => rows.map((r, j) => (j === i ? { ...r, from: e.target.value } : r)))} /></label>
            <label className="text-xs">{t("inboundmsg.sender_user")}
              <input className="input w-full" value={row.user_id} data-testid={`inboundmsg-sender-user-${i}`}
                onChange={(e) => setSenderRows((rows) => rows.map((r, j) => (j === i ? { ...r, user_id: e.target.value } : r)))} /></label>
            <button type="button" className="btn self-end" data-testid={`inboundmsg-sender-remove-${i}`}
              onClick={() => setSenderRows((rows) => rows.filter((_, j) => j !== i))}>
              {t("inboundmsg.sender_remove")}
            </button>
          </div>
        ))}
        <button type="button" className="btn" data-testid="inboundmsg-sender-add"
          onClick={() => setSenderRows((rows) => [...rows, { channel: "whatsapp", from: "", user_id: "" }])}>
          {t("inboundmsg.sender_add")}
        </button>
      </fieldset>
      <label className="block text-sm">{t("inboundmsg.reason")}
        <input className="input w-full" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="inboundmsg-reason" /></label>
      {dirty && <p className="text-xs text-mute" data-testid="inboundmsg-dirty">{t("inboundmsg.test_dirty")}</p>}
      {error && <p className="text-sm text-danger" data-testid="inboundmsg-error">{error}</p>}
      {result && (
        <ul className="text-sm" data-testid="inboundmsg-test-result">
          {Object.entries(result.checks).map(([channel, check]) => (
            <li key={channel}>{channel}: {check.state} — {check.detail}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="inboundmsg-save" disabled={!reason.trim()} onClick={onSave}>{t("inboundmsg.save")}</button>
        <button type="button" className="btn" data-testid="inboundmsg-test" disabled={dirty || !testVerdict.allowed}
          title={testRefusal ?? INBOUND_MESSAGING_LABELS[lang].testConnection}
          onClick={() => test.mutate(s, {
            onSuccess: setResult,
            onError: (e) => setError(e instanceof Error ? e.message : String(e)),
          })}>{t("inboundmsg.test")}</button>
        <button type="button" className="btn" data-testid="inboundmsg-report" disabled={report.isPending}
          onClick={() => report.mutate(undefined, {
            onError: (e) => setError(e instanceof Error ? e.message : String(e)),
          })}>{surface.labels.report}</button>
        <button type="button" className="btn" data-testid="inboundmsg-wipe"
          onClick={() => {
            if (!window.confirm(t("inboundmsg.wipe_confirm"))) return;
            wipe.mutate(reason || "inbound messaging full delete", {
              onSuccess: () => { setSecrets({}); setClearSecrets({}); setResult(null); },
              onError: (e) => setError(e instanceof Error ? e.message : String(e)),
            });
          }}>{t("inboundmsg.wipe")}</button>
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t("inboundmsg.messages")}</h3>
        {shownMessages.length === 0
          ? <p className="text-sm text-mute">{t("inboundmsg.messages_empty")}</p>
          : (
            <ul className="space-y-1 text-xs" data-testid="inboundmsg-messages">
              {shownMessages.map((m) => (
                <li key={m.id}>
                  {m.created_at} · {m.channel} · {m.command}{m.ref ? ` ${m.ref}` : ""} · {m.apply_state}
                  {m.apply_detail ? ` — ${m.apply_detail}` : ""}
                </li>
              ))}
            </ul>
          )}
        {messages.data?.next_cursor && (
          <button type="button" className="btn" data-testid="inboundmsg-messages-more"
            onClick={() => {
              setOlder(shownMessages);
              setCursor(messages.data!.next_cursor);
            }}>{t("inboundmsg.messages_more")}</button>
        )}
      </div>
    </section>
  );
}
