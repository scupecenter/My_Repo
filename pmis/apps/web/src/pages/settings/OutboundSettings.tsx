import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useArchiveOutboundDestination,
  useDeleteOutboundDestination,
  useTestOutboundConnection,
  useOutbound,
  useOutboundCatalogue,
  useOutboundChannels,
  useOutboundDeliveries,
  useOutboundInboundApply,
  useRequeueOutboundDelivery,
  useTestOutboundDestination,
  useSaveOutboundDestination,
  useSetOutboundEnabled,
  type OutboundCatalogue,
  type OutboundCataloguePackage,
  type OutboundDelivery,
  type OutboundInboundInput,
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
import { ConnectorStatusMobilePanel } from "@/components/mobile/ConnectorStatusMobilePanel";

const CHANNEL_KINDS = ["whatsapp", "sms", "telegram", "mock"] as const;
const KINDS: readonly OutboundKind[] = ["webhook", "email", "chat", ...CHANNEL_KINDS];
const isChannelKind = (k: OutboundKind): boolean => (CHANNEL_KINDS as readonly string[]).includes(k) || k.startsWith("custom_");

type Dlg =
  | { t: "enabled"; value: boolean }
  | { t: "dest"; dest: OutboundDestination | null }
  | { t: "archive"; dest: OutboundDestination }
  | { t: "test"; dest: OutboundDestination }
  | { t: "testconn"; dest: OutboundDestination }
  | { t: "delete"; dest: OutboundDestination }
  | { t: "requeue"; row: OutboundDelivery }
  | { t: "inbound" };

/**
 * Settings, Alerts, Outbound (contract 0.15.475, D8): sends chosen in-app notification kinds to an https webhook (HMAC-signed) or an email address. OFF by default and
 * blocked by the disable_export lock. The payload carries the kind, the title, the ids and the link only. A webhook secret is write-only. Every change has a reason and an audit row.
 */
const CHAT_EVENTS = ["approval_due", "sla_escalation", "steering_decision"];

/** A chat destination lists its host only (N-094): the stored target is the masked `https://host/…`; the path never renders. */
const chatHost = (target: string): string => {
  try {
    return new URL(target).hostname || target;
  } catch {
    return target;
  }
};

export function OutboundSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useOutbound();
  const [logCursor, setLogCursor] = useState<string | undefined>(undefined);
  const dq = useOutboundDeliveries(logCursor);
  const setEnabled = useSetOutboundEnabled();
  const save = useSaveOutboundDestination();
  const archive = useArchiveOutboundDestination();
  const chq = useOutboundChannels();
  const test = useTestOutboundDestination();
  const requeue = useRequeueOutboundDelivery();
  const testConn = useTestOutboundConnection();
  const deleteDest = useDeleteOutboundDestination();
  const catalogue = useOutboundCatalogue();
  const inboundApply = useOutboundInboundApply();
  const [inDest, setInDest] = useState("");
  const [inExternal, setInExternal] = useState("");
  const [inRow, setInRow] = useState('{"id": ""}');
  const [inFieldMap, setInFieldMap] = useState("");
  const [inFkLinks, setInFkLinks] = useState("{}");
  const [inLocal, setInLocal] = useState("");
  const [inPolicy, setInPolicy] = useState<NonNullable<OutboundInboundInput["conflict_policy"]>>("manual");
  const [inProviderAt, setInProviderAt] = useState("");
  const [inLocalAt, setInLocalAt] = useState("");
  const [proofs, setProofs] = useState<Record<string, { v: 1; exp: number; mac: string }>>({});
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [kind, setKind] = useState<OutboundKind>("webhook");
  const [label, setLabel] = useState("");
  const [target, setTarget] = useState("");
  const [secret, setSecret] = useState("");
  const [events, setEvents] = useState<string[]>([]);
  const [registers, setRegisters] = useState<string[]>([]);
  const [active, setActive] = useState(false); // OFF by default: test before activating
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
    setActive(d?.active ?? false);
    setDlg({ t: "dest", dest: d });
  };
  const catalogueData: OutboundCatalogue | undefined = catalogue.data;
  const packageFor = (kind: string): OutboundCataloguePackage | undefined =>
    catalogueData?.packages.find((pk) => pk.key === (kind.startsWith("custom_") ? "custom" : "webhooks"));
  const openInbound = () => {
    const first = s.destinations.find((d) => !d.archived_at);
    setInDest(first?.id ?? "");
    setInExternal(""); setInRow('{"id": ""}'); setInFkLinks("{}"); setInLocal("");
    setInPolicy(packageFor(first?.kind ?? "webhook")?.conflictPolicy ?? "manual");
    setInProviderAt(""); setInLocalAt("");
    setInFieldMap(JSON.stringify(packageFor(first?.kind ?? "webhook")?.fieldMap ?? [], null, 2));
    setDlg({ t: "inbound" });
  };
  const submitInbound = (reason: string) => {
    try {
      const row = JSON.parse(inRow) as Record<string, unknown>;
      const fieldMap = JSON.parse(inFieldMap) as OutboundInboundInput["field_map"];
      const fkLinks = JSON.parse(inFkLinks) as Record<string, Record<string, string>>;
      const local = inLocal.trim() ? JSON.parse(inLocal) as Record<string, unknown> : undefined;
      if (!inDest || !inExternal.trim() || !row || typeof row !== "object" || Array.isArray(row)
        || !Array.isArray(fieldMap) || fieldMap.length === 0 || !fkLinks || typeof fkLinks !== "object" || Array.isArray(fkLinks)) {
        toast(t("outbound.inbound_invalid")); return;
      }
      inboundApply.mutate({
        reason, destination_id: inDest, external_id: inExternal.trim(), row,
        field_map: fieldMap, conflict_policy: inPolicy, fk_links: fkLinks,
        ...(local ? { local } : {}),
        ...(inProviderAt.trim() ? { provider_updated_at: inProviderAt.trim() } : {}),
        ...(inLocalAt.trim() ? { local_updated_at: inLocalAt.trim() } : {}),
      }, { onSuccess: done });
    } catch { toast(t("outbound.inbound_invalid")); }
  };
  const toggleReg = (e: string) => setRegisters((v) => (v.includes(e) ? v.filter((x) => x !== e) : [...v, e]));
  const hasRecordKind = events.some((e) => e.startsWith("record_"));
  const toggle = (e: string) => setEvents((v) => (v.includes(e) ? v.filter((x) => x !== e) : [...v, e]));
  return (
    <div className="space-y-4" data-testid="outbound-settings">
      <OutboundChannelsCard />
      <ConnectorStatusMobilePanel />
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

      <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="outbound-catalogue">
        <legend className="px-1 text-sm font-semibold">{t("outbound.catalogue")}</legend>
        <p className="text-xs text-mute">{t("outbound.catalogue_note")}</p>
        <ul className="space-y-2">
          {(catalogueData?.packages ?? []).map((pk) => {
            const status = (i18n.language.startsWith("ar") ? catalogueData?.mobile_status_ar : catalogueData?.mobile_status)
              ?.find((m) => m.key === pk.key);
            return (
              <li key={pk.key} className="rounded border border-line p-2 text-sm" data-testid={`outbound-package-${pk.key}`}>
                <div className="font-semibold">
                  {i18n.language.startsWith("ar") ? pk.labelAr : pk.labelEn}
                  <span className="mono text-xs text-mute"> ({pk.catalogId} · {t("outbound.catalogue_pagination")}: {pk.pagination})</span>
                </div>
                <div className="text-xs">{status?.enabled ? t("outbound.active") : t("outbound.off")}</div>
                <div className="text-xs text-mute">{t("outbound.catalogue_secret_fields")}: <span dir="ltr">{pk.secretFields.join(", ")}</span></div>
                <div className="text-xs text-mute">{t("outbound.catalogue_features")}: <span dir="ltr">{pk.nativeFeatures.join(", ")}</span></div>
                <div className="text-xs text-mute">
                  {t("outbound.catalogue_field_map")}:{" "}
                  <span dir="ltr">{pk.fieldMap.map((f) => `${f.source} -> ${f.target}${f.fk_entity ? ` (${f.fk_entity})` : ""}`).join(", ")}</span>
                  {" · "}{t("outbound.catalogue_conflict")}: <span dir="ltr">{pk.conflictPolicy}</span>
                </div>
              </li>
            );
          })}
        </ul>
        <button className="btn" data-testid="outbound-inbound-open" aria-label={t("outbound.inbound_apply")} onClick={openInbound}>
          {t("outbound.inbound_apply")}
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
                  {(d.kind === "webhook" || d.kind === "chat" || d.kind.startsWith("custom_")) && (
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
        {dq.data?.next_cursor && (
          <button className="btn" data-testid="outbound-log-more" onClick={() => setLogCursor(dq.data!.next_cursor!)}>
            {t("outbound.load_more")}
          </button>
        )}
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
        <FormDialog open onClose={close} testid="outbound-testconn-dialog"
          title={`${t("outbound.test_connection")}: ${dlg.dest.label}`}
          busy={testConn.isPending} error={testConn.isError ? errText(testConn.error, t) : null}
          onSubmit={(reason) => testConn.mutate({ id: dlg.dest.id, reason }, { onSuccess: (r) => {
            if (r.ok && r.activation_proof) { setProofs((p) => ({ ...p, [dlg.dest.id]: r.activation_proof! })); toast(t("outbound.test_connection_ok")); }
            else toast(`${t("outbound.test_connection_failed")}: ${r.detail}`);
            close();
          } })}>
          <p className="text-sm">{t("outbound.test_connection_note")}</p>
        </FormDialog>
      )}
      {dlg?.t === "delete" && (
        <FormDialog open onClose={close} testid="outbound-delete-dialog" title={t("outbound.delete_destination")}
          busy={deleteDest.isPending} error={deleteDest.isError ? errText(deleteDest.error, t) : null}
          onSubmit={(reason) => deleteDest.mutate({ id: dlg.dest.id, reason }, { onSuccess: done })}>
          <p className="text-sm">{t("outbound.confirm_delete_destination", { label: dlg.dest.label })}</p>
        </FormDialog>
      )}
      {dlg?.t === "inbound" && (
        <FormDialog open onClose={close} testid="outbound-inbound-dialog"
          title={t("outbound.inbound_apply")}
          busy={inboundApply.isPending} error={inboundApply.isError ? errText(inboundApply.error, t) : null}
          onSubmit={submitInbound}>
          <div className="space-y-2">
            <p className="text-xs text-mute">{t("outbound.inbound_note")}</p>
            <label className="block text-sm">
              {t("outbound.inbound_destination")}
              <Select className="input mt-1 w-full" data-testid="outbound-inbound-destination" value={inDest}
                onChange={(e) => { setInDest(e.target.value); const d = s.destinations.find((x) => x.id === e.target.value); const pk = packageFor(d?.kind ?? "webhook"); if (pk) { setInFieldMap(JSON.stringify(pk.fieldMap, null, 2)); setInPolicy(pk.conflictPolicy); } }}>
                {s.destinations.filter((d) => !d.archived_at).map((d) => <option key={d.id} value={d.id}>{d.label} ({d.kind})</option>)}
              </Select>
            </label>
            <label className="block text-sm">
              {t("outbound.inbound_external_id")}
              <input className="input mt-1 w-full" dir="ltr" data-testid="outbound-inbound-external" value={inExternal} maxLength={200} onChange={(e) => setInExternal(e.target.value)} />
            </label>
            <label className="block text-sm">
              {t("outbound.inbound_row")}
              <textarea className="input mt-1 w-full" dir="ltr" rows={4} data-testid="outbound-inbound-row" value={inRow} onChange={(e) => setInRow(e.target.value)} />
            </label>
            <label className="block text-sm">
              {t("outbound.inbound_field_map")}
              <textarea className="input mt-1 w-full" dir="ltr" rows={5} data-testid="outbound-inbound-field-map" value={inFieldMap} onChange={(e) => setInFieldMap(e.target.value)} />
            </label>
            <label className="block text-sm">
              {t("outbound.catalogue_conflict")}
              <Select className="input mt-1 w-48" data-testid="outbound-inbound-policy" value={inPolicy} onChange={(e) => setInPolicy(e.target.value as NonNullable<OutboundInboundInput["conflict_policy"]>)}>
                {["manual", "external_wins", "local_wins", "newest_wins"].map((v) => <option key={v} value={v}>{v}</option>)}
              </Select>
            </label>
            <label className="block text-sm">
              {t("outbound.inbound_fk_links")}
              <textarea className="input mt-1 w-full" dir="ltr" rows={3} data-testid="outbound-inbound-fk-links" value={inFkLinks} onChange={(e) => setInFkLinks(e.target.value)} />
            </label>
            <label className="block text-sm">
              {t("outbound.inbound_local")}
              <textarea className="input mt-1 w-full" dir="ltr" rows={3} data-testid="outbound-inbound-local" value={inLocal} onChange={(e) => setInLocal(e.target.value)} />
            </label>
            <label className="block text-sm">
              {t("outbound.inbound_provider_updated")}
              <input className="input mt-1 w-full" dir="ltr" data-testid="outbound-inbound-provider-at" value={inProviderAt} onChange={(e) => setInProviderAt(e.target.value)} />
            </label>
            <label className="block text-sm">
              {t("outbound.inbound_local_updated")}
              <input className="input mt-1 w-full" dir="ltr" data-testid="outbound-inbound-local-at" value={inLocalAt} onChange={(e) => setInLocalAt(e.target.value)} />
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
                {s.event_kinds.filter((e) => CHAT_EVENTS.includes(e) === (kind === "chat")).map((e) => (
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
