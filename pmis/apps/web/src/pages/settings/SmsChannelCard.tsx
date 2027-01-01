import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOutbound, useOutboundDeliveries } from "@/api/outbound";
import { useRequeueSmsDelivery, useSaveSmsChannel, useSmsChannel, useTestSmsDestination, type SmsChannelRow } from "@/api/sms-channel";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";
import { Select } from '@/components/ui/Select';

/** The built-in text when the channel has no template (the same as the server: the title, then the link). */
const SMS_DEFAULT_TEMPLATE = "{title}\n{link}";
export const SMS_LIMIT = 480;
const SAMPLE = { title: "Task T-102 assigned", event: "task_assigned", link: "https://pmis.example/tasks/T-102", at: "2026-12-04 09:30" };
const EVENTS = ["task_assigned", "task_rejected", "reassigned", "assignment_request", "followed_change", "site_draft_assigned", "site_draft_approved", "site_draft_returned", "absence_alert", "import_batch", "record_created", "record_status_changed", "record_approved", "record_deleted"];
const KEY_HINT: Record<string, "key_hint_default" | "key_hint_twilio" | "key_hint_vonage" | "key_hint_local_http"> = {
  default: "key_hint_default",
  twilio: "key_hint_twilio",
  vonage: "key_hint_vonage",
  local_http: "key_hint_local_http",
};

const parseBackoff = (v: string): number[] => v.split(",").map((x) => Number(x.trim())).filter((x) => Number.isFinite(x) && x > 0);

/** Preview of a template with sample values, cut to the SMS limit of 480 characters. */
export function previewSmsTemplate(tpl: string): string {
  const text = (tpl.trim() ? tpl : SMS_DEFAULT_TEMPLATE).replace(/\{(title|event|link|at)\}/g, (_m, k: keyof typeof SAMPLE) => SAMPLE[k]);
  return text.slice(0, SMS_LIMIT);
}

/**
 * Settings, Alerts, Outbound: the SMS channel (N-063). Complete settings, off by default: provider, sender,
 * write-only provider key, templates (default + per-event override with a preview cut to 480), attempts and
 * backoff, a test message through the real queue, per-channel counts, and requeue of a failed delivery.
 * A destination of kind `sms` sends only when the master switch is on AND the channel is enabled AND the channel
 * has a key. Until the channels foundation of #2819 is installed the card stays dormant and nothing is sent.
 */
export function SmsChannelCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSmsChannel();
  const ob = useOutbound();
  const dq = useOutboundDeliveries();
  const save = useSaveSmsChannel();
  const test = useTestSmsDestination();
  const requeue = useRequeueSmsDelivery();
  const [row, setRow] = useState<SmsChannelRow | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState("default");
  const [sender, setSender] = useState("");
  const [secret, setSecret] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [attempts, setAttempts] = useState("3");
  const [backoff, setBackoff] = useState("1, 5, 30");
  const [tplDefault, setTplDefault] = useState("");
  const [tplKinds, setTplKinds] = useState<Record<string, string>>({});
  const [addKind, setAddKind] = useState("");
  const [localEndpoint, setLocalEndpoint] = useState("");
  const [localHost, setLocalHost] = useState("");
  const [localPort, setLocalPort] = useState("");
  const [localAuth, setLocalAuth] = useState<"bearer" | "basic">("bearer");
  const [testId, setTestId] = useState<string | null>(null);
  const [requeueId, setRequeueId] = useState<string | null>(null);

  if (q.isError || (!q.isLoading && !q.data?.row)) {
    return (
      <section className="space-y-2 rounded-md border border-line p-3 text-sm" data-testid="sms-channel">
        <h3 className="font-semibold">{t("sms.title")}</h3>
        <p className="text-xs text-mute" data-testid="sms-dormant">{t("sms.not_installed")}</p>
        <p className="text-xs text-mute">{t("sms.not_installed_hint")}</p>
      </section>
    );
  }
  if (!q.data?.row) return <p className="text-xs text-mute" data-testid="sms-channel-loading">{t("common.loading")}</p>;
  const c = q.data.row;
  const master = q.data.overview.master_enabled;
  const canSend = master && c.enabled && c.has_key;
  const smsDests = (ob.data?.destinations ?? []).filter((d) => (d.kind as string) === "sms" && d.active && !d.archived_at);
  const dead = (dq.data?.items ?? []).filter((r) => r.kind === "sms" && r.status === "dead");
  const open = () => {
    setRow(c);
    setEnabled(c.enabled);
    setProvider(c.provider);
    setSender(c.sender);
    setSecret("");
    setClearKey(false);
    setAttempts(String(c.max_attempts));
    setBackoff(c.backoff_minutes.join(", "));
    setTplDefault(c.templates.default ?? "");
    setTplKinds(Object.fromEntries(Object.entries(c.templates).filter(([k]) => k !== "default")));
    setAddKind("");
    const lg = c.definition?.local_gateway;
    setLocalEndpoint(lg?.endpoint ?? "");
    setLocalHost(lg?.allowlist?.[0]?.host ?? "");
    setLocalPort(lg?.allowlist?.[0] ? String(lg.allowlist[0].port) : "");
    setLocalAuth(lg?.auth ?? "bearer");
  };
  const close = () => setRow(null);
  const keyAfter = row ? (clearKey ? !!secret : row.has_key || !!secret) : false;
  const attemptsN = Number(attempts);
  const backoffN = parseBackoff(backoff);
  const bad = !Number.isInteger(attemptsN) || attemptsN < 1 || attemptsN > 8 || backoffN.length === 0 || backoffN.length > 8;
  const needKey = !!row && enabled && !keyAfter;
  const needSender = !!row && enabled && !sender.trim();
  const templates = (): Record<string, string> => ({
    ...(tplDefault.trim() ? { default: tplDefault } : {}),
    ...Object.fromEntries(Object.entries(tplKinds).filter(([, v]: [string, string]) => v.trim())),
  });
  return (
    <section className="space-y-2 rounded-md border border-line p-3 text-sm" data-testid="sms-channel">
      <h3 className="font-semibold">{t("sms.title")}</h3>
      <p className="text-xs text-mute">{t("sms.note")}</p>
      <div className="text-xs" data-testid="sms-state">
        {c.enabled ? t("outbound.channel_on") : t("outbound.channel_off")} ·{" "}
        {c.has_key ? t("outbound.channel_key_set") : t("outbound.channel_key_missing")} ·{" "}
        {t(`sms.provider_${provider === "vonage" ? "vonage" : provider === "twilio" ? "twilio" : "default"}`)}
      </div>
      <div className="text-xs text-mute" data-testid="sms-stats">
        {t("outbound.channel_stats", { queued: c.queued, held: c.held, sent: c.sent_24h, dead: c.dead_24h })}
      </div>
      {c.last_error && (
        <div className="text-xs text-danger" data-testid="sms-error">{t("outbound.channel_last_error", { text: c.last_error })}</div>
      )}
      <button className="btn" data-testid="sms-edit" aria-label={`${t("outbound.channel_edit")}: ${t("sms.title")}`} onClick={open}>
        {t("outbound.channel_edit")}
      </button>

      <div className="space-y-1 pt-1">
        <h4 className="font-semibold">{t("sms.test_title")}</h4>
        <p className="text-xs text-mute">{t("sms.test_note")}</p>
        {!canSend && <p className="text-xs text-danger" data-testid="sms-test-disabled">{t("sms.test_disabled")}</p>}
        {smsDests.length === 0 && <p className="text-xs text-mute">{t("sms.test_no_destination")}</p>}
        {smsDests.map((d) => (
          <div key={d.id} className="flex items-center gap-2 text-xs">
            <span>{d.label} <span className="mono text-mute" dir="ltr">{d.target}</span></span>
            <button className="btn" data-testid={`sms-test-${d.id}`} disabled={!canSend} onClick={() => setTestId(d.id)}>
              {t("outbound.test")}
            </button>
          </div>
        ))}
      </div>

      <div className="space-y-1 pt-1">
        <h4 className="font-semibold">{t("sms.dead_title")}</h4>
        {dead.length === 0 && <p className="text-xs text-mute">{t("sms.dead_none")}</p>}
        {dead.map((r) => (
          <div key={r.id} className="flex items-center gap-2 text-xs" data-testid={`sms-dead-${r.id}`}>
            <span>{r.event} · {r.last_error ?? t("outbound.status_dead")}</span>
            <button className="btn" data-testid={`sms-requeue-${r.id}`} onClick={() => setRequeueId(r.id)}>
              {t("outbound.requeue")}
            </button>
          </div>
        ))}
      </div>

      {row && (
        <FormDialog
          open
          wide
          onClose={close}
          testid="sms-dialog"
          title={t("outbound.channel_dialog", { name: t("sms.title") })}
          busy={save.isPending}
          disabled={bad || needKey || needSender}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) =>
            save.mutate(
              {
                body: {
                  reason,
                  enabled,
                  provider,
                  sender: sender.trim(),
                  ...(secret ? { secret } : {}),
                  ...(clearKey && !secret ? { clear_key: true } : {}),
                  templates: templates(),
                  max_attempts: attemptsN,
                  backoff_minutes: backoffN,
                  version: row.version,
                  ...(provider === "local_http"
                    ? { local_gateway: { enabled: true, endpoint: localEndpoint.trim(), allowlist: [{ host: localHost.trim(), port: Number(localPort) }], auth: localAuth } }
                    : {}),
                },
              },
              { onSuccess: () => { toast(t("settings.audited")); close(); } },
            )
          }
        >
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="sms-enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
              {t("outbound.channel_enabled")}
            </label>
            {needKey && <p className="text-xs text-danger" data-testid="sms-needs-key">{t("outbound.channel_needs_key")}</p>}
            {needSender && <p className="text-xs text-danger" data-testid="sms-needs-sender">{t("outbound.channel_needs_sender")}</p>}
            <label className="block text-sm">
              {t("sms.provider")}
              <Select className="input mt-1 w-full" data-testid="sms-provider" value={provider} onChange={(e) => setProvider(e.target.value)}>
                <option value="default">{t("sms.provider_default")}</option>
                <option value="twilio">{t("sms.provider_twilio")}</option>
                <option value="vonage">{t("sms.provider_vonage")}</option>
                <option value="local_http">{t("sms.provider_local_http")}</option>
              </Select>
              <span className="text-xs text-mute">{t("sms.provider_hint")}</span>
            </label>
            {provider === "local_http" && (
              <fieldset className="space-y-2 rounded-md border border-line p-2">
                <legend className="text-sm font-semibold">{t("sms.local_gateway")}</legend>
                <p className="text-xs text-mute">{t("sms.local_gateway_hint")}</p>
                <label className="block text-sm">
                  {t("sms.local_endpoint")}
                  <input className="input mt-1 w-full" dir="ltr" data-testid="sms-local-endpoint" value={localEndpoint} maxLength={500} onChange={(e) => setLocalEndpoint(e.target.value)} />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-sm">
                    {t("sms.local_allow_host")}
                    <input className="input mt-1 w-full" dir="ltr" data-testid="sms-local-host" value={localHost} maxLength={253} onChange={(e) => setLocalHost(e.target.value)} />
                  </label>
                  <label className="block text-sm">
                    {t("sms.local_allow_port")}
                    <input className="input mt-1 w-full" dir="ltr" inputMode="numeric" data-testid="sms-local-port" value={localPort} onChange={(e) => setLocalPort(e.target.value)} />
                  </label>
                </div>
                <label className="block text-sm">
                  {t("sms.local_auth")}
                  <Select className="input mt-1 w-full" data-testid="sms-local-auth" value={localAuth} onChange={(e) => setLocalAuth(e.target.value as "bearer" | "basic")}>
                    <option value="bearer">{t("sms.local_auth_bearer")}</option>
                    <option value="basic">{t("sms.local_auth_basic")}</option>
                  </Select>
                </label>
              </fieldset>
            )}
            <label className="block text-sm">
              {t("outbound.channel_sender")}
              <input className="input mt-1 w-full" dir="ltr" data-testid="sms-sender" value={sender} maxLength={100} onChange={(e) => setSender(e.target.value)} />
              <span className="text-xs text-mute">{t("sms.sender_hint")}</span>
            </label>
            <label className="block text-sm">
              {t("outbound.channel_secret")}
              <input className="input mt-1 w-full" dir="ltr" type="password" autoComplete="new-password" data-testid="sms-secret" value={secret} maxLength={500} onChange={(e) => setSecret(e.target.value)} />
              <span className="text-xs text-mute">{t(`sms.${KEY_HINT[provider] ?? "key_hint_default"}`)}</span>
            </label>
            {row.has_key && (
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" data-testid="sms-clear-key" checked={clearKey} onChange={(e) => setClearKey(e.target.checked)} />
                {t("outbound.channel_clear_key")}
              </label>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-sm">
                {t("outbound.channel_attempts")}
                <input className="input mt-1 w-full" inputMode="numeric" data-testid="sms-attempts" value={attempts} onChange={(e) => setAttempts(e.target.value)} />
              </label>
              <label className="block text-sm">
                {t("outbound.channel_backoff")}
                <input className="input mt-1 w-full" dir="ltr" data-testid="sms-backoff" value={backoff} onChange={(e) => setBackoff(e.target.value)} />
              </label>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold">{t("outbound.channel_templates")}</legend>
              <p className="text-xs text-mute">{t("outbound.channel_template_hint", { limit: SMS_LIMIT })}</p>
              <label className="block text-sm">
                {t("outbound.channel_template_default")}
                <textarea className="input mt-1 w-full" dir="auto" rows={3} maxLength={500} placeholder={SMS_DEFAULT_TEMPLATE} data-testid="sms-template-default" value={tplDefault} onChange={(e) => setTplDefault(e.target.value)} />
              </label>
              <p className="text-xs" data-testid="sms-preview">
                <span className="text-mute">{t("outbound.channel_preview")}: </span>
                <span className="whitespace-pre-wrap" dir="auto">{previewSmsTemplate(tplDefault)}</span>
              </p>
              {Object.entries(tplKinds).map(([k, v]) => (
                <div key={k} className="space-y-1" data-testid={`sms-template-row-${k}`}>
                  <label className="block text-sm">
                    {t("outbound.channel_template_for", { event: t(`outbound.event_${k}`, { defaultValue: k }) })}
                    <textarea className="input mt-1 w-full" dir="auto" rows={2} maxLength={500} data-testid={`sms-template-${k}`} value={v} onChange={(e) => setTplKinds({ ...tplKinds, [k]: e.target.value })} />
                  </label>
                  <button type="button" className="btn" data-testid={`sms-template-remove-${k}`} onClick={() => setTplKinds(Object.fromEntries(Object.entries(tplKinds).filter(([x]) => x !== k)))}>
                    {t("outbound.channel_template_remove")}
                  </button>
                </div>
              ))}
              <div className="flex items-center gap-2">
                <Select className="input w-56" aria-label={t("outbound.channel_template_add")} data-testid="sms-template-kind" value={addKind} onChange={(e) => setAddKind(e.target.value)}>
                  <option value="">{t("outbound.channel_template_add")}</option>
                  {EVENTS.filter((e) => !(e in tplKinds)).map((e) => <option key={e} value={e}>{t(`outbound.event_${e}`)}</option>)}
                </Select>
                <button type="button" className="btn" data-testid="sms-template-add" disabled={!addKind} onClick={() => { setTplKinds({ ...tplKinds, [addKind]: "" }); setAddKind(""); }}>
                  {t("outbound.add")}
                </button>
              </div>
            </fieldset>
          </div>
        </FormDialog>
      )}

      {testId && (
        <FormDialog
          open
          onClose={() => setTestId(null)}
          testid="sms-test-dialog"
          title={t("sms.test_title")}
          busy={test.isPending}
          error={test.isError ? errText(test.error, t) : null}
          onSubmit={(reason) => test.mutate({ id: testId, reason }, { onSuccess: () => { toast(t("outbound.test_sent")); setTestId(null); } })}
        >
          <p className="text-sm">{t("sms.test_note")}</p>
        </FormDialog>
      )}

      {requeueId && (
        <FormDialog
          open
          onClose={() => setRequeueId(null)}
          testid="sms-requeue-dialog"
          title={t("outbound.requeue")}
          busy={requeue.isPending}
          error={requeue.isError ? errText(requeue.error, t) : null}
          onSubmit={(reason) => requeue.mutate({ id: requeueId, reason }, { onSuccess: () => { toast(t("settings.audited")); setRequeueId(null); } })}
        >
          <p className="text-sm">{t("outbound.requeue_note")}</p>
        </FormDialog>
      )}
    </section>
  );
}
