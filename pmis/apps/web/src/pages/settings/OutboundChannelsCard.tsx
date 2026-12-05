import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOutboundChannels, useSaveOutboundChannel, type OutboundChannel } from "@/api/outbound";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";

/**
 * Settings, Alerts, Outbound, Channels (contract 0.15.1007 and 0.15.1008, N-063): WhatsApp, SMS and Telegram through the provider, and a test channel. Every channel is off
 * until it is turned on with its key. The key is write-only (the page only learns whether one is saved). Every change has a reason and an audit row.
 */
export function OutboundChannelsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useOutboundChannels();
  const save = useSaveOutboundChannel();
  const [edit, setEdit] = useState<OutboundChannel | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [sender, setSender] = useState("");
  const [secret, setSecret] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [toRecipient, setToRecipient] = useState(false);
  const [tpl, setTpl] = useState("");
  const [attempts, setAttempts] = useState("3");
  const [backoff, setBackoff] = useState("1,5,30");

  const open = (c: OutboundChannel) => {
    setEdit(c);
    setEnabled(c.enabled);
    setSender(c.sender);
    setSecret("");
    setClearKey(false);
    setToRecipient(c.to_recipient);
    setTpl(c.templates.default ?? "");
    setAttempts(String(c.max_attempts));
    setBackoff(c.backoff_minutes.join(","));
  };
  const backoffList = backoff.split(",").map((x) => Number(x.trim()));
  const backoffOk = backoffList.length >= 1 && backoffList.length <= 8 && backoffList.every((n) => Number.isInteger(n) && n >= 1 && n <= 1440);
  const attemptsN = Number(attempts);
  const attemptsOk = Number.isInteger(attemptsN) && attemptsN >= 1 && attemptsN <= 8;
  const hasNumber = edit?.channel === "whatsapp" || edit?.channel === "sms";

  return (
    <section className="space-y-2 rounded-md border border-line p-3 text-sm" data-testid="outbound-channels">
      <h3 className="font-semibold">{t("outbound.channels_title")}</h3>
      <p className="text-xs text-mute">{t("outbound.channels_note")}</p>
      <ul className="space-y-2">
        {(q.data?.channels ?? []).map((c) => (
          <li key={c.channel} className="rounded border border-line p-2" data-testid={`outbound-channel-${c.channel}`}>
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="font-semibold">{t(`outbound.channel_${c.channel}`)}</span>{" "}
                <span className="text-xs" data-testid={`outbound-channel-state-${c.channel}`}>
                  {c.enabled ? t("outbound.channel_state_on") : t("outbound.channel_state_off")} · {c.has_key ? t("outbound.channel_key_set") : t("outbound.channel_key_none")}
                </span>
              </div>
              <button className="btn" data-testid={`outbound-channel-edit-${c.channel}`} aria-label={`${t("outbound.channel_edit")} ${t(`outbound.channel_${c.channel}`)}`} onClick={() => open(c)}>
                {t("outbound.channel_edit")}
              </button>
            </div>
            <div className="text-xs text-mute">{t("outbound.channel_stats", { queued: c.queued, held: c.held, sent: c.sent_24h, dead: c.dead_24h })}</div>
            {c.last_error && <div className="text-xs text-danger">{c.last_error}</div>}
          </li>
        ))}
      </ul>
      {edit && (
        <FormDialog
          open
          onClose={() => setEdit(null)}
          testid="outbound-channel-dialog"
          title={`${t("outbound.channel_edit")}: ${t(`outbound.channel_${edit.channel}`)}`}
          busy={save.isPending}
          disabled={!attemptsOk || !backoffOk}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => {
            const templates = { ...edit.templates };
            if (tpl.trim()) templates.default = tpl.trim();
            else delete templates.default;
            save.mutate(
              {
                key: edit.channel,
                body: {
                  reason,
                  enabled,
                  sender: sender.trim(),
                  secret: secret || undefined,
                  clear_key: clearKey,
                  to_recipient: hasNumber ? toRecipient : undefined,
                  templates,
                  max_attempts: attemptsN,
                  backoff_minutes: backoffList,
                  version: edit.version,
                },
              },
              {
                onSuccess: () => {
                  toast(t("settings.audited"));
                  setEdit(null);
                },
              },
            );
          }}
        >
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="outbound-channel-enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
              {t("outbound.channel_enabled")}
            </label>
            {edit.channel !== "telegram" && edit.channel !== "mock" && (
              <label className="block text-sm">
                {t("outbound.channel_sender")}
                <input className="input mt-1 w-full" dir="ltr" data-testid="outbound-channel-sender" value={sender} maxLength={100} onChange={(e) => setSender(e.target.value)} />
              </label>
            )}
            {edit.channel !== "mock" && (
              <label className="block text-sm">
                {t("outbound.channel_key")}
                <input className="input mt-1 w-full" dir="ltr" type="password" autoComplete="new-password" data-testid="outbound-channel-key" value={secret} maxLength={500} onChange={(e) => setSecret(e.target.value)} />
                <span className="text-xs text-mute">{t("outbound.channel_key_hint")}</span>
              </label>
            )}
            {edit.has_key && edit.channel !== "mock" && (
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" data-testid="outbound-channel-clear" checked={clearKey} onChange={(e) => setClearKey(e.target.checked)} />
                {t("outbound.channel_key_clear")}
              </label>
            )}
            {hasNumber && (
              <label className="block text-sm">
                <span className="flex items-center gap-2">
                  <input type="checkbox" data-testid="outbound-channel-to-recipient" checked={toRecipient} onChange={(e) => setToRecipient(e.target.checked)} />
                  {t("outbound.channel_to_recipient")}
                </span>
                <span className="text-xs text-mute">{t("outbound.channel_to_recipient_hint")}</span>
              </label>
            )}
            <label className="block text-sm">
              {t("outbound.channel_template")}
              <textarea className="input mt-1 w-full" rows={2} data-testid="outbound-channel-template" value={tpl} maxLength={500} onChange={(e) => setTpl(e.target.value)} />
              <span className="text-xs text-mute">{t("outbound.channel_template_hint")}</span>
            </label>
            <div className="flex gap-3">
              <label className="block text-sm">
                {t("outbound.channel_attempts")}
                <input className="input mt-1 w-20" dir="ltr" inputMode="numeric" data-testid="outbound-channel-attempts" value={attempts} onChange={(e) => setAttempts(e.target.value)} />
              </label>
              <label className="block text-sm">
                {t("outbound.channel_backoff")}
                <input className="input mt-1 w-40" dir="ltr" data-testid="outbound-channel-backoff" value={backoff} onChange={(e) => setBackoff(e.target.value)} />
              </label>
            </div>
          </div>
        </FormDialog>
      )}
    </section>
  );
}
