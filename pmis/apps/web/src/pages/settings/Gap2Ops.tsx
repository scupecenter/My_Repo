import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useGap2Action, useGap2ClientErrors, useGap2Ops, useGap2Retention, useGap2Sandbox, useGap2Subscriptions, type Gap2OpsConfig } from "@/api/gap2Ops";
import { errText } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";

/**
 * Settings > Data > Operations automation (GAP2-12..18, migration 9121): auto purchase requests from low
 * stock, auto PM work orders with per-visit checklists and spare parts, report subscriptions, client-error
 * alerting, the settings sandbox (test before apply, then promote) and retention/legal deletion with holds.
 * Every switch defaults off; runs create drafts only through the existing register doors.
 */
export function Gap2OpsScreen() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useGap2Ops();
  const errors = useGap2ClientErrors();
  const sandbox = useGap2Sandbox();
  const retention = useGap2Retention();
  const subs = useGap2Subscriptions();
  const act = useGap2Action();
  const [draft, setDraft] = useState<Gap2OpsConfig | null>(null);
  const [reason, setReason] = useState("");
  const [profiles, setProfiles] = useState<string | null>(null);
  const [perType, setPerType] = useState<string | null>(null);
  if (!q.data) return <section className="card p-4" data-testid="page-gap2-ops"><QueryFallback queries={[q]} testid="gap2-loading" /></section>;
  const cfg = draft ?? q.data.config;
  const patch = (p: Partial<Gap2OpsConfig>) => setDraft({ ...cfg, ...p });
  const run = (path: string, body?: unknown) =>
    act.mutate({ path, body }, { onSuccess: () => toast(t("gap2ops.done")), onError: (e) => toast(errText(e, t), "err") });
  const save = () => {
    let next = cfg;
    try {
      if (profiles !== null) next = { ...next, pm_profiles: JSON.parse(profiles) as Gap2OpsConfig["pm_profiles"] };
      if (perType !== null) next = { ...next, retention: { ...next.retention, per_type: JSON.parse(perType) as Gap2OpsConfig["retention"]["per_type"] } };
    } catch { toast(t("gap2ops.bad_json"), "err"); return; }
    act.mutate({ path: "/settings/gap2-ops", method: "put", version: q.data!.version, body: { reason: reason.trim(), config: next } },
      { onSuccess: () => { toast(t("gap2ops.saved")); setDraft(null); setProfiles(null); setPerType(null); }, onError: (e) => toast(errText(e, t), "err") });
  };
  const check = (label: string, value: boolean, onChange: (v: boolean) => void, testid: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} data-testid={testid} />{label}
    </label>
  );
  const num = (label: string, value: number, onChange: (v: number) => void, testid: string) => (
    <label className="flex items-center gap-2 text-sm">{label}
      <input type="number" className="input w-28" value={value} onChange={(e) => onChange(Number(e.target.value))} data-testid={testid} />
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="page-gap2-ops">
      <h2 className="font-bold">{t("gap2ops.title")}</h2>
      <p className="text-sm text-mute">{t("gap2ops.note")}</p>

      <fieldset className="space-y-2 rounded border border-line p-3">
        <legend className="font-semibold">{t("gap2ops.auto_po")}</legend>
        {check(t("gap2ops.enabled"), cfg.warehouse_auto_po.enabled, (v) => patch({ warehouse_auto_po: { ...cfg.warehouse_auto_po, enabled: v } }), "gap2-po-enabled")}
        {check(t("gap2ops.group_supplier"), cfg.warehouse_auto_po.group_by_supplier, (v) => patch({ warehouse_auto_po: { ...cfg.warehouse_auto_po, group_by_supplier: v } }), "gap2-po-group")}
        <label className="flex items-center gap-2 text-sm">{t("gap2ops.register_key")}
          <input className="input" value={cfg.warehouse_auto_po.register_key ?? ""} data-testid="gap2-po-register"
            onChange={(e) => patch({ warehouse_auto_po: { ...cfg.warehouse_auto_po, register_key: e.target.value.trim() || null } })} />
        </label>
        <button type="button" className="btn" data-testid="gap2-po-run" onClick={() => run("/warehouse/reorder/auto-purchase-requests")}>{t("gap2ops.run_now")}</button>
      </fieldset>

      <fieldset className="space-y-2 rounded border border-line p-3">
        <legend className="font-semibold">{t("gap2ops.auto_wo")}</legend>
        {check(t("gap2ops.enabled"), cfg.pm_auto_wo.enabled, (v) => patch({ pm_auto_wo: { ...cfg.pm_auto_wo, enabled: v } }), "gap2-wo-enabled")}
        {num(t("gap2ops.lead_days"), cfg.pm_auto_wo.lead_days, (v) => patch({ pm_auto_wo: { ...cfg.pm_auto_wo, lead_days: v } }), "gap2-wo-lead")}
        <label className="block text-sm">{t("gap2ops.pm_profiles")}
          <textarea className="input mt-1 w-full font-mono text-xs" rows={5} data-testid="gap2-pm-profiles"
            value={profiles ?? JSON.stringify(cfg.pm_profiles, null, 1)} onChange={(e) => setProfiles(e.target.value)} />
        </label>
        <button type="button" className="btn" data-testid="gap2-wo-run" onClick={() => run("/pm-schedules/auto-generate")}>{t("gap2ops.run_now")}</button>
      </fieldset>

      <fieldset className="space-y-2 rounded border border-line p-3">
        <legend className="font-semibold">{t("gap2ops.subscriptions")}</legend>
        {check(t("gap2ops.enabled"), cfg.report_subscriptions.enabled, (v) => patch({ report_subscriptions: { ...cfg.report_subscriptions, enabled: v } }), "gap2-sub-enabled")}
        {num(t("gap2ops.max_subscribers"), cfg.report_subscriptions.max_subscribers, (v) => patch({ report_subscriptions: { ...cfg.report_subscriptions, max_subscribers: v } }), "gap2-sub-max")}
        <p className="text-sm text-mute" data-testid="gap2-sub-count">{t("gap2ops.sub_count", { n: subs.data?.length ?? 0 })}</p>
      </fieldset>

      <fieldset className="space-y-2 rounded border border-line p-3">
        <legend className="font-semibold">{t("gap2ops.client_errors")}</legend>
        {check(t("gap2ops.enabled"), cfg.client_error_alert.enabled, (v) => patch({ client_error_alert: { ...cfg.client_error_alert, enabled: v } }), "gap2-ce-enabled")}
        {num(t("gap2ops.threshold"), cfg.client_error_alert.threshold, (v) => patch({ client_error_alert: { ...cfg.client_error_alert, threshold: v } }), "gap2-ce-threshold")}
        {num(t("gap2ops.window"), cfg.client_error_alert.window_minutes, (v) => patch({ client_error_alert: { ...cfg.client_error_alert, window_minutes: v } }), "gap2-ce-window")}
        <ul className="text-sm" data-testid="gap2-ce-list">
          {(errors.data ?? []).slice(0, 20).map((e) => (
            <li key={String(e.id)} className="flex items-center gap-2">
              <span>{String(e.message)} ×{String(e.occurrences)}</span>
              {!e.acked_at && <button type="button" className="btn" data-testid={`gap2-ce-ack-${String(e.id)}`}
                onClick={() => run(`/settings/client-errors/${String(e.id)}/ack`, { reason: reason.trim() || "acknowledged" })}>{t("gap2ops.ack")}</button>}
            </li>
          ))}
        </ul>
      </fieldset>

      <fieldset className="space-y-2 rounded border border-line p-3">
        <legend className="font-semibold">{t("gap2ops.sandbox")}</legend>
        {check(t("gap2ops.enabled"), cfg.settings_sandbox.enabled, (v) => patch({ settings_sandbox: { ...cfg.settings_sandbox, enabled: v } }), "gap2-sb-enabled")}
        {check(t("gap2ops.require_test"), cfg.settings_sandbox.require_test_before_promote, (v) => patch({ settings_sandbox: { ...cfg.settings_sandbox, require_test_before_promote: v } }), "gap2-sb-require-test")}
        <ul className="text-sm" data-testid="gap2-sb-list">
          {(sandbox.data ?? []).slice(0, 20).map((d) => (
            <li key={String(d.id)} className="flex flex-wrap items-center gap-2">
              <span>{String(d.setting_key)} · {String(d.status)}</span>
              {(d.status === "draft" || d.status === "tested") && <>
                <button type="button" className="btn" data-testid={`gap2-sb-test-${String(d.id)}`} onClick={() => run(`/settings/sandbox/${String(d.id)}/test`)}>{t("gap2ops.test")}</button>
                <button type="button" className="btn" data-testid={`gap2-sb-promote-${String(d.id)}`} onClick={() => run(`/settings/sandbox/${String(d.id)}/promote`, { reason: reason.trim() || "promote" })}>{t("gap2ops.promote")}</button>
                <button type="button" className="btn" data-testid={`gap2-sb-reject-${String(d.id)}`} onClick={() => run(`/settings/sandbox/${String(d.id)}/reject`, { reason: reason.trim() || "reject" })}>{t("gap2ops.reject")}</button>
              </>}
            </li>
          ))}
        </ul>
      </fieldset>

      <fieldset className="space-y-2 rounded border border-line p-3">
        <legend className="font-semibold">{t("gap2ops.retention")}</legend>
        {check(t("gap2ops.enabled"), cfg.retention.enabled, (v) => patch({ retention: { ...cfg.retention, enabled: v } }), "gap2-ret-enabled")}
        {check(t("gap2ops.deletion_enabled"), cfg.retention.deletion_enabled, (v) => patch({ retention: { ...cfg.retention, deletion_enabled: v } }), "gap2-ret-deletion")}
        {num(t("gap2ops.grace_days"), cfg.retention.grace_days, (v) => patch({ retention: { ...cfg.retention, grace_days: v } }), "gap2-ret-grace")}
        <label className="block text-sm">{t("gap2ops.per_type")}
          <textarea className="input mt-1 w-full font-mono text-xs" rows={4} data-testid="gap2-ret-per-type"
            value={perType ?? JSON.stringify(cfg.retention.per_type, null, 1)} onChange={(e) => setPerType(e.target.value)} />
        </label>
        <button type="button" className="btn" data-testid="gap2-ret-scan" onClick={() => run("/settings/retention-legal/scan")}>{t("gap2ops.scan")}</button>
        <p className="text-sm text-mute" data-testid="gap2-ret-count">
          {t("gap2ops.ret_count", { holds: retention.data?.holds.length ?? 0, queue: retention.data?.queue.length ?? 0 })}
        </p>
        <ul className="text-sm" data-testid="gap2-ret-queue">
          {(retention.data?.queue ?? []).slice(0, 20).map((row) => (
            <li key={String(row.id)} className="flex flex-wrap items-center gap-2">
              <span>{String(row.type_key)} · {String(row.entity_id)} · {String(row.status)}</span>
              {row.status === "pending" && <button type="button" className="btn" data-testid={`gap2-ret-delete-${String(row.id)}`}
                onClick={() => run(`/settings/retention-legal/queue/${String(row.id)}/delete`, { reason: reason.trim() || "legal deletion" })}>{t("gap2ops.delete")}</button>}
            </li>
          ))}
        </ul>
      </fieldset>

      <label className="flex items-center gap-2 text-sm">{t("gap2ops.reason")}
        <input className="input flex-1" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="gap2-reason" />
      </label>
      <button type="button" className="btn btn-accent" data-testid="gap2-save" disabled={reason.trim().length < 3 || act.isPending} onClick={save}>
        {t("common.save")}
      </button>
    </section>
  );
}
