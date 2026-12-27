import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useArchiveOutboundDestination,
  useDeleteOutboundDestination,
  useOutbound,
  useOutboundDeliveries,
  useSaveOutboundDestination,
  useSetOutboundEnabled,
  useTestOutboundConnection,
  type OutboundDestination,
} from "@/api/outbound";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";

type Dlg =
  | { t: "enabled"; value: boolean }
  | { t: "dest"; dest: OutboundDestination | null }
  | { t: "archive"; dest: OutboundDestination }
  | { t: "testconn"; dest: OutboundDestination }
  | { t: "delete"; dest: OutboundDestination };

/**
 * Settings, Alerts, Outbound (contract 0.15.475, D8): sends chosen in-app notification kinds to an https webhook (HMAC-signed) or an email address. OFF by default and
 * blocked by the disable_export lock. The payload carries the kind, the title, the ids and the link only. A webhook secret is write-only. Every change has a reason and an audit row.
 */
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
  const testConn = useTestOutboundConnection();
  const deleteDest = useDeleteOutboundDestination();
  const [proofs, setProofs] = useState<Record<string, { v: 1; exp: number; mac: string }>>({});
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [kind, setKind] = useState<"webhook" | "email" | "chat">("webhook");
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
      {/* N-063 (first part): messenger channels today go through a webhook destination of the owner's own gateway; no provider key lives in the app. */}
      <section className="rounded-md border border-line p-3 text-sm" data-testid="outbound-channels">
        <h3 className="font-semibold">{t("outbound.channels_title")}</h3>
        <p className="text-xs text-mute">{t("outbound.channels_note")}</p>
        <ul className="mt-2 list-disc ps-5">
          {(["whatsapp", "sms", "telegram"] as const).map((c) => (
            <li key={c} data-testid={`outbound-channel-${c}`}>{t(`outbound.channel_${c}`)}</li>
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
          <thead>
            <tr className="text-start">
              <th className="text-start">{t("outbound.log_when")}</th>
              <th className="text-start">{t("outbound.log_dest")}</th>
              <th className="text-start">{t("outbound.log_event")}</th>
              <th className="text-start">{t("outbound.log_status")}</th>
            </tr>
          </thead>
          <tbody>
            {(dq.data?.items ?? []).map((r) => (
              <tr key={r.id}>
                <td className="mono" dir="ltr">{r.created_at.slice(0, 16).replace("T", " ")}</td>
                <td>{r.destination}</td>
                <td>{t(`outbound.event_${r.event}`, { defaultValue: r.event })}</td>
                <td>
                  {t(`outbound.status_${r.status}`)}
                  {r.last_error ? ` (${r.last_error})` : ""}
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
              <select className="input mt-1 w-48" data-testid="outbound-kind" value={kind} disabled={!!dlg.dest} onChange={(e) => { const k = e.target.value === "email" ? "email" : e.target.value === "chat" ? "chat" : "webhook"; setKind(k); setEvents((v) => v.filter((x) => eventAllowed(k, x))); }}>
                <option value="webhook">{t("outbound.kind_webhook")}</option>
                <option value="email">{t("outbound.kind_email")}</option>
                <option value="chat" data-testid="outbound-kind-chat">{t("outbound.kind_chat")}</option>
              </select>
            </label>
            <label className="block text-sm">
              {t("outbound.label")}
              <input className="input mt-1 w-full" data-testid="outbound-label" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <label className="block text-sm">
              {kind === "webhook" ? t("outbound.url") : kind === "chat" ? t("outbound.chat_url") : t("outbound.address")}
              <input className="input mt-1 w-full" dir="ltr" data-testid="outbound-target" value={target} maxLength={500} onChange={(e) => setTarget(e.target.value)} />
              {kind === "chat" && <span className="text-xs text-mute">{dlg.dest ? t("outbound.chat_keep") : t("outbound.chat_hint")}</span>}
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
