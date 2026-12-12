import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  WHATSAPP_TEMPLATE_EVENTS,
  previewWhatsappTemplate,
  useRequeueWhatsappDelivery,
  useSaveWhatsappChannel,
  useTestWhatsappChannel,
  useWhatsappChannel,
  useWhatsappDeliveries,
  whatsappTemplateProblem,
  type WhatsappChannelRow,
  type WhatsappDelivery,
} from "@/api/whatsapp-channel";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";

/** The built-in text when a channel has no template (the same as the server: the title, then the link). */
export const DEFAULT_TEMPLATE = "{title}\n{link}";

type Dlg = { t: "edit" } | { t: "test" } | { t: "requeue"; row: WhatsappDelivery };

const parseBackoff = (v: string): number[] => v.split(",").map((x) => Number(x.trim())).filter((x) => Number.isFinite(x) && x > 0);

/**
 * Settings, Alerts, Outbound: the complete WhatsApp channel settings (N-063). The
 * channel is off by default and has no key; when the admin enters values and flips the
 * toggle, everything works at once, with no additional building. The provider key is
 * write-only (`has_key` only). A destination of this kind sends only when the master
 * switch is on, the channel is on and it has its key. The test goes through the real
 * queue and the adapter, and is refused while the channel is off. UI text stays generic
 * (AH-32): the channel is shown as the number-based messaging app.
 */
export function WhatsappChannelSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWhatsappChannel();
  const dq = useWhatsappDeliveries();
  const save = useSaveWhatsappChannel();
  const test = useTestWhatsappChannel();
  const requeue = useRequeueWhatsappDelivery();
  const [dlg, setDlg] = useState<Dlg | null>(null);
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
  const [target, setTarget] = useState("");
  const row: WhatsappChannelRow | null = q.data?.row ?? null;
  const openEdit = (c: WhatsappChannelRow) => {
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
    setDlg({ t: "edit" });
  };
  const close = () => setDlg(null);
  const keyAfter = row ? (clearKey ? !!secret : row.has_key || !!secret) : false;
  const attemptsN = Number(attempts);
  const backoffN = parseBackoff(backoff);
  const bad = !Number.isInteger(attemptsN) || attemptsN < 1 || attemptsN > 8 || backoffN.length === 0 || backoffN.length > 8 || backoffN.some((n) => n > 1440);
  const needKey = !!row && enabled && !keyAfter;
  const needSender = !!row && enabled && !sender.trim();
  const senderBad = !!row && sender.trim() !== "" && !/^[0-9]{5,30}$/.test(sender.trim());
  const tplPairBad = !!tplName.trim() !== !!tplLang.trim()
    || (tplName.trim() !== "" && !/^[a-z0-9_]{1,512}$/.test(tplName.trim()))
    || (tplLang.trim() !== "" && !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(tplLang.trim()));
  const templates = (): Record<string, string> => ({
    ...(tplDefault.trim() ? { default: tplDefault } : {}),
    ...Object.fromEntries(Object.entries(tplKinds).filter(([, v]) => v.trim())),
    ...(tplName.trim() && tplLang.trim() ? { approved_template_name: tplName.trim(), approved_template_language: tplLang.trim() } : {}),
  });
  const tplProblem = whatsappTemplateProblem(templates());
  const dead = (dq.data ?? []).filter((d) => d.status === "dead");
  const targetOk = /^\+[1-9][0-9]{6,14}$/.test(target.trim());
  return (
    <section className="space-y-2 rounded-md border border-line p-3 text-sm" data-testid="whatsapp-channel">
      <h3 className="font-semibold">{t("whatsapp.title")}</h3>
      <p className="text-xs text-mute">{t("whatsapp.note")}</p>
      {!q.data && <p className="text-xs text-mute" data-testid="whatsapp-channel-loading">{q.isError ? t("errors.generic") : t("common.loading")}</p>}
      {row && (
        <>
          <p className="text-sm" data-testid="whatsapp-channel-state">
            {row.enabled ? t("whatsapp.state_on") : t("whatsapp.state_off")} · {row.has_key ? t("whatsapp.key_set") : t("whatsapp.key_missing")}
          </p>
          <p className="text-xs text-mute" data-testid="whatsapp-channel-stats">
            {t("whatsapp.stats", { queued: row.queued, held: row.held, sent: row.sent_24h, dead: row.dead_24h })}
          </p>
          {row.last_error && <p className="text-xs text-danger" data-testid="whatsapp-channel-error">{t("whatsapp.last_error", { text: row.last_error })}</p>}
          {!row.enabled && !row.has_key && <p className="text-xs text-mute" data-testid="whatsapp-channel-inactive">{t("whatsapp.inactive_note")}</p>}
          <div className="flex gap-2">
            <button className="btn" data-testid="whatsapp-channel-edit" aria-label={t("whatsapp.edit")} onClick={() => openEdit(row)}>
              {t("whatsapp.edit")}
            </button>
            <button
              className="btn"
              data-testid="whatsapp-channel-test"
              aria-label={t("whatsapp.test")}
              disabled={!row.enabled}
              title={!row.enabled ? t("whatsapp.test_refused_off") : undefined}
              onClick={() => { setTarget(""); setDlg({ t: "test" }); }}
            >
              {t("whatsapp.test")}
            </button>
          </div>
          <div>
            <h4 className="text-sm font-semibold">{t("whatsapp.dead_title")}</h4>
            {dead.length === 0 && <p className="text-xs text-mute">{t("whatsapp.dead_none")}</p>}
            <ul className="space-y-1">
              {dead.map((d) => (
                <li key={d.id} className="rounded border border-line p-2 text-xs" data-testid={`whatsapp-dead-${d.id}`}>
                  <div>{d.destination} · {t(`outbound.event_${d.event}`, { defaultValue: d.event })} · {d.created_at.slice(0, 16).replace("T", " ")}</div>
                  {d.last_error && <div className="text-danger">{d.last_error}</div>}
                  <button className="btn mt-1" data-testid={`whatsapp-requeue-${d.id}`} aria-label={t("whatsapp.requeue")} onClick={() => setDlg({ t: "requeue", row: d })}>
                    {t("whatsapp.requeue")}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
      {dlg?.t === "edit" && row && (
        <FormDialog
          open
          wide
          onClose={close}
          testid="whatsapp-channel-dialog"
          title={t("whatsapp.dialog")}
          busy={save.isPending}
          disabled={bad || needKey || needSender || senderBad || !!tplProblem || tplPairBad}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) =>
            save.mutate(
              {
                reason,
                enabled,
                provider: "whatsapp-business-cloud",
                sender: sender.trim(),
                ...(secret ? { secret } : {}),
                ...(clearKey && !secret ? { clear_key: true } : {}),
                to_recipient: toRecipient,
                templates: templates(),
                max_attempts: attemptsN,
                backoff_minutes: backoffN,
                version: row.version,
              },
              { onSuccess: () => { toast(t("settings.audited")); close(); } },
            )
          }
        >
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="whatsapp-channel-enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
              {t("whatsapp.enabled")}
            </label>
            {needKey && <p className="text-xs text-danger" data-testid="whatsapp-channel-needs-key">{t("whatsapp.needs_key")}</p>}
            {needSender && <p className="text-xs text-danger" data-testid="whatsapp-channel-needs-sender">{t("whatsapp.needs_sender")}</p>}
            <label className="block text-sm">
              {t("whatsapp.provider")}
              <select className="input mt-1 w-full" data-testid="whatsapp-channel-provider" value="whatsapp-business-cloud" onChange={() => undefined}>
                <option value="whatsapp-business-cloud">{t("whatsapp.provider_cloud")}</option>
              </select>
              <span className="text-xs text-mute">{t("whatsapp.provider_note")}</span>
            </label>
            <label className="block text-sm">
              {t("whatsapp.sender")}
              <input className="input mt-1 w-full" dir="ltr" data-testid="whatsapp-channel-sender" value={sender} maxLength={100} onChange={(e) => setSender(e.target.value)} />
              <span className="text-xs text-mute">{t("whatsapp.sender_hint")}</span>
            </label>
            <label className="block text-sm">
              {t("whatsapp.secret")}
              <input className="input mt-1 w-full" dir="ltr" type="password" autoComplete="new-password" data-testid="whatsapp-channel-secret" value={secret} maxLength={500} onChange={(e) => setSecret(e.target.value)} />
              <span className="text-xs text-mute">{t("whatsapp.secret_hint")}</span>
            </label>
            {row.has_key && (
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" data-testid="whatsapp-channel-clear-key" checked={clearKey} onChange={(e) => setClearKey(e.target.checked)} />
                {t("whatsapp.clear_key")}
              </label>
            )}
            <label className="block text-sm">
              <span className="flex items-center gap-2">
                <input type="checkbox" data-testid="whatsapp-channel-to-recipient" checked={toRecipient} onChange={(e) => setToRecipient(e.target.checked)} />
                {t("whatsapp.to_recipient")}
              </span>
              <span className="text-xs text-mute">{t("whatsapp.to_recipient_hint")}</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-sm">
                {t("whatsapp.attempts")}
                <input className="input mt-1 w-full" inputMode="numeric" data-testid="whatsapp-channel-attempts" value={attempts} onChange={(e) => setAttempts(e.target.value)} />
              </label>
              <label className="block text-sm">
                {t("whatsapp.backoff")}
                <input className="input mt-1 w-full" dir="ltr" data-testid="whatsapp-channel-backoff" value={backoff} onChange={(e) => setBackoff(e.target.value)} />
              </label>
            </div>
            <fieldset className="space-y-2" data-testid="whatsapp-approved-template">
              <legend className="text-sm font-semibold">{t("whatsapp.approved_template_title")}</legend>
              <p className="text-xs text-mute">{t("whatsapp.approved_template_note")}</p>
              <label className="block text-sm">{t("whatsapp.approved_template_name")}
                <input className="input mt-1 w-full" dir="ltr" data-testid="whatsapp-approved-template-name" value={tplName} maxLength={512} onChange={(e) => setTplName(e.target.value)} />
              </label>
              <label className="block text-sm">{t("whatsapp.approved_template_language")}
                <input className="input mt-1 w-full" dir="ltr" data-testid="whatsapp-approved-template-language" value={tplLang} maxLength={10} placeholder="en" onChange={(e) => setTplLang(e.target.value)} />
              </label>
              {tplPairBad && <p className="text-xs text-danger" data-testid="whatsapp-approved-template-error">{t("whatsapp.approved_template_error")}</p>}
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold">{t("whatsapp.templates")}</legend>
              <p className="text-xs text-mute">{t("whatsapp.template_hint", { limit: 1000 })}</p>
              <label className="block text-sm">
                {t("whatsapp.template_default")}
                <textarea className="input mt-1 w-full" dir="auto" rows={3} maxLength={1000} placeholder={DEFAULT_TEMPLATE} data-testid="whatsapp-channel-template-default" value={tplDefault} onChange={(e) => setTplDefault(e.target.value)} />
              </label>
              <p className="text-xs" data-testid="whatsapp-channel-preview">
                <span className="text-mute">{t("whatsapp.preview")}: </span>
                <span className="whitespace-pre-wrap" dir="auto">{previewWhatsappTemplate(tplDefault)}</span>
              </p>
              {tplProblem && <p className="text-xs text-danger" data-testid="whatsapp-channel-template-error">{tplProblem.endsWith("_placeholders") ? t("whatsapp.template_placeholders") : t("whatsapp.template_too_long")}</p>}
              {Object.entries(tplKinds).map(([k, v]) => (
                <div key={k} className="space-y-1" data-testid={`whatsapp-channel-template-row-${k}`}>
                  <label className="block text-sm">
                    {t("whatsapp.template_for", { event: t(`outbound.event_${k}`, { defaultValue: k }) })}
                    <textarea className="input mt-1 w-full" dir="auto" rows={2} maxLength={1000} data-testid={`whatsapp-channel-template-${k}`} value={v} onChange={(e) => setTplKinds({ ...tplKinds, [k]: e.target.value })} />
                  </label>
                  <button type="button" className="btn" data-testid={`whatsapp-channel-template-remove-${k}`} onClick={() => setTplKinds(Object.fromEntries(Object.entries(tplKinds).filter(([x]) => x !== k)))}>
                    {t("whatsapp.template_remove")}
                  </button>
                </div>
              ))}
              <div className="flex items-center gap-2">
                <select className="input w-56" aria-label={t("whatsapp.template_add")} data-testid="whatsapp-channel-template-kind" value={addKind} onChange={(e) => setAddKind(e.target.value)}>
                  <option value="">{t("whatsapp.template_add")}</option>
                  {WHATSAPP_TEMPLATE_EVENTS.filter((e) => !(e in tplKinds)).map((e) => <option key={e} value={e}>{t(`outbound.event_${e}`, { defaultValue: e })}</option>)}
                </select>
                <button type="button" className="btn" data-testid="whatsapp-channel-template-add" disabled={!addKind} onClick={() => { setTplKinds({ ...tplKinds, [addKind]: "" }); setAddKind(""); }}>
                  {t("outbound.add")}
                </button>
              </div>
            </fieldset>
          </div>
        </FormDialog>
      )}
      {dlg?.t === "test" && row && (
        <FormDialog
          open
          onClose={close}
          testid="whatsapp-channel-test-dialog"
          title={t("whatsapp.test_dialog")}
          busy={test.isPending}
          disabled={!targetOk}
          error={test.isError ? errText(test.error, t) : null}
          onSubmit={(reason) => test.mutate({ target: target.trim(), reason }, { onSuccess: () => { toast(t("whatsapp.test_sent")); close(); } })}
        >
          <div className="space-y-2">
            <p className="text-sm text-mute">{t("whatsapp.test_note")}</p>
            <label className="block text-sm">
              {t("whatsapp.test_target")}
              <input className="input mt-1 w-full" dir="ltr" data-testid="whatsapp-channel-test-target" value={target} maxLength={20} onChange={(e) => setTarget(e.target.value)} />
              <span className="text-xs text-mute">{t("whatsapp.test_target_hint")}</span>
            </label>
          </div>
        </FormDialog>
      )}
      {dlg?.t === "requeue" && (
        <FormDialog
          open
          onClose={close}
          testid="whatsapp-channel-requeue-dialog"
          title={t("whatsapp.requeue_dialog")}
          busy={requeue.isPending}
          error={requeue.isError ? errText(requeue.error, t) : null}
          onSubmit={(reason) => requeue.mutate({ id: dlg.row.id, reason }, { onSuccess: () => { toast(t("settings.audited")); close(); } })}
        >
          <p className="text-sm">{t("whatsapp.requeue_note")}</p>
        </FormDialog>
      )}
    </section>
  );
}
