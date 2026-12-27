import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAddCustomChannel, useDeleteCustomChannel, useOutboundChannels, useSaveOutboundChannel, useTestCustomChannel, type ChannelKey, type CustomChannelDefinition, type OutboundChannel } from "@/api/outbound";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";
import { Select } from '@/components/ui/Select';

/** The built-in text when a channel has no template (the same as the server: the title, then the link). */
const DEFAULT_TEMPLATE = "{title}\n{link}";
const LIMIT: Record<string, number> = { whatsapp: 1000, sms: 480, telegram: 1000, mock: 1000 };
const isCustom = (c: OutboundChannel) => c.channel.startsWith("custom_");
const defOf = (c: OutboundChannel) => (c.definition ?? {}) as Partial<CustomChannelDefinition>;
const SAMPLE = { title: "Task T-102 assigned", event: "task_assigned", link: "https://pmis.example/tasks/T-102", at: "2026-12-04 09:30" };
const EVENTS = ["task_assigned", "task_rejected", "reassigned", "assignment_request", "followed_change", "site_draft_assigned", "site_draft_approved", "site_draft_returned", "absence_alert", "import_batch", "record_created", "record_status_changed", "record_approved", "record_deleted"];

/** Preview of a template with sample values, cut to the channel limit. */
export function previewTemplate(tpl: string, channel: ChannelKey): string {
  const text = (tpl.trim() ? tpl : DEFAULT_TEMPLATE).replace(/\{(title|event|link|at)\}/g, (_m, k: keyof typeof SAMPLE) => SAMPLE[k]);
  return text.slice(0, LIMIT[channel]);
}

const parseBackoff = (v: string): number[] => v.split(",").map((x) => Number(x.trim())).filter((x) => Number.isFinite(x) && x > 0);

/**
 * Settings, Alerts, Outbound: the messenger channels (N-063). Every channel is off by default and has no key. The provider key is write-only (has_key only). A channel
 * sends only when the master switch is on, the channel is on and it has its key (the test channel needs none). Counts and the last error are shown per channel.
 */
export function OutboundChannelsCard() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useOutboundChannels();
  const save = useSaveOutboundChannel();
  const addCustom = useAddCustomChannel();
  const testCustom = useTestCustomChannel();
  const deleteCustom = useDeleteCustomChannel();
  const [proofs, setProofs] = useState<Record<string, { v: 1; exp: number; mac: string }>>({});
  const [testing, setTesting] = useState<OutboundChannel | null>(null);
  const [deleting, setDeleting] = useState<OutboundChannel | null>(null);
  const [adding, setAdding] = useState(false);
  const [nc, setNc] = useState({ slug: "", label_en: "", label_ar: "", endpoint: "", method: "POST" as "POST" | "PUT", auth: "bearer" as CustomChannelDefinition["auth"], auth_header: "", timestamp_header: "", nonce_header: "", delivery_header: "", sender: "", template_default: "", max_attempts: "3", backoff_minutes: "1, 5, 30", payload_template: '{"to":"{to}","text":"{text}"}', secret: "", events: "task_assigned", max_text: "1000" });
  const ncBad = !/^[a-z][a-z0-9_]{1,39}$/.test(nc.slug) || !nc.label_en.trim() || !nc.label_ar.trim() || !nc.endpoint.startsWith("https://") || (nc.auth !== "none" && !nc.secret) || !nc.payload_template.includes("{text}");
  const labelOf = (c: OutboundChannel) => isCustom(c) ? ((i18n.language === "ar" ? defOf(c).label_ar : defOf(c).label_en) || c.channel) : t(`outbound.channel_${c.channel}`);
  const [ch, setCh] = useState<OutboundChannel | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [sender, setSender] = useState("");
  const [secret, setSecret] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [toRecipient, setToRecipient] = useState(false);
  const [attempts, setAttempts] = useState("3");
  const [backoff, setBackoff] = useState("1, 5, 30");
  const [tplDefault, setTplDefault] = useState("");
  const [tplKinds, setTplKinds] = useState<Record<string, string>>({});
  const [addKind, setAddKind] = useState("");
  const [tplName, setTplName] = useState("");
  const [tplLang, setTplLang] = useState("");
  const open = (c: OutboundChannel) => {
    setCh(c);
    setEnabled(c.enabled);
    setSender(c.sender);
    setSecret("");
    setClearKey(false);
    setToRecipient(c.to_recipient);
    setAttempts(String(c.max_attempts));
    setBackoff(c.backoff_minutes.join(", "));
    setTplDefault(c.templates.default ?? "");
    setTplKinds(Object.fromEntries(Object.entries(c.templates).filter(([k]) => k !== "default" && k !== "approved_template_name" && k !== "approved_template_language")));
    setTplName(c.templates.approved_template_name ?? "");
    setTplLang(c.templates.approved_template_language ?? "");
    setAddKind("");
  };
  const close = () => setCh(null);
  const personal = ch?.channel === "whatsapp" || ch?.channel === "sms";
  const keyAfter = ch ? (clearKey ? !!secret : ch.has_key || !!secret) : false;
  const attemptsN = Number(attempts);
  const backoffN = parseBackoff(backoff);
  const bad = !Number.isInteger(attemptsN) || attemptsN < 1 || attemptsN > 8 || backoffN.length === 0 || backoffN.length > 8;
  const needKey = !!ch && enabled && ch.channel !== "mock" && defOf(ch).auth !== "none" && !keyAfter;
  const needSender = !!ch && enabled && personal && !sender.trim();
  const tplPairBad = ch?.channel === "whatsapp" && (!!tplName.trim() !== !!tplLang.trim()
    || (tplName.trim() !== "" && !/^[a-z0-9_]{1,512}$/.test(tplName.trim()))
    || (tplLang.trim() !== "" && !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(tplLang.trim())));
  const templates = (): Record<string, string> => ({
    ...(tplDefault.trim() ? { default: tplDefault } : {}),
    ...Object.fromEntries(Object.entries(tplKinds).filter(([, v]) => v.trim())),
    ...(ch?.channel === "whatsapp" && tplName.trim() && tplLang.trim()
      ? { approved_template_name: tplName.trim(), approved_template_language: tplLang.trim() } : {}),
  });
  return (
    <section className="space-y-2 rounded-md border border-line p-3 text-sm" data-testid="outbound-channels">
      <h3 className="font-semibold">{t("outbound.channels_title")}</h3>
      <p className="text-xs text-mute">{t("outbound.channels_note")}</p>
      <button className="btn" data-testid="outbound-custom-add" onClick={() => setAdding(true)}>{t("outbound.custom_add")}</button>
      {!q.data && <p className="text-xs text-mute" data-testid="outbound-channels-loading">{q.isError ? t("errors.generic") : t("common.loading")}</p>}
      <ul className="space-y-2">
        {(q.data?.channels ?? []).map((c) => (
          <li key={c.channel} className="rounded border border-line p-2" data-testid={`outbound-channel-${c.channel}`}>
            <div className="font-semibold">
              {labelOf(c)}{" "}
              <span className="text-xs font-normal" data-testid={`outbound-channel-${c.channel}-state`}>
                {c.enabled ? t("outbound.channel_on") : t("outbound.channel_off")} · {c.has_key || c.channel === "mock" ? t("outbound.channel_key_set") : t("outbound.channel_key_missing")}
              </span>
            </div>
            <div className="text-xs text-mute" data-testid={`outbound-channel-${c.channel}-stats`}>
              {t("outbound.channel_stats", { queued: c.queued, held: c.held, sent: c.sent_24h, dead: c.dead_24h })}
            </div>
            {c.last_error && <div className="text-xs text-danger" data-testid={`outbound-channel-${c.channel}-error`}>{t("outbound.channel_last_error", { text: c.last_error })}</div>}
            <button className="btn mt-1" data-testid={`outbound-channel-edit-${c.channel}`} aria-label={`${t("outbound.channel_edit")}: ${labelOf(c)}`} onClick={() => open(c)}>
              {t("outbound.channel_edit")}
            </button>
            {isCustom(c) && (
              <>
                <button className="btn mt-1" data-testid={`outbound-channel-testconn-${c.channel}`} aria-label={`${t("outbound.test_connection")}: ${labelOf(c)}`} onClick={() => setTesting(c)}>
                  {t("outbound.test_connection")}
                </button>
                <button className="btn mt-1" data-testid={`outbound-channel-delete-${c.channel}`} aria-label={`${t("outbound.delete_channel")}: ${labelOf(c)}`} onClick={() => setDeleting(c)}>
                  {t("outbound.delete_channel")}
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      {ch && (
        <FormDialog
          open
          wide
          onClose={close}
          testid="outbound-channel-dialog"
          title={t("outbound.channel_dialog", { name: labelOf(ch) })}
          busy={save.isPending}
          disabled={bad || needKey || needSender || tplPairBad}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) =>
            save.mutate(
              {
                key: ch.channel,
                body: {
                  reason,
                  enabled,
                  provider: isCustom(ch) ? "custom" : "default",
                  sender: sender.trim(),
                  ...(secret ? { secret } : {}),
                  ...(clearKey && !secret ? { clear_key: true } : {}),
                  ...(personal ? { to_recipient: toRecipient } : {}),
                  templates: templates(),
                  max_attempts: attemptsN,
                  backoff_minutes: backoffN,
                  version: ch.version,
                  ...(proofs[ch.channel] ? { activation_proof: proofs[ch.channel] } : {}),
                },
              },
              { onSuccess: () => { toast(t("settings.audited")); close(); } },
            )
          }
        >
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="outbound-channel-enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
              {t("outbound.channel_enabled")}
            </label>
            {needKey && <p className="text-xs text-danger" data-testid="outbound-channel-needs-key">{t("outbound.channel_needs_key")}</p>}
            {needSender && <p className="text-xs text-danger" data-testid="outbound-channel-needs-sender">{t("outbound.channel_needs_sender")}</p>}
            <label className="block text-sm">
              {t("outbound.channel_sender")}
              <input className="input mt-1 w-full" dir="ltr" data-testid="outbound-channel-sender" value={sender} maxLength={120} onChange={(e) => setSender(e.target.value)} />
            </label>
            {ch.channel !== "mock" && (
              <label className="block text-sm">
                {t("outbound.channel_secret")}
                <input className="input mt-1 w-full" dir="ltr" type="password" autoComplete="new-password" data-testid="outbound-channel-secret" value={secret} maxLength={500} onChange={(e) => setSecret(e.target.value)} />
                <span className="text-xs text-mute">{t("outbound.channel_secret_hint")}</span>
              </label>
            )}
            {ch.has_key && (
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" data-testid="outbound-channel-clear-key" checked={clearKey} onChange={(e) => setClearKey(e.target.checked)} />
                {t("outbound.channel_clear_key")}
              </label>
            )}
            {personal && (
              <label className="block text-sm">
                <span className="flex items-center gap-2">
                  <input type="checkbox" data-testid="outbound-channel-to-recipient" checked={toRecipient} onChange={(e) => setToRecipient(e.target.checked)} />
                  {t("outbound.channel_to_recipient")}
                </span>
                <span className="text-xs text-mute">{t("outbound.channel_to_recipient_hint")}</span>
              </label>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-sm">
                {t("outbound.channel_attempts")}
                <input className="input mt-1 w-full" inputMode="numeric" data-testid="outbound-channel-attempts" value={attempts} onChange={(e) => setAttempts(e.target.value)} />
              </label>
              <label className="block text-sm">
                {t("outbound.channel_backoff")}
                <input className="input mt-1 w-full" dir="ltr" data-testid="outbound-channel-backoff" value={backoff} onChange={(e) => setBackoff(e.target.value)} />
              </label>
            </div>
            {ch.channel === "whatsapp" && (
              <fieldset className="space-y-2" data-testid="outbound-whatsapp-approved-template">
                <legend className="text-sm font-semibold">{t("outbound.whatsapp_template_title")}</legend>
                <p className="text-xs text-mute">{t("outbound.whatsapp_template_note")}</p>
                <label className="block text-sm">{t("outbound.whatsapp_template_name")}
                  <input className="input mt-1 w-full" dir="ltr" data-testid="outbound-whatsapp-template-name" value={tplName} maxLength={512} onChange={(e) => setTplName(e.target.value)} />
                </label>
                <label className="block text-sm">{t("outbound.whatsapp_template_language")}
                  <input className="input mt-1 w-full" dir="ltr" data-testid="outbound-whatsapp-template-language" value={tplLang} maxLength={10} placeholder="en" onChange={(e) => setTplLang(e.target.value)} />
                </label>
                {tplPairBad && <p className="text-xs text-danger" data-testid="outbound-whatsapp-template-error">{t("outbound.whatsapp_template_error")}</p>}
              </fieldset>
            )}
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold">{t("outbound.channel_templates")}</legend>
              <p className="text-xs text-mute">{t("outbound.channel_template_hint", { limit: LIMIT[ch.channel] ?? defOf(ch).max_text ?? 1000 })}</p>
              <label className="block text-sm">
                {t("outbound.channel_template_default")}
                <textarea className="input mt-1 w-full" dir="auto" rows={3} maxLength={1000} placeholder={DEFAULT_TEMPLATE} data-testid="outbound-channel-template-default" value={tplDefault} onChange={(e) => setTplDefault(e.target.value)} />
              </label>
              <p className="text-xs" data-testid="outbound-channel-preview">
                <span className="text-mute">{t("outbound.channel_preview")}: </span>
                <span className="whitespace-pre-wrap" dir="auto">{previewTemplate(tplDefault, ch.channel as ChannelKey)}</span>
              </p>
              {Object.entries(tplKinds).map(([k, v]) => (
                <div key={k} className="space-y-1" data-testid={`outbound-channel-template-row-${k}`}>
                  <label className="block text-sm">
                    {t("outbound.channel_template_for", { event: t(`outbound.event_${k}`, { defaultValue: k }) })}
                    <textarea className="input mt-1 w-full" dir="auto" rows={2} maxLength={1000} data-testid={`outbound-channel-template-${k}`} value={v} onChange={(e) => setTplKinds({ ...tplKinds, [k]: e.target.value })} />
                  </label>
                  <button type="button" className="btn" data-testid={`outbound-channel-template-remove-${k}`} onClick={() => setTplKinds(Object.fromEntries(Object.entries(tplKinds).filter(([x]) => x !== k)))}>
                    {t("outbound.channel_template_remove")}
                  </button>
                </div>
              ))}
              <div className="flex items-center gap-2">
                <Select className="input w-56" aria-label={t("outbound.channel_template_add")} data-testid="outbound-channel-template-kind" value={addKind} onChange={(e) => setAddKind(e.target.value)}>
                  <option value="">{t("outbound.channel_template_add")}</option>
                  {EVENTS.filter((e) => !(e in tplKinds)).map((e) => <option key={e} value={e}>{t(`outbound.event_${e}`)}</option>)}
                </Select>
                <button type="button" className="btn" data-testid="outbound-channel-template-add" disabled={!addKind} onClick={() => { setTplKinds({ ...tplKinds, [addKind]: "" }); setAddKind(""); }}>
                  {t("outbound.add")}
                </button>
              </div>
            </fieldset>
          </div>
        </FormDialog>
      )}
          {adding && (
        <FormDialog open wide onClose={() => setAdding(false)} testid="outbound-custom-dialog" title={t("outbound.custom_add")}
          busy={addCustom.isPending} disabled={ncBad} error={addCustom.isError ? errText(addCustom.error, t) : null}
          onSubmit={(reason) => addCustom.mutate({ reason, ...(nc.secret ? { secret: nc.secret } : {}), definition: {
            key: `custom_${nc.slug}`, label_en: nc.label_en.trim(), label_ar: nc.label_ar.trim(), enabled: false, endpoint: nc.endpoint.trim(),
            method: nc.method, auth: nc.auth,  ...(nc.auth_header.trim() ? { auth_header: nc.auth_header.trim() } : {}), ...(nc.timestamp_header.trim() ? { timestamp_header: nc.timestamp_header.trim() } : {}), ...(nc.nonce_header.trim() ? { nonce_header: nc.nonce_header.trim() } : {}), ...(nc.delivery_header.trim() ? { delivery_header: nc.delivery_header.trim() } : {}),
            sender: nc.sender.trim(), payload_template: nc.payload_template, templates: nc.template_default.trim() ? { default: nc.template_default } : {},
            events: nc.events.split(",").map((x) => x.trim()).filter(Boolean),
            max_text: Number(nc.max_text) || 1000, max_attempts: Math.min(8, Math.max(1, Number(nc.max_attempts) || 3)), backoff_minutes: parseBackoff(nc.backoff_minutes).slice(0, 8),
          } }, { onSuccess: () => { toast(t("settings.audited")); setAdding(false); } })}>
          <div className="space-y-2">
            <p className="text-xs text-mute">{t("outbound.custom_note")}</p>
            {([["slug", "custom_slug"], ["label_en", "custom_label_en"], ["label_ar", "custom_label_ar"], ["endpoint", "custom_endpoint"], ["sender", "channel_sender"], ["events", "custom_events"], ["max_text", "custom_max_text"]] as const).map(([f, k]) => (
              <label key={f} className="block text-sm">{t(`outbound.${k}`)}
                <input className="input mt-1 w-full" dir={f === "label_ar" ? "auto" : "ltr"} data-testid={`outbound-custom-${f}`} value={nc[f]} onChange={(e) => setNc({ ...nc, [f]: e.target.value })} />
              </label>))}
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-sm">{t("outbound.custom_method")}
                <Select className="input mt-1 w-full" data-testid="outbound-custom-method" value={nc.method} onChange={(e) => setNc({ ...nc, method: e.target.value as "POST" | "PUT" })}><option>POST</option><option>PUT</option></Select></label>
              <label className="block text-sm">{t("outbound.custom_auth")}
                <Select className="input mt-1 w-full" data-testid="outbound-custom-auth" value={nc.auth} onChange={(e) => setNc({ ...nc, auth: e.target.value as CustomChannelDefinition["auth"] })}>
                  {["none", "bearer", "basic", "api_key_header", "hmac_sha256"].map((a) => <option key={a} value={a}>{a}</option>)}</Select></label>
            </div>
            <label className="block text-sm">{t("outbound.custom_auth_header")}
              <input className="input mt-1 w-full" dir="ltr" data-testid="outbound-custom-auth-header" value={nc.auth_header} onChange={(e) => setNc({ ...nc, auth_header: e.target.value })} /></label>
            <label className="block text-sm">{t("outbound.custom_payload")}
              <textarea className="input mt-1 w-full" dir="ltr" rows={3} data-testid="outbound-custom-payload" value={nc.payload_template} onChange={(e) => setNc({ ...nc, payload_template: e.target.value })} /></label>
            {([["timestamp_header", "custom_timestamp_header"], ["nonce_header", "custom_nonce_header"], ["delivery_header", "custom_delivery_header"], ["max_attempts", "channel_attempts"], ["backoff_minutes", "channel_backoff"]] as const).map(([f, k]) => (
              <label key={f} className="block text-sm">{t(`outbound.${k}`)}
                <input className="input mt-1 w-full" dir="ltr" data-testid={`outbound-custom-${f}`} value={nc[f]} onChange={(e) => setNc({ ...nc, [f]: e.target.value })} />
              </label>))}
            <label className="block text-sm">{t("outbound.channel_template_default")}
              <textarea className="input mt-1 w-full" dir="auto" rows={2} data-testid="outbound-custom-template-default" value={nc.template_default} onChange={(e) => setNc({ ...nc, template_default: e.target.value })} /></label>
            {nc.auth !== "none" && <label className="block text-sm">{t("outbound.channel_secret")}
              <input className="input mt-1 w-full" dir="ltr" type="password" autoComplete="new-password" data-testid="outbound-custom-secret" value={nc.secret} maxLength={500} onChange={(e) => setNc({ ...nc, secret: e.target.value })} /></label>}
          </div>
        </FormDialog>
      )}
      {testing && (
        <FormDialog open onClose={() => setTesting(null)} testid="outbound-channel-testconn-dialog"
          title={`${t("outbound.test_connection")}: ${labelOf(testing)}`}
          busy={testCustom.isPending} error={testCustom.isError ? errText(testCustom.error, t) : null}
          onSubmit={(reason) => testCustom.mutate({ key: testing.channel, reason }, { onSuccess: (r) => {
            if (r.ok && r.activation_proof) { setProofs((p) => ({ ...p, [testing.channel]: r.activation_proof! })); toast(t("outbound.test_connection_ok")); }
            else toast(`${t("outbound.test_connection_failed")}: ${r.detail}`);
            setTesting(null);
          } })}>
          <p className="text-sm">{t("outbound.test_connection_note")}</p>
        </FormDialog>
      )}
      {deleting && (
        <FormDialog open onClose={() => setDeleting(null)} testid="outbound-channel-delete-dialog"
          title={t("outbound.delete_channel")}
          busy={deleteCustom.isPending} error={deleteCustom.isError ? errText(deleteCustom.error, t) : null}
          onSubmit={(reason) => deleteCustom.mutate({ key: deleting.channel, reason }, { onSuccess: () => { toast(t("settings.audited")); setDeleting(null); } })}>
          <p className="text-sm">{t("outbound.confirm_delete_channel", { label: labelOf(deleting) })}</p>
        </FormDialog>
      )}
    </section>
  );
}
