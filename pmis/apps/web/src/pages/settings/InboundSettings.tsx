import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  previewInbound,
  useAddInboundKey,
  useArchiveInboundSource,
  useInbound,
  useAttachInboundFile,
  useDecideInboundProposal,
  useDiscardInboundFile,
  useInboundFiles,
  type InboundFile,
  useInboundProposals,
  useInboundRequests,
  useSetInboundMode,
  useRetryInboundRequest,
  useSaveInboundPull,
  useSaveInboundRetryPolicy,
  useRevokeInboundKey,
  useSaveInboundSource,
  type InboundSource,
} from "@/api/inbound";
import { useRecordSlots } from "@/api/documents";
import { useOutbound } from "@/api/outbound";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { Select } from '@/components/ui/Select';

type Dlg =
  | { t: "source"; src: InboundSource | null }
  | { t: "key"; src: InboundSource }
  | { t: "secret"; keyId: string; secret: string }
  | { t: "revoke"; keyId: string }
  | { t: "archive"; src: InboundSource }
  | { t: "retry"; id: string }
  | { t: "attach"; file: InboundFile }
  | { t: "discard"; id: string }
  | { t: "pull"; src: InboundSource }
  | { t: "retryPolicy"; src: InboundSource }
  | { t: "mode"; src: InboundSource }
  | { t: "decide"; id: string; apply: boolean }
  | { t: "flip"; src: InboundSource; over: Partial<InboundSource> };

const mapText = (m: { from: string; to: string }[]) => m.map((x) => `${x.from}=${x.to}`).join("\n");
const parseMap = (s: string) =>
  s.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const [from = "", to = ""] = l.split("="); return { from: from.trim(), to: to.trim() }; });

/**
 * Settings, Alerts, Inbound (contract 0.15.4084, gap 12): a source feeds one register through a signed endpoint. OFF by default and in dry run first. Keys are created
 * by the server, shown once and never again. Every change has a reason and an audit row.
 */
export function InboundSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useInbound();
  const reg = useOutbound();
  const save = useSaveInboundSource();
  const archive = useArchiveInboundSource();
  const addKey = useAddInboundKey();
  const revoke = useRevokeInboundKey();
  const retry = useRetryInboundRequest();
  const savePull = useSaveInboundPull();
  const saveRetryPolicy = useSaveInboundRetryPolicy();
  const setMode = useSetInboundMode();
  const attach = useAttachInboundFile();
  const discard = useDiscardInboundFile();
  const [filesOf, setFilesOf] = useState<string | null>(null);
  const fq = useInboundFiles(filesOf);
  const [slot, setSlot] = useState("");
  const decide = useDecideInboundProposal();
  const [props, setProps] = useState<string | null>(null);
  const pq = useInboundProposals(props);
  const [mode, setModeV] = useState<{ mode: "create_draft" | "propose_change"; match: string }>({ mode: "create_draft", match: "" });
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [watch, setWatch] = useState<string | null>(null);
  const log = useInboundRequests(watch);
  const [f, setF] = useState({ code: "", label: "", register_key: "", record_type: "", site_id: "", map: "", cap: "200", rate: "60", ips: "" });
  const [pf, setPf] = useState({ url: "", interval: "60", token: "", clear: false });
  const [rf, setRf] = useState({ enabled: false, max: "5", base: "60", mult: "3", cap: "1620", jitter: "0", dead: true, alert: false, alertOn: "dead" as "dead" | "retry" | "both" });
  const [sample, setSample] = useState('{"po": {"number": "PO-1"}}');
  const [result, setResult] = useState<string | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="inbound-loading" />;
  const close = () => setDlg(null);
  const done = () => { toast(t("settings.audited")); close(); };
  const openSource = (s: InboundSource | null) => {
    setF({ code: s?.code ?? "", label: s?.label ?? "", register_key: s?.register_key ?? "", record_type: s?.record_type ?? "", site_id: s?.site_id ?? "", map: mapText(s?.field_map ?? []), cap: String(s?.daily_cap ?? 200), rate: String(s?.rate_per_min ?? 60), ips: (s?.ip_allowlist ?? []).join("\n") });
    setDlg({ t: "source", src: s });
  };
  const input = (s: InboundSource, over: Partial<InboundSource>, reason: string) => ({
    code: s.code, label: s.label, register_key: s.register_key, record_type: s.record_type, site_id: s.site_id, field_map: s.field_map, enabled: s.enabled, dry_run: s.dry_run,
    daily_cap: s.daily_cap, rate_per_min: s.rate_per_min, ip_allowlist: s.ip_allowlist, reason, ...over,
  });
  const flip = (s: InboundSource, over: Partial<InboundSource>) => setDlg({ t: "flip", src: s, over });
  const sources = q.data.sources.filter((s) => !s.archived);
  return (
    <div className="space-y-4" data-testid="inbound-settings">
      <fieldset className="space-y-2 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t("inbound.title")}</legend>
        <p className="text-xs text-mute">{t("inbound.note")}</p>
        <p className="mono text-xs" dir="ltr">POST /api/v1/inbound/&lt;code&gt;</p>
        <p className="mono text-xs" dir="ltr">X-GSDN-Key · X-GSDN-Timestamp · X-GSDN-Nonce · X-GSDN-Signature = sha256=HMAC(secret, timestamp.nonce.body)</p>
        <button type="button" className="btn btn-accent" data-testid="inbound-add" onClick={() => openSource(null)}>{t("inbound.add")}</button>
        {sources.length === 0 && <p className="text-sm text-mute">{t("inbound.none")}</p>}
      </fieldset>

      {sources.map((s) => (
        <fieldset key={s.id} className="space-y-2 rounded-md border border-line p-3 text-sm" data-testid={`inbound-src-${s.code}`}>
          <legend className="px-1 font-semibold">{s.label} <span className="mono text-xs text-mute" dir="ltr">({s.code})</span></legend>
          <div className="text-xs text-mute">{s.pull_url ? `${t("inbound.pull")}: ${s.pull_url} · ${s.pull_interval_min}m${s.pull_last_at ? ` · ${t("inbound.pull_last", { at: s.pull_last_at.slice(0, 16).replace("T", " ") })}` : ""}` : t("inbound.pull_off")}</div>
          <div className="text-xs text-mute">{s.retry_policy_enabled ? t("inbound.retry_policy_on", { max: s.retry_max_attempts ?? 5, base: s.retry_backoff_base_seconds ?? 60, mult: s.retry_backoff_multiplier ?? 3, cap: s.retry_backoff_max_seconds ?? 1620, jitter: s.retry_jitter_percent ?? 0 }) : t("inbound.retry_policy_off")}</div>
          <div className="text-xs text-mute">{t("inbound.feeds", { register: s.register_key })} · {t("inbound.today", { a: s.today.accepted, d: s.today.dry_run, r: s.today.rejected, f: s.today.retry })}</div>
          <div className="flex flex-wrap gap-3">
            <label className="flex items-center gap-1"><input type="checkbox" data-testid={`inbound-on-${s.code}`} checked={s.enabled} onChange={(e) => flip(s, { enabled: e.target.checked })} />{t("inbound.enabled")}</label>
            <label className="flex items-center gap-1"><input type="checkbox" data-testid={`inbound-dry-${s.code}`} checked={s.dry_run} onChange={(e) => flip(s, { dry_run: e.target.checked })} />{t("inbound.dry_run")}</label>
            <button className="btn" onClick={() => openSource(s)}>{t("inbound.edit")}</button>
            <button className="btn" data-testid={`inbound-newkey-${s.code}`} onClick={() => setDlg({ t: "key", src: s })}>{t("inbound.new_key")}</button>
            <button className="btn" data-testid={`inbound-log-${s.code}`} onClick={() => setWatch(watch === s.id ? null : s.id)}>{t("inbound.log")}</button>
            <button className="btn" data-testid={`inbound-pull-${s.code}`} onClick={() => { setPf({ url: s.pull_url ?? "", interval: String(s.pull_interval_min ?? 60), token: "", clear: false }); setDlg({ t: "pull", src: s }); }}>{t("inbound.pull")}</button>
            <button className="btn" data-testid={`inbound-retry-policy-${s.code}`} onClick={() => { setRf({ enabled: s.retry_policy_enabled ?? false, max: String(s.retry_max_attempts ?? 5), base: String(s.retry_backoff_base_seconds ?? 60), mult: String(s.retry_backoff_multiplier ?? 3), cap: String(s.retry_backoff_max_seconds ?? 1620), jitter: String(s.retry_jitter_percent ?? 0), dead: s.retry_dead_letter_enabled ?? true, alert: s.retry_alert_enabled ?? false, alertOn: s.retry_alert_on ?? "dead" }); setDlg({ t: "retryPolicy", src: s }); }}>{t("inbound.retry_policy")}</button>
            <button className="btn" data-testid={`inbound-mode-${s.code}`} onClick={() => { setModeV({ mode: s.mode, match: s.match_field ?? "" }); setDlg({ t: "mode", src: s }); }}>{t("inbound.mode")}</button>
            <button className="btn" data-testid={`inbound-props-${s.code}`} onClick={() => setProps(props === s.id ? null : s.id)}>{t("inbound.proposals", { count: s.pending_proposals })}</button>
            <button className="btn" data-testid={`inbound-files-${s.code}`} onClick={() => setFilesOf(filesOf === s.id ? null : s.id)}>{t("inbound.files")}</button>
            <button className="btn" onClick={() => setDlg({ t: "archive", src: s })}>{t("inbound.archive")}</button>
            <button type="button" className="btn" onClick={() => openSource(s)}>{t("inbound.edit")}</button>
            <button type="button" className="btn" data-testid={`inbound-newkey-${s.code}`} onClick={() => setDlg({ t: "key", src: s })}>{t("inbound.new_key")}</button>
            <button type="button" className="btn" data-testid={`inbound-log-${s.code}`} onClick={() => setWatch(watch === s.id ? null : s.id)}>{t("inbound.log")}</button>
            <button type="button" className="btn" data-testid={`inbound-pull-${s.code}`} onClick={() => { setPf({ url: s.pull_url ?? "", interval: String(s.pull_interval_min ?? 60), token: "", clear: false }); setDlg({ t: "pull", src: s }); }}>{t("inbound.pull")}</button>
            <button type="button" className="btn" data-testid={`inbound-mode-${s.code}`} onClick={() => { setModeV({ mode: s.mode, match: s.match_field ?? "" }); setDlg({ t: "mode", src: s }); }}>{t("inbound.mode")}</button>
            <button type="button" className="btn" data-testid={`inbound-props-${s.code}`} onClick={() => setProps(props === s.id ? null : s.id)}>{t("inbound.proposals", { count: s.pending_proposals })}</button>
            <button type="button" className="btn" data-testid={`inbound-files-${s.code}`} onClick={() => setFilesOf(filesOf === s.id ? null : s.id)}>{t("inbound.files")}</button>
            <button type="button" className="btn" onClick={() => setDlg({ t: "archive", src: s })}>{t("inbound.archive")}</button>
          </div>
          <ul className="space-y-1 text-xs">
            {s.keys.map((k) => (
              <li key={k.key_id} className="flex items-center gap-2" data-testid={`inbound-key-${k.key_id}`}>
                <span className="mono" dir="ltr">{k.key_id}</span> · {t(`inbound.key_${k.status}`)}{k.expires_at ? ` · ${t("inbound.expires", { at: k.expires_at.slice(0, 10) })}` : ""}{k.last_used_at ? ` · ${t("inbound.last_used", { at: k.last_used_at.slice(0, 16).replace("T", " ") })}` : ""}
                {k.status === "active" && <button type="button" className="btn px-2 py-0.5 text-xs" data-testid={`inbound-revoke-${k.key_id}`} onClick={() => setDlg({ t: "revoke", keyId: k.key_id })}>{t("inbound.revoke")}</button>}
              </li>
            ))}
          </ul>
          <div className="space-y-1">
            <label className="block text-xs">{t("inbound.test")}
              <textarea className="input mt-1 w-full mono" dir="ltr" rows={3} data-testid={`inbound-sample-${s.code}`} value={sample} onChange={(e) => setSample(e.target.value)} />
            </label>
            <button type="button" className="btn" data-testid={`inbound-test-${s.code}`} onClick={() => {
              let body: Record<string, unknown>;
              try { body = JSON.parse(sample) as Record<string, unknown>; } catch { setResult(t("inbound.bad_json")); return; }
              previewInbound(s.id, body).then((r) => setResult(r.errors.length ? r.errors.join(", ") : JSON.stringify(r.mapped)), (e) => setResult(errText(e, t)));
            }}>{t("inbound.test_run")}</button>
            {result && <pre className="mono whitespace-pre-wrap text-xs" dir="ltr" data-testid="inbound-test-result">{result}</pre>}
          </div>
          {filesOf === s.id && (
            <ul className="space-y-1 text-xs" data-testid="inbound-files">
              {(fq.data?.items ?? []).map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2 rounded border border-line p-2" data-testid={`inbound-file-${x.id}`}>
                  <span dir="ltr">{x.name}</span> · {Math.max(1, Math.round(x.size_bytes / 1024))} KB · {t(`inbound.file_${x.status}`)}
                  {x.status === "held" && (
                    <>
                      <button type="button" className="btn px-2 py-0.5 text-xs" data-testid={`inbound-file-attach-${x.id}`} onClick={() => { setSlot(""); setDlg({ t: "attach", file: x }); }}>{t("inbound.file_attach")}</button>
                      <button type="button" className="btn px-2 py-0.5 text-xs" data-testid={`inbound-file-discard-${x.id}`} onClick={() => setDlg({ t: "discard", id: x.id })}>{t("inbound.file_discard")}</button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          {props === s.id && (
            <ul className="space-y-1 text-xs" data-testid="inbound-proposals">
              {(pq.data?.items ?? []).map((x) => (
                <li key={x.id} className="space-y-1 rounded border border-line p-2" data-testid={`inbound-proposal-${x.id}`}>
                  <div>{t(`inbound.prop_${x.status}`)} · <span className="mono" dir="ltr">{x.created_at.slice(0, 16).replace("T", " ")}</span></div>
                  <ul className="mono" dir="ltr">
                    {Object.entries(x.patch).map(([k, v]) => (
                      <li key={k}>{k}: {String(x.current_data?.[k] ?? "")} → {String(v)}</li>
                    ))}
                  </ul>
                  {x.status === "pending" && (
                    <div className="flex gap-2">
                      <button type="button" className="btn btn-accent px-2 py-0.5 text-xs" data-testid={`inbound-apply-${x.id}`} onClick={() => setDlg({ t: "decide", id: x.id, apply: true })}>{t("inbound.apply")}</button>
                      <button type="button" className="btn px-2 py-0.5 text-xs" data-testid={`inbound-decline-${x.id}`} onClick={() => setDlg({ t: "decide", id: x.id, apply: false })}>{t("inbound.decline")}</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {watch === s.id && (
            <table className="w-full text-xs" data-testid="inbound-requests">
              <caption className="sr-only">{t('inbound.title')}</caption>
              <tbody>
                {(log.data?.items ?? []).map((r) => (
                  <tr key={r.id}>
                    <td className="mono" dir="ltr">{r.received_at.slice(0, 16).replace("T", " ")}</td>
                    <td>{t(`inbound.status_${r.status}`)}{r.reason ? ` (${r.reason})` : ""}</td>
                    <td className="mono" dir="ltr">{r.ip ?? ""}</td>
                    <td>{r.can_retry && (r.status === "retry" || r.status === "dead") && <button type="button" className="btn px-2 py-0.5 text-xs" data-testid={`inbound-retry-${r.id}`} onClick={() => setDlg({ t: "retry", id: r.id })}>{t("inbound.retry")}</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </fieldset>
      ))}

      {dlg?.t === "source" && (
        <FormDialog open onClose={close} testid="inbound-source-dialog" title={dlg.src ? t("inbound.edit") : t("inbound.add")} busy={save.isPending}
          disabled={!f.code.trim() || !f.label.trim() || !f.register_key}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ id: dlg.src?.id, rev: dlg.src?.rev, body: {
            code: f.code.trim(), label: f.label.trim(), register_key: f.register_key, record_type: f.record_type.trim() || null, site_id: f.site_id.trim() || null,
            field_map: parseMap(f.map), enabled: dlg.src?.enabled ?? false, dry_run: dlg.src?.dry_run ?? true, daily_cap: Number(f.cap) || 200, rate_per_min: Number(f.rate) || 60,
            ip_allowlist: f.ips.split("\n").map((x) => x.trim()).filter(Boolean), reason } }, { onSuccess: done })}>
          <div className="space-y-2">
            <label className="block text-sm">{t("inbound.code")}
              <input className="input mt-1 w-full" dir="ltr" data-testid="inbound-code" value={f.code} disabled={!!dlg.src} maxLength={40} onChange={(e) => setF({ ...f, code: e.target.value })} /></label>
            <label className="block text-sm">{t("inbound.label")}
              <input className="input mt-1 w-full" data-testid="inbound-label" value={f.label} maxLength={120} onChange={(e) => setF({ ...f, label: e.target.value })} /></label>
            <label className="block text-sm">{t("inbound.register")}
              <Select className="input mt-1 w-full" data-testid="inbound-register" value={f.register_key} onChange={(e) => setF({ ...f, register_key: e.target.value })}>
                <option value="">-</option>
                {(reg.data?.register_keys ?? []).map((k) => <option key={k} value={k}>{k}</option>)}
              </Select></label>
            <label className="block text-sm">{t("inbound.record_type")}
              <input className="input mt-1 w-full" dir="ltr" value={f.record_type} onChange={(e) => setF({ ...f, record_type: e.target.value })} /></label>
            <label className="block text-sm">{t("inbound.site")}
              <input className="input mt-1 w-full" dir="ltr" data-testid="inbound-site" value={f.site_id} onChange={(e) => setF({ ...f, site_id: e.target.value })} />
              <span className="text-xs text-mute">{t("inbound.site_hint")}</span></label>
            <label className="block text-sm">{t("inbound.map")}
              <textarea className="input mt-1 w-full mono" dir="ltr" rows={4} data-testid="inbound-map" value={f.map} onChange={(e) => setF({ ...f, map: e.target.value })} />
              <span className="text-xs text-mute">{t("inbound.map_hint")}</span></label>
            <div className="flex gap-3">
              <label className="block text-sm">{t("inbound.cap")}<input className="input mt-1 w-28" inputMode="numeric" value={f.cap} onChange={(e) => setF({ ...f, cap: e.target.value })} /></label>
              <label className="block text-sm">{t("inbound.rate")}<input className="input mt-1 w-28" inputMode="numeric" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></label>
            </div>
            <label className="block text-sm">{t("inbound.ips")}
              <textarea className="input mt-1 w-full mono" dir="ltr" rows={2} value={f.ips} onChange={(e) => setF({ ...f, ips: e.target.value })} />
              <span className="text-xs text-mute">{t("inbound.ips_hint")}</span></label>
          </div>
        </FormDialog>
      )}

      {dlg?.t === "key" && (
        <FormDialog open onClose={close} testid="inbound-key-dialog" title={t("inbound.new_key")} busy={addKey.isPending} error={addKey.isError ? errText(addKey.error, t) : null}
          onSubmit={(reason) => addKey.mutate({ id: dlg.src.id, reason, expires_at: null }, { onSuccess: (r) => setDlg({ t: "secret", keyId: r.key_id, secret: r.secret }) })}>
          <p className="text-sm">{t("inbound.new_key_note")}</p>
        </FormDialog>
      )}

      {dlg?.t === "secret" && (
        <FormDialog open onClose={close} testid="inbound-secret-dialog" title={t("inbound.secret_title")} withReason={false} onSubmit={close} submitLabel={t("inbound.secret_done")}>
          <p className="text-sm">{t("inbound.secret_note")}</p>
          <p className="mono break-all text-xs" dir="ltr" data-testid="inbound-secret-key">{dlg.keyId}</p>
          <p className="mono break-all text-sm" dir="ltr" data-testid="inbound-secret-value">{dlg.secret}</p>
        </FormDialog>
      )}

      {dlg?.t === "revoke" && (
        <FormDialog open onClose={close} testid="inbound-revoke-dialog" title={t("inbound.revoke")} danger busy={revoke.isPending} error={revoke.isError ? errText(revoke.error, t) : null}
          onSubmit={(reason) => revoke.mutate({ keyId: dlg.keyId, reason }, { onSuccess: done })}>
          <p className="text-sm">{t("inbound.confirm_revoke", { key: dlg.keyId })}</p>
        </FormDialog>
      )}

      {dlg?.t === "archive" && (
        <FormDialog open onClose={close} testid="inbound-archive-dialog" title={t("inbound.archive")} busy={archive.isPending} error={archive.isError ? errText(archive.error, t) : null}
          onSubmit={(reason) => archive.mutate({ id: dlg.src.id, reason }, { onSuccess: done })}>
          <p className="text-sm">{t("inbound.confirm_archive", { label: dlg.src.label })}</p>
        </FormDialog>
      )}

      {dlg?.t === "attach" && <AttachDialog file={dlg.file} slot={slot} setSlot={setSlot} onClose={close} busy={attach.isPending} error={attach.isError ? errText(attach.error, t) : null}
        onSubmit={(reason) => attach.mutate({ id: dlg.file.id, slot_id: slot, reason }, { onSuccess: done })} />}

      {dlg?.t === "discard" && (
        <FormDialog open onClose={close} testid="inbound-discard-dialog" title={t("inbound.file_discard")} busy={discard.isPending} error={discard.isError ? errText(discard.error, t) : null}
          onSubmit={(reason) => discard.mutate({ id: dlg.id, reason }, { onSuccess: done })}>
          <p className="text-sm">{t("inbound.file_discard_note")}</p>
        </FormDialog>
      )}

      {dlg?.t === "mode" && (
        <FormDialog open onClose={close} testid="inbound-mode-dialog" title={t("inbound.mode")} busy={setMode.isPending} disabled={mode.mode === "propose_change" && !mode.match}
          error={setMode.isError ? errText(setMode.error, t) : null}
          onSubmit={(reason) => setMode.mutate({ id: dlg.src.id, mode: mode.mode, match_field: mode.mode === "propose_change" ? mode.match : null, reason }, { onSuccess: done })}>
          <div className="space-y-2">
            <label className="block text-sm">{t("inbound.mode")}
              <Select className="input mt-1 w-full" data-testid="inbound-mode-select" value={mode.mode} onChange={(e) => setModeV({ ...mode, mode: e.target.value === "propose_change" ? "propose_change" : "create_draft" })}>
                <option value="create_draft">{t("inbound.mode_create")}</option>
                <option value="propose_change">{t("inbound.mode_update")}</option>
              </Select></label>
            {mode.mode === "propose_change" && (
              <label className="block text-sm">{t("inbound.match_field")}
                <Select className="input mt-1 w-full" data-testid="inbound-match-field" value={mode.match} onChange={(e) => setModeV({ ...mode, match: e.target.value })}>
                  <option value="">-</option>
                  {dlg.src.field_map.map((m) => <option key={m.to} value={m.to}>{m.to}</option>)}
                </Select>
                <span className="text-xs text-mute">{t("inbound.match_hint")}</span></label>
            )}
          </div>
        </FormDialog>
      )}

      {dlg?.t === "decide" && (
        <FormDialog open onClose={close} testid="inbound-decide-dialog" title={dlg.apply ? t("inbound.apply") : t("inbound.decline")} busy={decide.isPending} error={decide.isError ? errText(decide.error, t) : null}
          onSubmit={(reason) => decide.mutate({ id: dlg.id, apply: dlg.apply, reason }, { onSuccess: done })}>
          <p className="text-sm">{dlg.apply ? t("inbound.apply_note") : t("inbound.decline_note")}</p>
        </FormDialog>
      )}

      {dlg?.t === "flip" && (
        <FormDialog open onClose={close} testid="inbound-flip-dialog" title={t("inbound.change")} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ id: dlg.src.id, rev: dlg.src.rev, body: input(dlg.src, dlg.over, reason) }, { onSuccess: done })}>
          <p className="text-sm">{t("inbound.change_note")}</p>
        </FormDialog>
      )}


      {dlg?.t === "pull" && (
        <FormDialog open onClose={close} testid="inbound-pull-dialog" title={t("inbound.pull")} busy={savePull.isPending}
          disabled={pf.url.trim() !== "" && !pf.url.trim().startsWith("https://")}
          error={savePull.isError ? errText(savePull.error, t) : null}
          onSubmit={(reason) => savePull.mutate({ id: dlg.src.id, body: { pull_url: pf.url.trim() || null, pull_interval_min: Math.min(10080, Math.max(5, Number(pf.interval) || 60)), pull_token: pf.token || null, clear_token: pf.clear, reason } }, { onSuccess: done })}>
          <div className="space-y-2">
            <p className="text-xs text-mute">{t("inbound.pull_note")}</p>
            <label className="block text-sm">{t("inbound.pull_url")}
              <input className="input mt-1 w-full" dir="ltr" data-testid="inbound-pull-url" value={pf.url} maxLength={500} onChange={(e) => setPf({ ...pf, url: e.target.value })} /></label>
            <label className="block text-sm">{t("inbound.pull_interval")}
              <input className="input mt-1 w-28" inputMode="numeric" data-testid="inbound-pull-interval" value={pf.interval} onChange={(e) => setPf({ ...pf, interval: e.target.value })} /></label>
            <label className="block text-sm">{t("inbound.pull_token")}
              <input className="input mt-1 w-full" dir="ltr" type="password" autoComplete="new-password" data-testid="inbound-pull-token" value={pf.token} maxLength={500} onChange={(e) => setPf({ ...pf, token: e.target.value })} />
              {dlg.src.pull_token && <span className="text-xs text-mute">{t("inbound.pull_token_set")}</span>}</label>
            {dlg.src.pull_token && (
              <label className="flex items-center gap-1 text-sm"><input type="checkbox" data-testid="inbound-pull-clear" checked={pf.clear} onChange={(e) => setPf({ ...pf, clear: e.target.checked })} />{t("inbound.pull_clear_token")}</label>
            )}
          </div>
        </FormDialog>
      )}

      {dlg?.t === "retryPolicy" && (
        <FormDialog open onClose={close} testid="inbound-retry-policy-dialog" title={t("inbound.retry_policy")} busy={saveRetryPolicy.isPending}
          error={saveRetryPolicy.isError ? errText(saveRetryPolicy.error, t) : null}
          onSubmit={(reason) => saveRetryPolicy.mutate({ id: dlg.src.id, body: {
            retry_policy_enabled: rf.enabled,
            retry_max_attempts: Math.min(20, Math.max(1, Number(rf.max) || 5)),
            retry_backoff_base_seconds: Math.min(86400, Math.max(5, Number(rf.base) || 60)),
            retry_backoff_multiplier: Math.min(10, Math.max(1, Number(rf.mult) || 3)),
            retry_backoff_max_seconds: Math.max(Math.min(86400, Math.max(5, Number(rf.base) || 60)), Math.min(604800, Math.max(5, Number(rf.cap) || 1620))),
            retry_jitter_percent: Math.min(50, Math.max(0, Number(rf.jitter) || 0)),
            retry_dead_letter_enabled: rf.dead, retry_alert_enabled: rf.alert, retry_alert_on: rf.alertOn, reason } }, { onSuccess: done })}>
          <div className="space-y-2">
            <p className="text-xs text-mute">{t("inbound.retry_policy_note")}</p>
            <label className="flex items-center gap-1 text-sm"><input type="checkbox" data-testid="inbound-retry-policy-enabled" checked={rf.enabled} onChange={(e) => setRf({ ...rf, enabled: e.target.checked })} />{t("inbound.retry_policy_enabled")}</label>
            <div className="flex flex-wrap gap-3">
              <label className="block text-sm">{t("inbound.retry_max")}<input className="input mt-1 w-24" inputMode="numeric" data-testid="inbound-retry-max" value={rf.max} onChange={(e) => setRf({ ...rf, max: e.target.value })} /></label>
              <label className="block text-sm">{t("inbound.retry_base")}<input className="input mt-1 w-28" inputMode="numeric" data-testid="inbound-retry-base" value={rf.base} onChange={(e) => setRf({ ...rf, base: e.target.value })} /></label>
              <label className="block text-sm">{t("inbound.retry_mult")}<input className="input mt-1 w-24" inputMode="decimal" data-testid="inbound-retry-mult" value={rf.mult} onChange={(e) => setRf({ ...rf, mult: e.target.value })} /></label>
              <label className="block text-sm">{t("inbound.retry_cap")}<input className="input mt-1 w-28" inputMode="numeric" data-testid="inbound-retry-cap" value={rf.cap} onChange={(e) => setRf({ ...rf, cap: e.target.value })} /></label>
              <label className="block text-sm">{t("inbound.retry_jitter")}<input className="input mt-1 w-24" inputMode="numeric" data-testid="inbound-retry-jitter" value={rf.jitter} onChange={(e) => setRf({ ...rf, jitter: e.target.value })} /></label>
            </div>
            <label className="flex items-center gap-1 text-sm"><input type="checkbox" data-testid="inbound-retry-dead" checked={rf.dead} onChange={(e) => setRf({ ...rf, dead: e.target.checked })} />{t("inbound.retry_dead")}</label>
            <label className="flex items-center gap-1 text-sm"><input type="checkbox" data-testid="inbound-retry-alert" checked={rf.alert} onChange={(e) => setRf({ ...rf, alert: e.target.checked })} />{t("inbound.retry_alert")}</label>
            <label className="block text-sm">{t("inbound.retry_alert_on")}
              <select className="input mt-1 w-full" data-testid="inbound-retry-alert-on" value={rf.alertOn} onChange={(e) => setRf({ ...rf, alertOn: e.target.value === "retry" ? "retry" : e.target.value === "both" ? "both" : "dead" })}>
                <option value="dead">{t("inbound.retry_alert_dead")}</option>
                <option value="retry">{t("inbound.retry_alert_retry")}</option>
                <option value="both">{t("inbound.retry_alert_both")}</option>
              </select></label>
          </div>
        </FormDialog>
      )}

      {dlg?.t === "retry" && (
        <FormDialog open onClose={close} testid="inbound-retry-dialog" title={t("inbound.retry")} busy={retry.isPending} error={retry.isError ? errText(retry.error, t) : null}
          onSubmit={(reason) => retry.mutate({ id: dlg.id, reason }, { onSuccess: done })}>
          <p className="text-sm">{t("inbound.confirm_retry")}</p>
        </FormDialog>
      )}
    </div>
  );
}

/** Choose the document slot of the record that takes a held file. The upload then runs under the signed-in administrator's own rights. */
function AttachDialog({ file, slot, setSlot, onClose, onSubmit, busy, error }: { file: InboundFile; slot: string; setSlot: (v: string) => void; onClose: () => void; onSubmit: (reason: string) => void; busy: boolean; error: string | null }) {
  const { t, i18n } = useTranslation();
  const q = useRecordSlots(file.register_key, file.record_id);
  const ar = i18n.language.startsWith("ar");
  return (
    <FormDialog open onClose={onClose} testid="inbound-attach-dialog" title={t("inbound.file_attach")} busy={busy} disabled={!slot} error={error} onSubmit={onSubmit}>
      <div className="space-y-2">
        <p className="text-sm" dir="ltr">{file.name}</p>
        <label className="block text-sm">{t("inbound.file_slot")}
          <Select className="input mt-1 w-full" data-testid="inbound-file-slot" value={slot} onChange={(e) => setSlot(e.target.value)}>
            <option value="">-</option>
            {(q.data?.items ?? []).map((x) => <option key={x.id} value={x.id}>{(ar && x.name_ar) || x.name_en}</option>)}
          </Select></label>
        <p className="text-xs text-mute">{t("inbound.file_attach_note")}</p>
      </div>
    </FormDialog>
  );
}
