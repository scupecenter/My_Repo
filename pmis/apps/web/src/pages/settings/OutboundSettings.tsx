import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useArchiveOutboundDestination,
  useOutbound,
  useOutboundChannels,
  useOutboundDeliveries,
  useRequeueOutboundDelivery,
  useSaveOutboundChannel,
  useSaveOutboundDestination,
  useSetOutboundEnabled,
  useTestOutboundDestination,
  type ChannelKey,
  type OutboundChannel,
  type OutboundDestination,
  type OutboundKind,
} from "@/api/outbound";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";

type Dlg =
  | { t: "enabled"; value: boolean }
  | { t: "dest"; dest: OutboundDestination | null }
  | { t: "archive"; dest: OutboundDestination }
  | { t: "channel"; channel: OutboundChannel }
  | { t: "test"; dest: OutboundDestination }
  | { t: "requeue"; id: string };

const CHANNEL_LIMIT: Record<ChannelKey, number> = { whatsapp: 1000, sms: 480, telegram: 1000, mock: 1000 };

/**
 * Settings, Alerts, Outbound (contract 0.15.475 D8, channels 0.15.1660 N-063): sends chosen in-app notification kinds to an https webhook (HMAC-signed), an email address,
 * or a messenger channel (WhatsApp, SMS, Telegram, mock). OFF by default and blocked by the disable_export lock; a messenger destination also waits for its channel to be on.
 * The payload carries the kind, the title, the ids and the link only. Keys are write-only and never returned. Quiet time holds a delivery without using an attempt.
 * Every change has a reason and an audit row.
 */
export function OutboundSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useOutbound();
  const dq = useOutboundDeliveries();
  const cq = useOutboundChannels();
  const setEnabled = useSetOutboundEnabled();
  const save = useSaveOutboundDestination();
  const archive = useArchiveOutboundDestination();
  const saveChannel = useSaveOutboundChannel();
  const testDest = useTestOutboundDestination();
  const requeue = useRequeueOutboundDelivery();
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [kind, setKind] = useState<OutboundKind>("webhook");
  const [label, setLabel] = useState("");
  const [target, setTarget] = useState("");
  const [secret, setSecret] = useState("");
  const [events, setEvents] = useState<string[]>([]);
  const [registers, setRegisters] = useState<string[]>([]);
  const [active, setActive] = useState(true);
  const [chEnabled, setChEnabled] = useState(false);
  const [chSender, setChSender] = useState("");
  const [chSecret, setChSecret] = useState("");
  const [chClearKey, setChClearKey] = useState(false);
  const [chTemplate, setChTemplate] = useState("");
  const [chOverrides, setChOverrides] = useState<Record<string, string>>({});
  const [chAttempts, setChAttempts] = useState(3);
  const [chBackoff, setChBackoff] = useState("1, 5, 30");
  if (!q.data || !cq.data) return <QueryFallback queries={[q, cq]} testid="outbound-loading" />;
  const s = q.data;
  const close = () => setDlg(null);
  const done = () => {
    toast(t("settings.audited"));
    close();
  };
  const openDest = (d: OutboundDestination | null) => {
    setKind(d?.kind ?? "webhook");
    setLabel(d?.label ?? "");
    setTarget(d?.target ?? "");
    setSecret("");
    setEvents(d?.events ?? []);
    setRegisters(d?.registers ?? []);
    setActive(d?.active ?? true);
    setDlg({ t: "dest", dest: d });
  };
  const openChannel = (c: OutboundChannel) => {
    setChEnabled(c.enabled);
    setChSender(c.sender);
    setChSecret("");
    setChClearKey(false);
    setChTemplate(c.templates.default ?? "");
    const rest = { ...c.templates };
    delete rest.default;
    setChOverrides(rest);
    setChAttempts(c.max_attempts);
    setChBackoff(c.backoff_minutes.join(", "));
    setDlg({ t: "channel", channel: c });
  };
  const toggleReg = (e: string) => setRegisters((v) => (v.includes(e) ? v.filter((x) => x !== e) : [...v, e]));
  const hasRecordKind = events.some((e) => e.startsWith("record_"));
  const toggle = (e: string) => setEvents((v) => (v.includes(e) ? v.filter((x) => x !== e) : [...v, e]));
  const messenger = kind === "whatsapp" || kind === "sms" || kind === "telegram" || kind === "mock";
  const targetLabel = kind === "webhook" ? t("outbound.url") : kind === "email" ? t("outbound.address") : t("outbound.target_number");
  const parsedBackoff = chBackoff
    .split(/[,\s]+/)
    .map((x) => Number(x))
    .filter((n) => Number.isInteger(n) && n > 0);
  const preview = (dlg?.t === "channel" ? chTemplate : "")
    .replace("{title}", t("outbound.preview_title"))
    .replace("{event}", "task_assigned")
    .replace("{link}", "/tasks/123")
    .replace("{at}", "2026-12-03 09:00");
  return (
    <div className="space-y-4" data-testid="outbound-settings">
      <section className="space-y-2 rounded-md border border-line p-3 text-sm" data-testid="outbound-channels">
        <h3 className="font-semibold">{t("outbound.channels_title")}</h3>
        <p className="text-xs text-mute">{t("outbound.channels_note")}</p>
        <ul className="space-y-2">
          {cq.data.channels.map((c) => (
            <li key={c.channel} className="rounded border border-line p-2" data-testid={`outbound-channel-${c.channel}`}>
              <div className="font-semibold">
                {t(`outbound.channel_${c.channel}`)}{" "}
                <span className={c.enabled ? "text-ok" : "text-mute"} data-testid={`outbound-channel-state-${c.channel}`}>
                  {c.enabled ? t("outbound.channel_on") : t("outbound.channel_off")}
                </span>
              </div>
              <div className="text-xs text-mute">
                {c.sender ? <span dir="ltr">{c.sender}</span> : t("outbound.no_sender")} ·{" "}
                <span data-testid={`outbound-channel-key-${c.channel}`}>{c.has_key ? t("outbound.key_saved") : t("outbound.key_missing")}</span>
              </div>
              <div className="text-xs" data-testid={`outbound-channel-counts-${c.channel}`}>
                {t("outbound.counts", { queued: c.queued, held: c.held, sent: c.sent_24h, dead: c.dead_24h })}
              </div>
              {c.last_error && <div className="text-xs text-danger">{c.last_error}</div>}
              <button className="btn mt-1" aria-label={t("outbound.edit")} data-testid={`outbound-channel-edit-${c.channel}`} onClick={() => openChannel(c)}>
                {t("outbound.edit")}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <fieldset className="space-y-2 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t("outbound.title")}</legend>
        <p className="text-xs text-mute">{t("outbound.note")}</p>
        <p className="text-sm" data-testid="outbound-state">
          {s.enabled ? t("outbound.on") : t("outbound.off")}
        </p>
        {s.locked && (
          <p className="text-xs text-danger" data-testid="outbound-locked">
            {t("outbound.locked")}
          </p>
        )}
        <button
          className="btn btn-accent"
          data-testid="outbound-toggle"
          aria-label={s.enabled ? t("outbound.turn_off") : t("outbound.turn_on")}
          onClick={() => setDlg({ t: "enabled", value: !s.enabled })}
        >
          {s.enabled ? t("outbound.turn_off") : t("outbound.turn_on")}
        </button>
      </fieldset>

      <fieldset className="space-y-2 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t("outbound.destinations")}</legend>
        <p className="text-xs text-mute">{t("outbound.destinations_note")}</p>
        <button className="btn" data-testid="outbound-add" aria-label={t("outbound.add")} onClick={() => openDest(null)}>
          {t("outbound.add")}
        </button>
        {s.destinations.length === 0 && <p className="text-sm text-mute">{t("outbound.none")}</p>}
        <ul className="space-y-2">
          {s.destinations.map((d) => (
            <li key={d.id} className="rounded border border-line p-2 text-sm" data-testid={`outbound-dest-${d.id}`}>
              <div className="font-semibold">
                {d.label} <span className="mono text-xs text-mute">({t(`outbound.kind_${d.kind}`)})</span>
              </div>
              <div className="mono text-xs break-all" dir="ltr">{d.target}</div>
              <div className="text-xs text-mute">
                {d.events.map((e) => t(`outbound.event_${e}`)).join(", ")}
              </div>
              <div className="text-xs">
                {d.archived_at ? t("outbound.archived") : d.active ? t("outbound.active") : t("outbound.paused")} · {t("outbound.queued", { n: d.queued })} · {t("outbound.dead", { n: d.dead })}
              </div>
              {!d.archived_at && (
                <div className="mt-1 flex gap-2">
                  <button className="btn" aria-label={t("outbound.edit")} data-testid={`outbound-edit-${d.id}`} onClick={() => openDest(d)}>
                    {t("outbound.edit")}
                  </button>
                  <button className="btn" aria-label={t("outbound.archive")} data-testid={`outbound-archive-${d.id}`} onClick={() => setDlg({ t: "archive", dest: d })}>
                    {t("outbound.archive")}
                  </button>
                  <button className="btn" aria-label={t("outbound.test")} data-testid={`outbound-test-${d.id}`} onClick={() => setDlg({ t: "test", dest: d })}>
                    {t("outbound.test")}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </fieldset>

      <fieldset className="space-y-2 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t("outbound.log")}</legend>
        <table className="w-full text-xs" data-testid="outbound-log">
          <thead>
            <tr className="text-start">
              <th className="text-start">{t("outbound.log_when")}</th>
              <th className="text-start">{t("outbound.log_dest")}</th>
              <th className="text-start">{t("outbound.log_event")}</th>
              <th className="text-start">{t("outbound.log_channel")}</th>
              <th className="text-start">{t("outbound.log_status")}</th>
              <th className="text-start" aria-label={t("outbound.requeue")} />
            </tr>
          </thead>
          <tbody>
            {(dq.data?.items ?? []).map((r) => (
              <tr key={r.id}>
                <td className="mono" dir="ltr">{r.created_at.slice(0, 16).replace("T", " ")}</td>
                <td>{r.destination}</td>
                <td>{t(`outbound.event_${r.event}`, { defaultValue: r.event })}</td>
                <td>{r.channel ? t(`outbound.channel_${r.channel}`, { defaultValue: r.channel }) : "-"}</td>
                <td data-testid={`outbound-delivery-status-${r.id}`}>
                  {t(`outbound.status_${r.status}`)}
                  {r.held_since ? ` (${t("outbound.held")})` : ""}
                  {r.last_error ? ` (${r.last_error})` : ""}
                </td>
                <td>
                  {r.status === "dead" && (
                    <button className="btn" aria-label={t("outbound.requeue")} data-testid={`outbound-requeue-${r.id}`} onClick={() => setDlg({ t: "requeue", id: r.id })}>
                      {t("outbound.requeue")}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </fieldset>

      {dlg?.t === "enabled" && (
        <FormDialog
          open
          onClose={close}
          testid="outbound-enabled-dialog"
          title={dlg.value ? t("outbound.turn_on") : t("outbound.turn_off")}
          busy={setEnabled.isPending}
          error={setEnabled.isError ? errText(setEnabled.error, t) : null}
          onSubmit={(reason) => setEnabled.mutate({ version: s.version, body: { enabled: dlg.value, reason } }, { onSuccess: done })}
        >
          <p className="text-sm">{dlg.value ? t("outbound.confirm_on") : t("outbound.confirm_off")}</p>
        </FormDialog>
      )}

      {dlg?.t === "archive" && (
        <FormDialog
          open
          onClose={close}
          testid="outbound-archive-dialog"
          title={t("outbound.archive")}
          busy={archive.isPending}
          error={archive.isError ? errText(archive.error, t) : null}
          onSubmit={(reason) => archive.mutate({ id: dlg.dest.id, archived: true, reason }, { onSuccess: done })}
        >
          <p className="text-sm">{t("outbound.confirm_archive", { label: dlg.dest.label })}</p>
        </FormDialog>
      )}

      {dlg?.t === "test" && (
        <FormDialog
          open
          onClose={close}
          testid="outbound-test-dialog"
          title={t("outbound.test")}
          busy={testDest.isPending}
          error={testDest.isError ? errText(testDest.error, t) : null}
          onSubmit={(reason) => testDest.mutate({ id: dlg.dest.id, reason }, { onSuccess: done })}
        >
          <p className="text-sm">{t("outbound.confirm_test", { label: dlg.dest.label })}</p>
        </FormDialog>
      )}

      {dlg?.t === "requeue" && (
        <FormDialog
          open
          onClose={close}
          testid="outbound-requeue-dialog"
          title={t("outbound.requeue")}
          busy={requeue.isPending}
          error={requeue.isError ? errText(requeue.error, t) : null}
          onSubmit={(reason) => requeue.mutate({ id: dlg.id, reason }, { onSuccess: done })}
        >
          <p className="text-sm">{t("outbound.confirm_requeue")}</p>
        </FormDialog>
      )}

      {dlg?.t === "channel" && (
        <FormDialog
          open
          onClose={close}
          testid="outbound-channel-dialog"
          title={t(`outbound.channel_${dlg.channel.channel}`)}
          busy={saveChannel.isPending}
          error={saveChannel.isError ? errText(saveChannel.error, t) : null}
          onSubmit={(reason) =>
            saveChannel.mutate(
              {
                key: dlg.channel.channel,
                body: {
                  reason,
                  enabled: chEnabled,
                  sender: chSender.trim(),
                  secret: chSecret || undefined,
                  clear_key: chClearKey || undefined,
                  templates: { ...(chTemplate.trim() ? { default: chTemplate.trim() } : {}), ...Object.fromEntries(Object.entries(chOverrides).filter(([, v]) => v.trim())) },
                  max_attempts: chAttempts,
                  backoff_minutes: parsedBackoff.length ? parsedBackoff : dlg.channel.backoff_minutes,
                  version: dlg.channel.version,
                },
              },
              { onSuccess: done },
            )
          }
        >
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="outbound-channel-enabled" checked={chEnabled} onChange={(e) => setChEnabled(e.target.checked)} />
              {t("outbound.channel_enabled")}
            </label>
            <label className="block text-sm">
              {t("outbound.sender")}
              <input className="input mt-1 w-full" dir="ltr" data-testid="outbound-channel-sender" value={chSender} maxLength={120} onChange={(e) => setChSender(e.target.value)} />
              <span className="text-xs text-mute">{t("outbound.sender_hint")}</span>
            </label>
            <label className="block text-sm">
              {t("outbound.channel_key")}
              <input className="input mt-1 w-full" dir="ltr" type="password" autoComplete="new-password" data-testid="outbound-channel-secret" value={chSecret} maxLength={200} onChange={(e) => setChSecret(e.target.value)} />
              <span className="text-xs text-mute">{dlg.channel.has_key ? t("outbound.secret_keep") : t("outbound.key_hint")}</span>
            </label>
            {dlg.channel.has_key && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" data-testid="outbound-channel-clearkey" checked={chClearKey} onChange={(e) => setChClearKey(e.target.checked)} />
                {t("outbound.clear_key")}
              </label>
            )}
            <label className="block text-sm">
              {t("outbound.template_default")}
              <textarea className="input mt-1 w-full" rows={2} data-testid="outbound-channel-template" value={chTemplate} maxLength={CHANNEL_LIMIT[dlg.channel.channel]} onChange={(e) => setChTemplate(e.target.value)} />
              <span className="text-xs text-mute">{t("outbound.template_hint", { limit: CHANNEL_LIMIT[dlg.channel.channel] })}</span>
            </label>
            {chTemplate.trim() && (
              <p className="rounded border border-line p-2 text-xs text-mute" data-testid="outbound-channel-preview">
                {preview}
              </p>
            )}
            <details className="text-sm">
              <summary className="cursor-pointer text-xs">{t("outbound.template_overrides")}</summary>
              <div className="mt-1 grid grid-cols-1 gap-1">
                {s.event_kinds.map((e) => (
                  <label key={e} className="flex items-center gap-2 text-xs">
                    <span className="w-40 shrink-0">{t(`outbound.event_${e}`)}</span>
                    <input
                      className="input w-full"
                      data-testid={`outbound-channel-override-${e}`}
                      value={chOverrides[e] ?? ""}
                      maxLength={CHANNEL_LIMIT[dlg.channel.channel]}
                      onChange={(ev) => setChOverrides((v) => ({ ...v, [e]: ev.target.value }))}
                    />
                  </label>
                ))}
              </div>
            </details>
            <label className="block text-sm">
              {t("outbound.max_attempts")}
              <input className="input mt-1 w-24" type="number" min={1} max={8} data-testid="outbound-channel-attempts" value={chAttempts} onChange={(e) => setChAttempts(Math.max(1, Math.min(8, Number(e.target.value) || 1)))} />
            </label>
            <label className="block text-sm">
              {t("outbound.backoff")}
              <input className="input mt-1 w-48" dir="ltr" data-testid="outbound-channel-backoff" value={chBackoff} onChange={(e) => setChBackoff(e.target.value)} />
              <span className="text-xs text-mute">{t("outbound.backoff_hint")}</span>
            </label>
          </div>
        </FormDialog>
      )}

      {dlg?.t === "dest" && (
        <FormDialog
          open
          onClose={close}
          testid="outbound-dest-dialog"
          title={dlg.dest ? t("outbound.edit") : t("outbound.add")}
          busy={save.isPending}
          disabled={!label.trim() || !target.trim() || events.length === 0 || (!dlg.dest && kind === "webhook" && secret.length < 16)}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) =>
            save.mutate(
              { id: dlg.dest?.id, body: { kind, label: label.trim(), target: target.trim(), secret: secret || undefined, events, registers: hasRecordKind ? registers : [], active, reason } },
              { onSuccess: done },
            )
          }
        >
          <div className="space-y-2">
            <label className="block text-sm">
              {t("outbound.kind")}
              <select className="input mt-1 w-48" data-testid="outbound-kind" value={kind} disabled={!!dlg.dest} onChange={(e) => setKind(e.target.value as OutboundKind)}>
                <option value="webhook">{t("outbound.kind_webhook")}</option>
                <option value="email">{t("outbound.kind_email")}</option>
                <option value="whatsapp">{t("outbound.kind_whatsapp")}</option>
                <option value="sms">{t("outbound.kind_sms")}</option>
                <option value="telegram">{t("outbound.kind_telegram")}</option>
                <option value="mock">{t("outbound.kind_mock")}</option>
              </select>
            </label>
            {messenger && <p className="text-xs text-mute">{t("outbound.kind_messenger_hint")}</p>}
            <label className="block text-sm">
              {t("outbound.label")}
              <input className="input mt-1 w-full" data-testid="outbound-label" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <label className="block text-sm">
              {targetLabel}
              <input className="input mt-1 w-full" dir="ltr" data-testid="outbound-target" value={target} maxLength={500} onChange={(e) => setTarget(e.target.value)} />
            </label>
            {kind === "webhook" && (
              <label className="block text-sm">
                {t("outbound.secret")}
                <input className="input mt-1 w-full" dir="ltr" type="password" autoComplete="new-password" data-testid="outbound-secret" value={secret} maxLength={200} onChange={(e) => setSecret(e.target.value)} />
                <span className="text-xs text-mute">{dlg.dest ? t("outbound.secret_keep") : t("outbound.secret_hint")}</span>
              </label>
            )}
            <div className="text-sm">
              {t("outbound.events")}
              <div className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-2">
                {s.event_kinds.map((e) => (
                  <label key={e} className="flex items-center gap-2 text-xs">
                    <input type="checkbox" data-testid={`outbound-event-${e}`} checked={events.includes(e)} onChange={() => toggle(e)} />
                    {t(`outbound.event_${e}`)}
                  </label>
                ))}
              </div>
            </div>
            {hasRecordKind && (
              <div className="text-sm" title={t("outbound.registers_hint")}>
                {t("outbound.registers")}
                <p className="text-xs text-mute">{t("outbound.registers_hint")}</p>
                <div className="mt-1 grid grid-cols-2 gap-1 sm:grid-cols-3">
                  {s.register_keys.map((k) => (
                    <label key={k} className="flex items-center gap-2 text-xs">
                      <input type="checkbox" data-testid={`outbound-register-${k}`} checked={registers.includes(k)} onChange={() => toggleReg(k)} />
                      <span dir="ltr">{k}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="outbound-active" checked={active} onChange={(e) => setActive(e.target.checked)} />
              {t("outbound.active")}
            </label>
          </div>
        </FormDialog>
      )}
    </div>
  );
}
