import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useArchiveOutboundDestination,
  useDeleteOutboundDestination,
  useOutbound,
  useOutboundChannels,
  useOutboundDeliveries,
  useRequeueOutboundDelivery,
  useTestOutboundDestination,
  useSaveOutboundDestination,
  useSetOutboundEnabled,
  type OutboundDelivery,
  useTestOutboundConnection,
  type OutboundDestination,
  type OutboundKind,
} from "@/api/outbound";
import { errText, FormDialog } from "@/components/FormDialog";
import { SmsChannelCard } from "./SmsChannelCard";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { OutboundChannelsCard } from "./OutboundChannelsCard";
import { Select } from '@/components/ui/Select';
import { SelfHealingPanel } from "@/components/SelfHealingPanel";

const CHANNEL_KINDS = ["whatsapp", "sms", "telegram", "mock"] as const;
const KINDS: readonly OutboundKind[] = ["webhook", "email", "chat", ...CHANNEL_KINDS];
const isChannelKind = (k: OutboundKind): boolean => (CHANNEL_KINDS as readonly string[]).includes(k) || k.startsWith("custom_");

type Dlg =
  | { t: "enabled"; value: boolean }
  | { t: "dest"; dest: OutboundDestination | null }
  | { t: "archive"; dest: OutboundDestination }
  | { t: "test"; dest: OutboundDestination }
  | { t: "requeue"; row: OutboundDelivery }
  | { t: "testconn"; dest: OutboundDestination }
  | { t: "delete"; dest: OutboundDestination };

/**
 * Settings, Alerts, Outbound (contract 0.15.475, D8): sends chosen in-app notification kinds to an https webhook (HMAC-signed) or an email address. OFF by default and
 * blocked by the disable_export lock. The payload carries the kind, the title, the ids and the link only. A webhook secret is write-only. Every change has a reason and an audit row.
 */

/** A chat destination lists its host only (N-094): the stored target is the masked `https://host/…`; the path never renders. */
const chatHost = (target: string): string => {
  try {
    return new URL(target).hostname || target;
  } catch {
    return target;
  }
};
/** AH-52: a chat destination may listen to any kind; webhook and email keep the kinds that are not chat-only (approval_due, sla_escalation stay chat-only). */
const CHAT_ONLY_EVENTS = ["approval_due", "sla_escalation"];
export const eventAllowed = (kind: "webhook" | "email" | "chat", e: string) => kind === "chat" || !CHAT_ONLY_EVENTS.includes(e);

export function OutboundSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useOutbound();
  const dq = useOutboundDeliveries();
  const setEnabled = useSetOutboundEnabled();
  const save = useSaveOutboundDestination();
  const archive = useArchiveOutboundDestination();
  const chq = useOutboundChannels();
  const test = useTestOutboundDestination();
  const requeue = useRequeueOutboundDelivery();
  const testConn = useTestOutboundConnection();
  const deleteDest = useDeleteOutboundDestination();
  const [proofs, setProofs] = useState<Record<string, { v: 1; exp: number; mac: string }>>({});
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [kind, setKind] = useState<OutboundKind>("webhook");
  const [label, setLabel] = useState("");
  const [target, setTarget] = useState("");
  const [secret, setSecret] = useState("");
  const [events, setEvents] = useState<string[]>([]);
  const [registers, setRegisters] = useState<string[]>([]);
  const [active, setActive] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="outbound-loading" />;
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
    setActive(d?.active ?? false); // OFF by default: test before activating
    setDlg({ t: "dest", dest: d });
  };
  const toggleReg = (e: string) => setRegisters((v) => (v.includes(e) ? v.filter((x) => x !== e) : [...v, e]));
  const hasRecordKind = events.some((e) => e.startsWith("record_"));
  const toggle = (e: string) => setEvents((v) => (v.includes(e) ? v.filter((x) => x !== e) : [...v, e]));
  return (
    <div className="space-y-4" data-testid="outbound-settings">
      <OutboundChannelsCard />
      <SmsChannelCard />
      <fieldset className="space-y-2 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t("outbound.title")}</legend>
        <SaveModelNote model="button" />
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
                {d.label} <span className="mono text-xs text-mute" data-testid="outbound-format">({d.kind === "chat" ? t(`outbound.format_${d.format}`) : t(`outbound.kind_${d.kind}`, { defaultValue: d.kind })})</span>
              </div>
              <div className="mono text-xs break-all" dir="ltr">{d.kind === "chat" ? chatHost(d.target) : d.target}</div>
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
                  <button className="btn" aria-label={`${t("outbound.test")}: ${d.label}`} data-testid={`outbound-test-${d.id}`} disabled={!d.active} onClick={() => setDlg({ t: "test", dest: d })}>
                    {t("outbound.test")}
                  </button>
                  <button className="btn" aria-label={t("outbound.archive")} data-testid={`outbound-archive-${d.id}`} onClick={() => setDlg({ t: "archive", dest: d })}>
                    {t("outbound.archive")}
                  </button>
                  {(d.kind === "webhook" || d.kind === "chat") && (
                    <button className="btn" aria-label={`${t("outbound.test_connection")}: ${d.label}`} data-testid={`outbound-testconn-${d.id}`} onClick={() => setDlg({ t: "testconn", dest: d })}>
                      {t("outbound.test_connection")}
                    </button>
                  )}
                  <button className="btn" aria-label={t("outbound.delete_destination")} data-testid={`outbound-delete-${d.id}`} onClick={() => setDlg({ t: "delete", dest: d })}>
                    {t("outbound.delete_destination")}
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
          <caption className="sr-only">{t('outbound.title')}</caption>
          <thead>
            <tr className="text-start">
              <th className="text-start">{t("outbound.log_when")}</th>
              <th className="text-start">{t("outbound.log_dest")}</th>
              <th className="text-start">{t("outbound.log_event")}</th>
              <th className="text-start">{t("outbound.log_status")}</th>
              <th className="text-start"><span className="sr-only">{t("outbound.requeue")}</span></th>
            </tr>
          </thead>
          <tbody>
            {(dq.data?.items ?? []).map((r) => (
              <tr key={r.id}>
                <td className="mono" dir="ltr">{r.created_at.slice(0, 16).replace("T", " ")}</td>
                <td>{r.destination}</td>
                <td>{t(`outbound.event_${r.event}`, { defaultValue: r.event })}</td>
                <td data-testid={`outbound-log-status-${r.id}`}>
                  {r.held_since && r.status === "queued" ? t("outbound.status_held") : t(`outbound.status_${r.status}`)}
                  {r.channel ? ` · ${t(`outbound.kind_${r.channel}`, { defaultValue: r.channel })}` : ""}
                  {r.last_error ? ` (${r.last_error})` : ""}
                </td>
                <td>
                  {r.status === "dead" && (
                    <button className="btn" data-testid={`outbound-requeue-${r.id}`} aria-label={`${t("outbound.requeue")}: ${r.destination}`} onClick={() => setDlg({ t: "requeue", row: r })}>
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
          title={t("outbound.test_dialog", { label: dlg.dest.label })}
          busy={test.isPending}
          error={test.isError ? errText(test.error, t) : null}
          onSubmit={(reason) => test.mutate({ id: dlg.dest.id, reason }, { onSuccess: () => { toast(t("outbound.test_sent")); close(); } })}
        >
          <p className="text-sm">{t("outbound.test_note")}</p>
        </FormDialog>
      )}

      {dlg?.t === "requeue" && (
        <FormDialog
          open
          onClose={close}
          testid="outbound-requeue-dialog"
          title={t("outbound.requeue_dialog")}
          busy={requeue.isPending}
          error={requeue.isError ? errText(requeue.error, t) : null}
          onSubmit={(reason) => requeue.mutate({ id: dlg.row.id, reason }, { onSuccess: done })}
        >
          <p className="text-sm">{t("outbound.requeue_note")}</p>
        </FormDialog>
      )}
      {dlg?.t === "testconn" && (
        <FormDialog
          open
          onClose={close}
          testid="outbound-testconn-dialog"
          title={`${t("outbound.test_connection")}: ${dlg.dest.label}`}
          busy={testConn.isPending}
          error={testConn.isError ? errText(testConn.error, t) : null}
          onSubmit={(reason) => testConn.mutate({ id: dlg.dest.id, reason }, { onSuccess: (r) => {
            if (r.ok && r.activation_proof) {
              setProofs((p) => ({ ...p, [dlg.dest.id]: r.activation_proof! }));
              toast(t("outbound.test_connection_ok"));
            } else toast(`${t("outbound.test_connection_failed")}: ${r.detail}`);
            close();
          } })}
        >
          <p className="text-sm">{t("outbound.test_connection_note")}</p>
        </FormDialog>
      )}
      {dlg?.t === "delete" && (
        <FormDialog
          open
          onClose={close}
          testid="outbound-delete-dialog"
          title={t("outbound.delete_destination")}
          busy={deleteDest.isPending}
          error={deleteDest.isError ? errText(deleteDest.error, t) : null}
          onSubmit={(reason) => deleteDest.mutate({ id: dlg.dest.id, reason }, { onSuccess: done })}
        >
          <p className="text-sm">{t("outbound.confirm_delete_destination", { label: dlg.dest.label })}</p>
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
              { id: dlg.dest?.id, body: { kind, label: label.trim(), target: target.trim(), secret: secret || undefined, events, registers: hasRecordKind ? registers : [], active, activation_proof: dlg.dest ? proofs[dlg.dest.id] : undefined, reason } },
              { onSuccess: done },
            )
          }
        >
          <div className="space-y-2">
            <label className="block text-sm">
              {t("outbound.kind")}
              <Select className="input mt-1 w-48" data-testid="outbound-kind" value={kind} disabled={!!dlg.dest} onChange={(e) => { const k = e.target.value; setKind(k); setEvents((v) => v.filter((x) => CHAT_EVENTS.includes(x) === (k === "chat"))); }}>
                {KINDS.map((k) => <option key={k} value={k} data-testid={k === "chat" ? "outbound-kind-chat" : undefined}>{t(`outbound.kind_${k}`)}</option>)}
                {(chq.data?.channels ?? []).filter((c) => c.channel.startsWith("custom_")).map((c) => { const def = (c.definition ?? {}) as { label_en?: string; label_ar?: string }; return <option key={c.channel} value={c.channel}>{def.label_en || c.channel}</option>; })}
              </Select>
            </label>
            <label className="block text-sm">
              {t("outbound.label")}
              <input className="input mt-1 w-full" data-testid="outbound-label" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <label className="block text-sm">
              {kind === "webhook" ? t("outbound.url") : kind === "chat" ? t("outbound.chat_url") : kind === "email" ? t("outbound.address") : t("outbound.recipient")}
              <input className="input mt-1 w-full" dir="ltr" data-testid="outbound-target" value={target} maxLength={500} onChange={(e) => setTarget(e.target.value)} />
              {kind === "chat" && <span className="text-xs text-mute">{dlg.dest ? t("outbound.chat_keep") : t("outbound.chat_hint")}</span>}
            </label>
            {isChannelKind(kind) && <p className="text-xs text-mute" data-testid="outbound-recipient-hint">{t("outbound.recipient_hint")}{chq.data && !chq.data.channels.find((c) => c.channel === kind)?.enabled ? ` ${t("outbound.channel_off")}.` : ""}</p>}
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
                {s.event_kinds.filter((e) => eventAllowed(kind, e)).map((e) => (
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
            <SwitchRow label={t("outbound.active")} checked={active} testid="outbound-active" onChange={setActive} />
          </div>
        </FormDialog>
      )}
      <SelfHealingPanel />
    </div>
  );
}
