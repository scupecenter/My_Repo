import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useArchiveInboundSource, useInbound, useInboundEvents, useSaveInboundSource, useSetInboundEnabled, type InboundSource } from "@/api/inbound";
import type { UserPickerItem } from "@/api/admin";
import { errText, FormDialog } from "@/components/FormDialog";
import { PeoplePicker } from "@/components/PeoplePicker";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";

type Dlg = { t: "enabled"; value: boolean } | { t: "source"; src: InboundSource | null } | { t: "archive"; src: InboundSource };

/**
 * Settings, Alerts, Inbound (FT-06): another system posts a signed call to a source URL and the recipients of the source get one in-app notice. OFF by default and blocked by the
 * disable_export lock. A call can create that notice and nothing else. The secret of a source is shown once. Every change has a reason and an audit row.
 */
export function InboundSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useInbound();
  const eq = useInboundEvents();
  const setEnabled = useSetInboundEnabled();
  const save = useSaveInboundSource();
  const archive = useArchiveInboundSource();
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [label, setLabel] = useState("");
  const [people, setPeople] = useState<UserPickerItem[]>([]);
  const [link, setLink] = useState("");
  const [active, setActive] = useState(true);
  const [rotate, setRotate] = useState(false);
  const [shown, setShown] = useState<{ url: string; secret: string } | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="inbound-loading" />;
  const s = q.data;
  const close = () => setDlg(null);
  const done = () => {
    toast(t("settings.audited"));
    close();
  };
  const openSrc = (d: InboundSource | null) => {
    setLabel(d?.label ?? "");
    setPeople((d?.recipients ?? []).map((id, i) => ({ id, display_name: d?.recipient_names[i] ?? id, employee_id: id.slice(0, 8) }) as UserPickerItem));
    setLink(d?.link_path ?? "");
    setActive(d?.active ?? true);
    setRotate(false);
    setDlg({ t: "source", src: d });
  };
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return (
    <div className="space-y-4" data-testid="inbound-settings">
      <fieldset className="space-y-2 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t("inbound.title")}</legend>
        <p className="text-xs text-mute">{t("inbound.note")}</p>
        <p className="text-sm" data-testid="inbound-state">{s.enabled ? t("inbound.on") : t("inbound.off")}</p>
        {s.locked && <p className="text-xs text-danger" data-testid="inbound-locked">{t("inbound.locked")}</p>}
        <button className="btn btn-accent" data-testid="inbound-toggle" onClick={() => setDlg({ t: "enabled", value: !s.enabled })}>
          {s.enabled ? t("inbound.turn_off") : t("inbound.turn_on")}
        </button>
      </fieldset>

      <fieldset className="space-y-2 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t("inbound.sources")}</legend>
        <p className="text-xs text-mute">{t("inbound.sources_note")}</p>
        <button className="btn" data-testid="inbound-add" onClick={() => openSrc(null)}>{t("inbound.add")}</button>
        {s.sources.length === 0 && <p className="text-sm text-mute">{t("inbound.none")}</p>}
        <ul className="space-y-2">
          {s.sources.map((d) => (
            <li key={d.id} className="rounded border border-line p-2 text-sm" data-testid={`inbound-src-${d.id}`}>
              <div className="font-semibold">{d.label}</div>
              <div className="mono break-all text-xs" dir="ltr">{origin}/api/v1/integrations/inbound/{d.id}</div>
              <div className="text-xs text-mute">{t("inbound.recipients")}: {d.recipient_names.join(", ")}</div>
              <div className="text-xs">
                {d.archived_at ? t("inbound.archived") : d.active ? t("inbound.active") : t("inbound.paused")} · {t("inbound.accepted", { n: d.accepted })} · {t("inbound.rejected", { n: d.rejected })}
              </div>
              {!d.archived_at && (
                <div className="mt-1 flex gap-2">
                  <button className="btn" data-testid={`inbound-edit-${d.id}`} onClick={() => openSrc(d)}>{t("inbound.edit")}</button>
                  <button className="btn" data-testid={`inbound-archive-${d.id}`} onClick={() => setDlg({ t: "archive", src: d })}>{t("inbound.archive")}</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </fieldset>

      <fieldset className="space-y-2 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t("inbound.log")}</legend>
        <table className="w-full text-xs" data-testid="inbound-log">
          <thead>
            <tr>
              <th className="text-start">{t("inbound.log_when")}</th>
              <th className="text-start">{t("inbound.log_source")}</th>
              <th className="text-start">{t("inbound.log_status")}</th>
            </tr>
          </thead>
          <tbody>
            {(eq.data?.items ?? []).map((r) => (
              <tr key={r.id}>
                <td className="mono" dir="ltr">{r.created_at.slice(0, 16).replace("T", " ")}</td>
                <td>{r.source}</td>
                <td>{t(`inbound.status_${r.status}`)}{r.reason ? ` (${r.reason})` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </fieldset>

      {shown && (
        <div role="alertdialog" aria-label={t("inbound.secret_title")} className="rounded-md border border-line bg-card p-3 text-sm" data-testid="inbound-secret-box">
          <h3 className="font-semibold">{t("inbound.secret_title")}</h3>
          <p className="text-xs text-mute">{t("inbound.secret_note")}</p>
          <div className="mono break-all text-xs" dir="ltr" data-testid="inbound-secret-url">{origin}/api{`/v1`}{shown.url}</div>
          <div className="mono break-all text-xs" dir="ltr" data-testid="inbound-secret-value">{shown.secret}</div>
          <button className="btn mt-2" data-testid="inbound-secret-close" onClick={() => setShown(null)}>{t("inbound.secret_done")}</button>
        </div>
      )}

      {dlg?.t === "enabled" && (
        <FormDialog open onClose={close} testid="inbound-enabled-dialog" title={dlg.value ? t("inbound.turn_on") : t("inbound.turn_off")} busy={setEnabled.isPending}
          error={setEnabled.isError ? errText(setEnabled.error, t) : null}
          onSubmit={(reason) => setEnabled.mutate({ version: s.version, body: { enabled: dlg.value, reason } }, { onSuccess: done })}>
          <p className="text-sm">{dlg.value ? t("inbound.confirm_on") : t("inbound.confirm_off")}</p>
        </FormDialog>
      )}

      {dlg?.t === "archive" && (
        <FormDialog open onClose={close} testid="inbound-archive-dialog" title={t("inbound.archive")} busy={archive.isPending} error={archive.isError ? errText(archive.error, t) : null}
          onSubmit={(reason) => archive.mutate({ id: dlg.src.id, reason }, { onSuccess: done })}>
          <p className="text-sm">{t("inbound.confirm_archive", { label: dlg.src.label })}</p>
        </FormDialog>
      )}

      {dlg?.t === "source" && (
        <FormDialog open onClose={close} testid="inbound-src-dialog" title={dlg.src ? t("inbound.edit") : t("inbound.add")} busy={save.isPending}
          disabled={!label.trim() || people.length === 0 || (link.trim() !== "" && !/^\/[A-Za-z0-9/_.-]*$/.test(link.trim()))}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) =>
            save.mutate(
              { id: dlg.src?.id, body: { label: label.trim(), recipients: people.map((p) => p.id), link_path: link.trim() || null, active, rotate_secret: rotate, reason } },
              { onSuccess: (r) => { if (r.secret) setShown({ url: r.url_path, secret: r.secret }); done(); } },
            )
          }>
          <div className="space-y-2">
            <label className="block text-sm">
              {t("inbound.label")}
              <input className="input mt-1 w-full" data-testid="inbound-label" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <div className="text-sm">
              {t("inbound.recipients")}
              <p className="text-xs text-mute">{t("inbound.recipients_hint")}</p>
              <PeoplePicker id="inbound-people" value={people} onChange={(v) => setPeople(v.slice(0, 20))} />
            </div>
            <label className="block text-sm">
              {t("inbound.link")}
              <input className="input mt-1 w-full" dir="ltr" data-testid="inbound-link" value={link} maxLength={200} placeholder="/dashboard" onChange={(e) => setLink(e.target.value)} />
              <span className="text-xs text-mute">{t("inbound.link_hint")}</span>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="inbound-active" checked={active} onChange={(e) => setActive(e.target.checked)} />
              {t("inbound.active")}
            </label>
            {dlg.src && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" data-testid="inbound-rotate" checked={rotate} onChange={(e) => setRotate(e.target.checked)} />
                {t("inbound.rotate")}
              </label>
            )}
          </div>
        </FormDialog>
      )}
    </div>
  );
}
