import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { QueryFallback } from "@/components/States";
import { fmtDateTime } from "@/lib/time";
import {
  useActivateSalesLicense,
  useCompleteSalesSetup,
  useExportSalesAudit,
  useOpenSalesCase,
  useRecordSalesBackup,
  useRecordSalesBackupDrill,
  useRecordSalesRun,
  useRecordSalesSetupStep,
  useRequestSalesBackupRestore,
  useRevokeSalesLicense,
  useSalesAuditExports,
  useSalesBackups,
  useSalesCases,
  useSalesInstallerRuns,
  useSalesReadinessReload,
  useSalesReadinessStatus,
  useSalesSla,
  useSaveSalesSla,
  useSealSalesAudit,
  useSalesEntitlements,
  useSalesEntitlementsSettings,
  useSalesUpdateTrustSettings,
  useSalesProtection,
  useSalesProtectionSettings,
  useSaveSalesProtectionSettings,
  useImportSignedLicense,
  useVerifySalesLicense,
  useSalesLicenseExpiryJob,
  useSetSalesLicenseExpiryJob,
  useSaveSalesEntitlements,
  useSaveSalesEntitlementsSettings,
  useSaveSalesUpdateTrustSettings,
  useSetSalesCaseStatus,
  useVerifySalesAuditExport,
  type SalesImportSignedLicenseInput,
  type SalesProtectionSettings,
  type SalesReadinessAuditExportResult,
} from "@/api/salesReadiness";
import { useLicenseKey, useSaveLicenseKey, useTestLicenseKey } from "@/api/activation";
import { Select } from '@/components/ui/Select';

const TONE: Record<string, string> = {
  ok: "bg-okSoft text-okText",
  active: "bg-okSoft text-okText",
  done: "bg-okSoft text-okText",
  failed: "bg-dangerSoft text-dangerText",
  expired: "bg-dangerSoft text-dangerText",
  revoked: "bg-dangerSoft text-dangerText",
  breached: "bg-dangerSoft text-dangerText",
  pending: "bg-card2 text-mute",
  not_activated: "bg-card2 text-mute",
  running: "bg-warnSoft text-warnText",
  waiting: "bg-warnSoft text-warnText",
  skipped: "bg-card2 text-mute",
  superseded: "bg-card2 text-mute",
  requested: "bg-warnSoft text-warnText",
  in_progress: "bg-warnSoft text-warnText",
  resolved: "bg-okSoft text-okText",
  closed: "bg-card2 text-mute",
  open: "bg-warnSoft text-warnText",
};

const inputCls = "w-full rounded-md border border-line bg-card px-2 py-1 text-sm";
const labelCls = "block text-sm font-semibold";

/** Read a form into an object of strings (unchecked boxes are absent). */
function formValues(e: React.FormEvent<HTMLFormElement>) {
  e.preventDefault();
  const fd = new FormData(e.currentTarget);
  const out: Record<string, string> = {};
  for (const [k, v] of fd.entries()) out[k] = String(v);
  return { values: out, form: e.currentTarget };
}

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function toCsv(rows: SalesReadinessAuditExportResult["rows"]) {
  const head = ["id", "at", "actor_id", "action", "entity_type", "entity_id", "reason", "before", "after"];
  // Spreadsheet formula injection: a cell starting with = + - @ (or a tab/CR,
  // which spreadsheets strip before evaluating, incl. after leading spaces)
  // gets a leading apostrophe so it is read as text, never as a formula.
  const cell = (v: unknown) => {
    const raw = String(v ?? "");
    const safe = /^\s*[=+\-@]/.test(raw) || /^[\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const json = (v: unknown) => (v === null || v === undefined ? "" : JSON.stringify(v));
  return [head.join(","), ...rows.map((r) => [r.id, r.at, r.actor_id, r.action, r.entity_type, r.entity_id, r.reason, json(r.before), json(r.after)].map(cell).join(","))].join("\r\n") + "\r\n";
}

/** Human detail from an API error (problem detail / field errors), else "". */
function errorDetail(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const e = error as { detail?: unknown; message?: unknown; errors?: unknown };
  const parts: string[] = [];
  if (typeof e.detail === "string" && e.detail) parts.push(e.detail);
  else if (typeof e.message === "string" && e.message) parts.push(e.message);
  if (Array.isArray(e.errors)) {
    for (const item of e.errors) {
      if (item && typeof item === "object") {
        const m = (item as { message?: unknown }).message;
        if (typeof m === "string" && m && !parts.includes(m)) parts.push(m);
      }
    }
  }
  return parts.join(" ");
}

interface QueryLike {
  isError: boolean;
  error: unknown;
  isFetching: boolean;
}

/** A section query failure is shown in its section with a retry, never silent. */
function QueryError({ query, testid }: { query: QueryLike; testid: string }) {
  const { t } = useTranslation();
  const reload = useSalesReadinessReload();
  if (!query.isError) return null;
  const detail = errorDetail(query.error);
  return (
    <div role="alert" className="space-y-1 rounded-md bg-dangerSoft p-2 text-sm text-dangerText" data-testid={testid}>
      <p>{t("common.error")}{detail ? ` ${detail}` : ""}</p>
      <button type="button" className="btn px-2 py-1 text-xs" disabled={query.isFetching} aria-busy={query.isFetching}
        onClick={() => void reload()}>
        {t("states.retry")}
      </button>
    </div>
  );
}

interface MutationLike {
  isError: boolean;
  error: unknown;
}

/** A mutation failure is shown next to its form, never silent. */
function MutationError({ mutation, testid }: { mutation: MutationLike; testid: string }) {
  const { t } = useTranslation();
  if (!mutation.isError) return null;
  const detail = errorDetail(mutation.error);
  return (
    <p role="alert" className="rounded-md bg-dangerSoft p-2 text-sm text-dangerText" data-testid={testid}>
      {t("common.error")}{detail ? ` ${detail}` : ""}
    </p>
  );
}

/**
 * Settings > Data > Sales readiness (PMO bundle J-5, migrations 9960-9965). A System Admin page for
 * one on-prem installation: the installed version and the upgrade/rollback journal, the license key
 * (only its fingerprint is ever stored or shown), the setup wizard, the backup/restore journal, the
 * sealed audit exports and seals, and the support SLA with its cases. Writes need a reason and are
 * audited; license revoke and restore request additionally need a fresh step-up (the API answers 401
 * step_up_required). Nothing here activates JOBS, SMTP or VAPID, and nothing here caps projects.
 */

/** License entitlements, vendor support, diagnostics and signed offline packages (9966). Off by default:
 * the admin only switches, chooses and adds data; enforcement stays opt-in and the license is never a
 * kill-switch. Only fingerprints of keys, requests, responses and signatures are entered or shown. */
function EntitlementsSection() {
  const { t } = useTranslation();
  const settingsQ = useSalesEntitlementsSettings();
  const st = settingsQ.data?.settings;
  const entQ = useSalesEntitlements(st?.enabled === true);
  const saveSettings = useSaveSalesEntitlementsSettings();
  const saveContract = useSaveSalesEntitlements("support_contract");
  const saveDiagnostics = useSaveSalesEntitlements("diagnostics_package");
  const savePackage = useSaveSalesEntitlements("offline_package");
  const saveVendorTicket = useSaveSalesEntitlements("support_case_vendor");
  if (!st) return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="sales-entitlements">
      <h3 className="font-semibold">{t("salesReadiness.ent_title")}</h3>
      {settingsQ.isError
        ? <QueryError query={settingsQ} testid="sales-ent-settings-error" />
        : <p className="text-sm text-mute" role="status">{t("common.loading")}</p>}
    </div>
  );
  const reason = (
    <label className={labelCls}>{t("salesReadiness.reason")}
      <input name="reason" required minLength={3} maxLength={500} className={inputCls} placeholder={t("salesReadiness.reason_ph")} />
    </label>
  );
  const check = (name: string, label: string, checked: boolean) => (
    <label className="text-sm"><input type="checkbox" name={name} defaultChecked={checked} /> {label}</label>
  );
  const csv = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);
  const ent = entQ.data;
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="sales-entitlements">
      <h3 className="font-semibold">{t("salesReadiness.ent_title")}</h3>
      <p className="text-sm text-mute">{t("salesReadiness.ent_note")}</p>
      <QueryError query={settingsQ} testid="sales-ent-settings-error" />
      {st.enabled && <QueryError query={entQ} testid="sales-ent-state-error" />}
      {st.enabled && entQ.isPending && !ent && <p className="text-sm text-mute" role="status">{t("common.loading")}</p>}
      <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => {
        const { values } = formValues(e);
        if (saveSettings.isPending) return;
        saveSettings.mutate({ version: settingsQ.data?.version, reason: values.reason, settings: {
          enabled: values.enabled === "on", enforce_seats: values.enforce_seats === "on",
          enforce_modules: values.enforce_modules === "on", offline_activation: values.offline_activation === "on",
          grace_days: Number(values.grace_days || 30),
          diagnostics_include: ["version", "license", "settings_keys", "open_cases", "recent_errors"].filter((k) => values[`diag_${k}`] === "on"),
          vendor_name: values.vendor_name, vendor_support_email: values.vendor_support_email,
          vendor_support_phone: values.vendor_support_phone, support_contract_ref: values.support_contract_ref,
          support_contract_expires_at: values.support_contract_expires_at || null,
          package_signing_key_fingerprint: values.package_signing_key_fingerprint,
          notify_license_expiry: values.notify_license_expiry === "on",
          notify_support_contract_expiry: values.notify_support_contract_expiry === "on",
          notify_package: values.notify_package === "on",
        } });
      }}>
        {check("enabled", t("salesReadiness.ent_enabled"), st.enabled)}
        {check("enforce_seats", t("salesReadiness.ent_enforce_seats"), st.enforce_seats)}
        {check("enforce_modules", t("salesReadiness.ent_enforce_modules"), st.enforce_modules)}
        {check("offline_activation", t("salesReadiness.ent_offline_activation"), st.offline_activation)}
        {check("notify_license_expiry", t("salesReadiness.ent_notify_license"), st.notify_license_expiry)}
        {check("notify_support_contract_expiry", t("salesReadiness.ent_notify_contract"), st.notify_support_contract_expiry)}
        {check("notify_package", t("salesReadiness.ent_notify_package"), st.notify_package)}
        <label className={labelCls}>{t("salesReadiness.ent_grace_days")}
          <input name="grace_days" type="number" min={0} max={365} defaultValue={st.grace_days} className={inputCls} /></label>
        <div><p className={labelCls}>{t("salesReadiness.ent_diagnostics_include")}</p>
          {["version", "license", "settings_keys", "open_cases", "recent_errors"].map((k) => (
            <span key={k} className="me-3">{check(`diag_${k}`, t(`salesReadiness.diag_${k}`), st.diagnostics_include.includes(k))}</span>
          ))}</div>
        <label className={labelCls}>{t("salesReadiness.ent_vendor_name")}
          <input name="vendor_name" maxLength={120} defaultValue={st.vendor_name} className={inputCls} /></label>
        <label className={labelCls}>{t("salesReadiness.ent_vendor_email")}
          <input name="vendor_support_email" type="email" maxLength={200} defaultValue={st.vendor_support_email} className={inputCls} dir="ltr" /></label>
        <label className={labelCls}>{t("salesReadiness.ent_vendor_phone")}
          <input name="vendor_support_phone" maxLength={60} defaultValue={st.vendor_support_phone} className={inputCls} dir="ltr" /></label>
        <label className={labelCls}>{t("salesReadiness.ent_contract_ref")}
          <input name="support_contract_ref" maxLength={80} defaultValue={st.support_contract_ref} className={inputCls} dir="ltr" /></label>
        <label className={labelCls}>{t("salesReadiness.ent_contract_expires")}
          <input name="support_contract_expires_at" type="date" defaultValue={st.support_contract_expires_at ?? ""} className={inputCls} /></label>
        <label className={labelCls}>{t("salesReadiness.ent_signing_fingerprint")}
          <input name="package_signing_key_fingerprint" maxLength={64} pattern="[0-9a-fA-F]{0,64}" defaultValue={st.package_signing_key_fingerprint} className={inputCls} dir="ltr" /></label>
        {reason}
        <button type="submit" className="btn self-end" disabled={saveSettings.isPending} aria-busy={saveSettings.isPending} data-testid="sales-ent-save-settings">{t("salesReadiness.ent_save_settings")}</button>
      </form>
      <MutationError mutation={saveSettings} testid="sales-ent-save-settings-error" />
      {st.enabled && ent && (
        <p className="text-sm" data-testid="sales-ent-state">
          {t("salesReadiness.ent_seats", { used: ent.seats_used, limit: ent.seat_limit ?? "—", remaining: ent.seats_remaining ?? "—" })}
          {" · "}{t("salesReadiness.ent_modules")}: {ent.modules.length ? ent.modules.join(", ") : t("salesReadiness.ent_all_modules")}
          {" · "}{ent.activation_mode}{ent.in_grace ? ` · ${t("salesReadiness.ent_in_grace")}` : ""}
          {" · "}{t("salesReadiness.ent_contracts", { count: ent.support_contracts.length })}
          {" · "}{t("salesReadiness.ent_packages", { count: ent.offline_packages.length })}
          {" · "}{t("salesReadiness.ent_diagnostics", { count: ent.diagnostics_packages.length })}
        </p>
      )}
      {st.enabled && (<>
        <p className="text-sm text-mute" data-testid="sales-ent-signed-only">{t("salesReadiness.prot_use_signed_import")}</p>
        <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => {
          const { values, form } = formValues(e);
          if (saveContract.isPending) return;
          saveContract.mutate({ reason: values.reason, record: {
            contract_ref: values.contract_ref, vendor_name: values.vendor_name, plan: values.plan as "standard" | "premium",
            support_email: values.support_email || null, support_phone: values.support_phone || null,
            support_hours: values.support_hours || null, starts_at: values.starts_at || null,
            expires_at: values.expires_at || null, included_modules: csv(values.included_modules),
            status: values.status as "active" | "expired" | "terminated",
          } }, { onSuccess: () => form.reset() });
        }}>
          <label className={labelCls}>{t("salesReadiness.ent_contract_ref")}
            <input name="contract_ref" required maxLength={80} className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.ent_vendor_name")}
            <input name="vendor_name" required maxLength={120} className={inputCls} /></label>
          <label className={labelCls}>{t("salesReadiness.plan")}
            <Select name="plan" className={inputCls} defaultValue="standard">
              <option value="standard">{t("salesReadiness.plan_standard")}</option>
              <option value="premium">{t("salesReadiness.plan_premium")}</option>
            </Select></label>
          <label className={labelCls}>{t("salesReadiness.ent_vendor_email")}
            <input name="support_email" type="email" maxLength={200} className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.ent_vendor_phone")}
            <input name="support_phone" maxLength={60} className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.business_hours")}
            <input name="support_hours" maxLength={200} className={inputCls} /></label>
          <label className={labelCls}>{t("salesReadiness.ent_starts_at")}
            <input name="starts_at" type="date" className={inputCls} /></label>
          <label className={labelCls}>{t("salesReadiness.ent_contract_expires")}
            <input name="expires_at" type="date" className={inputCls} /></label>
          <label className={labelCls}>{t("salesReadiness.ent_modules_csv")}
            <input name="included_modules" maxLength={500} className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.status")}
            <Select name="status" className={inputCls} defaultValue="active">
              <option value="active">{t("salesReadiness.st_active")}</option>
              <option value="expired">{t("salesReadiness.st_expired")}</option>
              <option value="terminated">{t("salesReadiness.ent_terminated")}</option>
            </Select></label>
          {reason}
          <button type="submit" className="btn self-end" disabled={saveContract.isPending} aria-busy={saveContract.isPending} data-testid="sales-ent-save-contract">{t("salesReadiness.ent_save_contract")}</button>
        </form>
        <MutationError mutation={saveContract} testid="sales-ent-save-contract-error" />
        <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => {
          const { values, form } = formValues(e);
          if (saveVendorTicket.isPending) return;
          saveVendorTicket.mutate({ reason: values.reason, record: {
            support_case_id: values.support_case_id, vendor_ticket_ref: values.vendor_ticket_ref || null,
            escalate: values.escalate === "on",
          } }, { onSuccess: () => form.reset() });
        }}>
          <label className={labelCls}>{t("salesReadiness.case_id")}
            <input name="support_case_id" required className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.ent_vendor_ticket")}
            <input name="vendor_ticket_ref" maxLength={120} className={inputCls} dir="ltr" /></label>
          {check("escalate", t("salesReadiness.ent_escalate"), false)}
          {reason}
          <button type="submit" className="btn self-end" disabled={saveVendorTicket.isPending} aria-busy={saveVendorTicket.isPending} data-testid="sales-ent-save-ticket">{t("salesReadiness.ent_save_ticket")}</button>
        </form>
        <MutationError mutation={saveVendorTicket} testid="sales-ent-save-ticket-error" />
        <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => {
          const { values, form } = formValues(e);
          if (saveDiagnostics.isPending) return;
          saveDiagnostics.mutate({ reason: values.reason, record: {
            package_ref: values.package_ref, manifest_fingerprint: values.manifest_fingerprint,
            includes: st.diagnostics_include, manifest: { note: values.note || "" },
            support_case_id: values.support_case_id || null,
          } }, { onSuccess: () => form.reset() });
        }}>
          <label className={labelCls}>{t("salesReadiness.ent_package_ref")}
            <input name="package_ref" required maxLength={80} className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.ent_manifest_fp")}
            <input name="manifest_fingerprint" required maxLength={64} pattern="[0-9a-fA-F]{64}" className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.case_id")}
            <input name="support_case_id" className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.detail")}
            <input name="note" maxLength={500} className={inputCls} /></label>
          {reason}
          <button type="submit" className="btn self-end" disabled={saveDiagnostics.isPending} aria-busy={saveDiagnostics.isPending} data-testid="sales-ent-save-diagnostics">{t("salesReadiness.ent_save_diagnostics")}</button>
        </form>
        <MutationError mutation={saveDiagnostics} testid="sales-ent-save-diagnostics-error" />
        <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => {
          const { values, form } = formValues(e);
          if (savePackage.isPending) return;
          savePackage.mutate({ reason: values.reason, record: {
            package_ref: values.package_ref, kind: values.kind as "install" | "upgrade" | "patch", from_version: values.from_version || null,
            to_version: values.to_version, manifest_fingerprint: values.manifest_fingerprint,
            signature_fingerprint: values.signature_fingerprint || null,
            signing_key_fingerprint: values.signing_key_fingerprint || st.package_signing_key_fingerprint || null,
            compatibility: { min_from_version: values.min_from_version || null, os: values.os || null,
              database: values.database || null, requires_backup: values.requires_backup === "on" },
            status: values.status as "recorded" | "verified" | "applied" | "rejected" | "rolled_back",
          } }, { onSuccess: () => form.reset() });
        }}>
          <label className={labelCls}>{t("salesReadiness.ent_package_ref")}
            <input name="package_ref" required maxLength={80} className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.kind")}
            <Select name="kind" className={inputCls} defaultValue="upgrade">
              <option value="install">{t("salesReadiness.ent_kind_install")}</option>
              <option value="upgrade">{t("salesReadiness.kind_upgrade")}</option>
              <option value="patch">{t("salesReadiness.ent_kind_patch")}</option>
            </Select></label>
          <label className={labelCls}>{t("salesReadiness.from_version")}
            <input name="from_version" maxLength={50} className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.to_version")}
            <input name="to_version" required maxLength={50} className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.ent_manifest_fp")}
            <input name="manifest_fingerprint" required maxLength={64} pattern="[0-9a-fA-F]{64}" className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.ent_signature_fp")}
            <input name="signature_fingerprint" maxLength={64} pattern="[0-9a-fA-F]{64}" className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.ent_signing_fingerprint")}
            <input name="signing_key_fingerprint" maxLength={64} pattern="[0-9a-fA-F]{64}" className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.ent_compat_min")}
            <input name="min_from_version" maxLength={50} className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.ent_compat_os")}
            <input name="os" maxLength={120} className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.ent_compat_db")}
            <input name="database" maxLength={120} className={inputCls} dir="ltr" /></label>
          {check("requires_backup", t("salesReadiness.ent_requires_backup"), true)}
          <label className={labelCls}>{t("salesReadiness.status")}
            <Select name="status" className={inputCls} defaultValue="recorded">
              <option value="recorded">{t("salesReadiness.ent_pkg_recorded")}</option>
              <option value="verified">{t("salesReadiness.ent_pkg_verified")}</option>
              <option value="applied">{t("salesReadiness.ent_pkg_applied")}</option>
              <option value="rejected">{t("salesReadiness.ent_pkg_rejected")}</option>
              <option value="rolled_back">{t("salesReadiness.st_rolled_back")}</option>
            </Select></label>
          {reason}
          <button type="submit" className="btn self-end" disabled={savePackage.isPending} aria-busy={savePackage.isPending} data-testid="sales-ent-save-package">{t("salesReadiness.ent_save_package")}</button>
        </form>
        <MutationError mutation={savePackage} testid="sales-ent-save-package-error" />
      </>)}
    </div>
  );
}

/** Signed-update trust (9967). Always shown, not gated by the entitlements switch: the database
 * guard refuses verified/applied packages without trusted signature fingerprints and refuses
 * downgrades, whatever the entitlements settings say. Only fingerprints are entered or shown. */
function UpdateTrustSection() {
  const { t } = useTranslation();
  const settingsQ = useSalesUpdateTrustSettings();
  const saveSettings = useSaveSalesUpdateTrustSettings();
  const st = settingsQ.data?.settings;
  if (!st) return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="sales-update-trust">
      <h3 className="font-semibold">{t("salesReadiness.trust_title")}</h3>
      {settingsQ.isError
        ? <QueryError query={settingsQ} testid="sales-update-trust-settings-error" />
        : <p className="text-sm text-mute" role="status">{t("common.loading")}</p>}
    </div>
  );
  const check = (name: string, label: string, checked: boolean) => (
    <label className="text-sm"><input type="checkbox" name={name} defaultChecked={checked} /> {label}</label>
  );
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="sales-update-trust">
      <h3 className="font-semibold">{t("salesReadiness.trust_title")}</h3>
      <p className="text-sm text-mute">{t("salesReadiness.trust_note")}</p>
      <QueryError query={settingsQ} testid="sales-update-trust-settings-error" />
      <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => {
        const { values } = formValues(e);
        if (saveSettings.isPending) return;
        saveSettings.mutate({ version: settingsQ.data?.version, reason: values.reason, settings: {
          require_signed_updates: values.require_signed_updates === "on",
          trusted_key_fingerprint: values.trusted_key_fingerprint,
          allow_downgrade: values.allow_downgrade === "on",
          notify_on_reject: values.notify_on_reject === "on",
          key_rotation_note: values.key_rotation_note,
        } });
      }}>
        {check("require_signed_updates", t("salesReadiness.trust_require_signed"), st.require_signed_updates)}
        {check("allow_downgrade", t("salesReadiness.trust_allow_downgrade"), st.allow_downgrade)}
        {check("notify_on_reject", t("salesReadiness.trust_notify_reject"), st.notify_on_reject)}
        <label className={labelCls}>{t("salesReadiness.trust_fingerprint")}
          <input name="trusted_key_fingerprint" maxLength={64} pattern="[0-9a-fA-F]{0,64}" defaultValue={st.trusted_key_fingerprint} className={inputCls} dir="ltr" /></label>
        <label className={labelCls}>{t("salesReadiness.trust_rotation_note")}
          <input name="key_rotation_note" maxLength={500} defaultValue={st.key_rotation_note} className={inputCls} /></label>
        <label className={labelCls}>{t("salesReadiness.reason")}
          <input name="reason" required minLength={3} maxLength={500} className={inputCls} placeholder={t("salesReadiness.reason_ph")} /></label>
        <button type="submit" className="btn self-end" disabled={saveSettings.isPending} aria-busy={saveSettings.isPending} data-testid="sales-update-trust-save">{t("salesReadiness.trust_save")}</button>
      </form>
      <MutationError mutation={saveSettings} testid="sales-update-trust-save-error" />
    </div>
  );
}


/** Protection (9968): vendor-signed license gates and the protection screen — installed version,
 * vendor/update key fingerprint, signed-license status, integrity status (manifest file when
 * present, else the settings field), full protection settings, signed-license import, and the
 * rejection/tamper log. Gates refuse only new use; there is no kill-key. */
function ProtectionSection() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "ar" ? "ar" : "en";
  const q = useSalesProtection();
  const settingsQ = useSalesProtectionSettings();
  const saveSettings = useSaveSalesProtectionSettings();
  const importLicense = useImportSignedLicense();
  const verifyLicense = useVerifySalesLicense();
  const [verifyResult, setVerifyResult] = useState("");
  const [importError, setImportError] = useState("");
  const st = settingsQ.data?.settings;
  const d = q.data;
  if (!st || !d) return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="sales-protection">
      <h3 className="font-semibold">{t("salesReadiness.prot_title")}</h3>
      <QueryError query={q} testid="sales-protection-error" />
      <QueryError query={settingsQ} testid="sales-protection-settings-error" />
      {!q.isError && !settingsQ.isError && <p className="text-sm text-mute" role="status">{t("common.loading")}</p>}
    </div>
  );
  const check = (name: string, label: string, checked: boolean) => (
    <label className="text-sm"><input type="checkbox" name={name} defaultChecked={checked} /> {label}</label>
  );
  const reason = (
    <label className={labelCls}>{t("salesReadiness.reason")}
      <input name="reason" required minLength={3} maxLength={500} className={inputCls} placeholder={t("salesReadiness.reason_ph")} />
    </label>
  );
  const lic = d.license;
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="sales-protection">
      <h3 className="font-semibold">{t("salesReadiness.prot_title")}</h3>
      <p className="text-sm text-mute">{t("salesReadiness.prot_note")}</p>
      <QueryError query={q} testid="sales-protection-error" />
      <QueryError query={settingsQ} testid="sales-protection-settings-error" />
      <div className="grid gap-1 text-sm" data-testid="sales-protection-status">
        <p>{t("salesReadiness.prot_installation_fingerprint")}: <span className="font-mono text-xs break-all" dir="ltr" data-testid="sales-protection-installation-fingerprint">{d.installation_fingerprint ?? "—"}</span></p>
        <p>{t("salesReadiness.prot_version")}: <span className="font-mono text-xs" data-testid="sales-protection-version">{d.installed_version ?? "—"}</span></p>
        <p>{t("salesReadiness.prot_key_fingerprint")}:{" "}
          {d.vendor_key_installed
            ? <span className="font-mono text-xs break-all" dir="ltr" data-testid="sales-protection-key-fingerprint">{d.vendor_key_fingerprint}</span>
            : <span data-testid="sales-protection-key-missing">{t("salesReadiness.prot_key_not_installed")}</span>}
        </p>
        {d.update_trust.trusted_key_fingerprint && (
          <p>{t("salesReadiness.prot_trusted_fingerprint")}: <span className="font-mono text-xs break-all" dir="ltr">{d.update_trust.trusted_key_fingerprint}</span></p>
        )}
        <p data-testid="sales-protection-license">
          {t("salesReadiness.prot_license_status")}: {t(`salesReadiness.prot_st_${lic.status}`, lic.status)}
          {" · "}{lic.signed ? t("salesReadiness.prot_signed") : t("salesReadiness.prot_unsigned")}
          {lic.license_id && <>{" · "}{t("salesReadiness.prot_license_id")}: <span dir="ltr">{lic.license_id}</span></>}
          {lic.issued_to && <>{" · "}{t("salesReadiness.prot_issued_to")}: {lic.issued_to}</>}
          {lic.edition && <>{" · "}{lic.edition}</>}
        </p>
        <p>
          {t("salesReadiness.prot_seats", { used: lic.seats_used, limit: lic.seat_limit ?? "—", remaining: lic.seats_remaining ?? "—" })}
          {" · "}{t("salesReadiness.prot_modules")}: {lic.modules.length ? lic.modules.join(", ") : t("salesReadiness.prot_all_modules")}
          {lic.expires_at && <>{" · "}{t("salesReadiness.prot_expires")}: {fmtDateTime(lic.expires_at, lang)}</>}
          {lic.grace_ends_at && <>{" · "}{t("salesReadiness.prot_grace_ends")}: {fmtDateTime(lic.grace_ends_at, lang)}</>}
        </p>
        {lic.warnings.length > 0 && (
          <p className="text-warnText" data-testid="sales-protection-warnings">
            {t("salesReadiness.prot_warnings")}: {lic.warnings.map((w) => t(`salesReadiness.prot_warn_${w}`, w)).join(" ")}
          </p>
        )}
        <p data-testid="sales-protection-integrity">
          {t("salesReadiness.prot_integrity")}: {t(`salesReadiness.prot_int_${d.integrity.status}`, d.integrity.status)}
          {" · "}{t("salesReadiness.prot_integrity_source")}: {t(`salesReadiness.prot_src_${d.integrity.source}`, d.integrity.source)}
          {d.integrity.checked_at && <>{" · "}{t("salesReadiness.prot_integrity_checked")}: {fmtDateTime(d.integrity.checked_at, lang)}</>}
          {d.integrity.detail && <>{" · "}{d.integrity.detail}</>}
        </p>
      </div>
      <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => {
        const { values } = formValues(e);
        if (saveSettings.isPending) return;
        saveSettings.mutate({ version: settingsQ.data?.version, reason: values.reason, settings: {
          enabled: values.enabled === "on", require_signed_license: values.require_signed_license === "on",
          enforce_seats: values.enforce_seats === "on", enforce_modules: values.enforce_modules === "on",
          enforce_expiry: values.enforce_expiry === "on",
          enforce_installation_binding: values.enforce_installation_binding === "on",
          require_installation_binding: values.require_installation_binding === "on", warn_days: Number(values.warn_days || 30),
          notify_on_reject: values.notify_on_reject === "on", notify_on_gate: values.notify_on_gate === "on",
          notify_on_import: values.notify_on_import === "on", notify_license_expiry: values.notify_license_expiry === "on",
          integrity_status: values.integrity_status as SalesProtectionSettings["integrity_status"], integrity_detail: values.integrity_detail,
          integrity_checked_at: st.integrity_checked_at,
        } });
      }}>
        {check("enabled", t("salesReadiness.prot_enabled"), st.enabled)}
        {check("require_signed_license", t("salesReadiness.prot_require_signed"), st.require_signed_license)}
        {check("enforce_seats", t("salesReadiness.prot_enforce_seats"), st.enforce_seats)}
        {check("enforce_modules", t("salesReadiness.prot_enforce_modules"), st.enforce_modules)}
        {check("enforce_expiry", t("salesReadiness.prot_enforce_expiry"), st.enforce_expiry)}
        {check("enforce_installation_binding", t("salesReadiness.prot_enforce_installation_binding"), (st as typeof st & { enforce_installation_binding?: boolean }).enforce_installation_binding ?? true)}
        {check("require_installation_binding", t("salesReadiness.prot_require_installation_binding"), (st as typeof st & { require_installation_binding?: boolean }).require_installation_binding ?? false)}
        {check("notify_on_reject", t("salesReadiness.prot_notify_reject"), st.notify_on_reject)}
        {check("notify_on_gate", t("salesReadiness.prot_notify_gate"), st.notify_on_gate)}
        {check("notify_on_import", t("salesReadiness.prot_notify_import"), st.notify_on_import)}
        {check("notify_license_expiry", t("salesReadiness.prot_notify_expiry"), st.notify_license_expiry)}
        <label className={labelCls}>{t("salesReadiness.prot_warn_days")}
          <input name="warn_days" type="number" min={0} max={365} defaultValue={st.warn_days} className={inputCls} /></label>
        <label className={labelCls}>{t("salesReadiness.prot_integrity_status_field")}
          <Select name="integrity_status" className={inputCls} defaultValue={st.integrity_status}>
            {["unknown", "ok", "mismatch", "not_configured"].map((v) => (
              <option key={v} value={v}>{t(`salesReadiness.prot_int_${v}`)}</option>
            ))}
          </Select></label>
        <label className={labelCls}>{t("salesReadiness.prot_integrity_detail")}
          <input name="integrity_detail" maxLength={1000} defaultValue={st.integrity_detail} className={inputCls} /></label>
        {reason}
        <button type="submit" className="btn self-end" disabled={saveSettings.isPending} aria-busy={saveSettings.isPending} data-testid="sales-protection-save">{t("salesReadiness.prot_save_settings")}</button>
      </form>
      <MutationError mutation={saveSettings} testid="sales-protection-save-error" />
      <form className="grid gap-2" onSubmit={(e) => {
        const { values, form } = formValues(e);
        if (importLicense.isPending) return;
        let document: Record<string, unknown>;
        try {
          document = JSON.parse(values.document) as Record<string, unknown>;
        } catch {
          setImportError(t("salesReadiness.prot_import_invalid_json"));
          return;
        }
        setImportError("");
        importLicense.mutate({ document: document as SalesImportSignedLicenseInput["document"], reason: values.reason }, { onSuccess: () => form.reset() });
      }}>
        <h4 className="font-semibold">{t("salesReadiness.prot_import_title")}</h4>
        <p className="text-sm text-mute">{t("salesReadiness.prot_import_note")}</p>
        <label className={labelCls}>{t("salesReadiness.prot_import_document")}
          <textarea name="document" required rows={6} className={inputCls} dir="ltr" data-testid="sales-protection-import-document" /></label>
        {importError && <p className="text-sm text-dangerText">{importError}</p>}
        {reason}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" disabled={verifyLicense.isPending} aria-busy={verifyLicense.isPending} data-testid="sales-protection-verify"
            onClick={(e) => {
              const form = e.currentTarget.closest("form");
              const text = form ? String(new FormData(form).get("document") ?? "") : "";
              let document: Record<string, unknown>;
              try { document = JSON.parse(text) as Record<string, unknown>; }
              catch { setImportError(t("salesReadiness.prot_import_invalid_json")); return; }
              setImportError("");
              verifyLicense.mutate({ document }, {
                onSuccess: (r) => setVerifyResult(r.document?.detail ?? ""),
                onError: (err) => setVerifyResult(errorDetail(err)),
              });
            }}>{t("salesReadiness.verify")}</button>
          <button type="submit" className="btn self-end" disabled={importLicense.isPending} aria-busy={importLicense.isPending} data-testid="sales-protection-import">{t("salesReadiness.prot_import")}</button>
        </div>
        {verifyResult && <p className="text-sm" role="status" data-testid="sales-protection-verify-result">{verifyResult}</p>}
      </form>
      <MutationError mutation={importLicense} testid="sales-protection-import-error" />
      <div data-testid="sales-protection-log">
        <h4 className="font-semibold">{t("salesReadiness.prot_log_title")}</h4>
        {d.events.length === 0
          ? <p className="text-sm text-mute">{t("salesReadiness.prot_log_empty")}</p>
          : (
            <ul className="space-y-1 text-sm">
              {d.events.map((ev) => (
                <li key={ev.id}>
                  {fmtDateTime(ev.created_at, lang)}{" · "}
                  {t(`salesReadiness.prot_ev_${ev.kind}`, ev.kind)}
                  {ev.fingerprint_prefix && <>{" · "}<span className="font-mono text-xs" dir="ltr">{ev.fingerprint_prefix}</span></>}
                  {ev.detail && <>{" · "}{ev.detail}</>}
                </li>
              ))}
            </ul>
          )}
      </div>
    </div>
  );
}

export function SalesReadinessSettings() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "ar" ? "ar" : "en";
  const q = useSalesReadinessStatus();
  const reload = useSalesReadinessReload();
  const runsQ = useSalesInstallerRuns();
  const backupsQ = useSalesBackups();
  const auditQ = useSalesAuditExports();
  const slaQ = useSalesSla();
  const casesQ = useSalesCases();
  const [lastExport, setLastExport] = useState<SalesReadinessAuditExportResult | null>(null);
  const [drillBackupId, setDrillBackupId] = useState("");
  const [restoreBackupId, setRestoreBackupId] = useState("");
  const [verifyExportId, setVerifyExportId] = useState("");
  const [caseId, setCaseId] = useState("");
  const [slaPlan, setSlaPlan] = useState("standard");
  const recordRun = useRecordSalesRun();
  const activate = useActivateSalesLicense();
  const verifyKey = useVerifySalesLicense();
  const [keyVerifyResult, setKeyVerifyResult] = useState("");
  const expiryJobQ = useSalesLicenseExpiryJob();
  const setExpiryJob = useSetSalesLicenseExpiryJob();
  const vendorKeyQ = useLicenseKey();
  const testVendorKey = useTestLicenseKey();
  const saveVendorKey = useSaveLicenseKey();
  const importSigned = useImportSignedLicense();
  const verifySetup = useVerifySalesLicense();
  const [setupLicenseResult, setSetupLicenseResult] = useState("");
  const revoke = useRevokeSalesLicense();
  const recordStep = useRecordSalesSetupStep();
  const complete = useCompleteSalesSetup();
  const recordBackup = useRecordSalesBackup();
  const recordDrill = useRecordSalesBackupDrill(drillBackupId);
  const requestRestore = useRequestSalesBackupRestore(restoreBackupId);
  const exportAudit = useExportSalesAudit();
  const verifyExport = useVerifySalesAuditExport(verifyExportId);
  const seal = useSealSalesAudit();
  const saveSla = useSaveSalesSla(slaPlan);
  const openCase = useOpenSalesCase();
  const setCaseStatus = useSetSalesCaseStatus(caseId);

  if (!q.data) return <QueryFallback queries={[q]} testid="sales-readiness-loading" />;
  const s = q.data;
  const refresh = () => {
    void reload();
  };
  const anyFetching = [q, runsQ, backupsQ, auditQ, slaQ, casesQ].some((x) => x.isFetching);
  const chip = (value: string) => (
    <span className={`chip ${TONE[value] ?? "bg-card2 text-mute"}`}>{t(`salesReadiness.st_${value}`, value)}</span>
  );
  const reasonField = (name = "reason") => (
    <label className={labelCls}>
      {t("salesReadiness.reason")}
      <input name={name} required minLength={3} maxLength={500} className={inputCls} placeholder={t("salesReadiness.reason_ph")} />
    </label>
  );

  return (
    <section className="card space-y-4 p-4" data-testid="page-sales-readiness">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-bold">{t("salesReadiness.title")}</h2>
          <p className="text-sm text-mute">{t("salesReadiness.note")}</p>
        </div>
        <button type="button" className="btn gap-1" data-testid="sales-refresh" aria-label={t("salesReadiness.refresh")} disabled={anyFetching} aria-busy={anyFetching} onClick={refresh}>
          <RefreshCw size={15} aria-hidden />
          {t("salesReadiness.refresh")}
        </button>
      </div>

      <QueryError query={q} testid="sales-status-error" />

      <div className="space-y-3 rounded-md border border-line p-3" data-testid="sales-installation">
        <h3 className="font-semibold">{t("salesReadiness.install_title")}</h3>
        <p className="text-sm">
          {t("salesReadiness.installed_version")}{" "}
          <span className="font-mono text-xs" data-testid="sales-version">{s.installation.installed_version}</span>
          {" · "}
          {fmtDateTime(s.installation.installed_at, lang)}
          {" · "}
          {t("salesReadiness.runs", { count: s.installation.runs })}
        </p>
        <p className="text-sm text-mute">
          {t("salesReadiness.install_note", {
            upgrade: s.installation.upgrade_script,
            rollback: s.installation.rollback_script,
            backup: s.installation.pre_update_backup_script,
          })}
        </p>
        {s.installation.last_run && (
          <p className="text-sm" data-testid="sales-last-run">
            {s.installation.last_run.kind} {s.installation.last_run.from_version} → {s.installation.last_run.to_version}{" "}
            {chip(s.installation.last_run.status)}
          </p>
        )}
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            if (recordRun.isPending) return;
            recordRun.mutate(
              {
                kind: values.kind === "rollback" ? "rollback" : "upgrade",
                from_version: values.from_version,
                to_version: values.to_version,
                status: values.status as "ok" | "failed" | "rolled_back",
                backup_ref: values.backup_ref || undefined,
                reason: values.reason,
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("salesReadiness.kind")}
            <Select name="kind" className={inputCls} defaultValue="upgrade">
              <option value="upgrade">{t("salesReadiness.kind_upgrade")}</option>
              <option value="rollback">{t("salesReadiness.kind_rollback")}</option>
            </Select>
          </label>
          <label className={labelCls}>{t("salesReadiness.from_version")}<input name="from_version" required maxLength={50} className={inputCls} /></label>
          <label className={labelCls}>{t("salesReadiness.to_version")}<input name="to_version" required maxLength={50} className={inputCls} /></label>
          <label className={labelCls}>{t("salesReadiness.status")}
            <Select name="status" className={inputCls} defaultValue="ok">
              <option value="ok">{t("salesReadiness.st_ok")}</option>
              <option value="failed">{t("salesReadiness.st_failed")}</option>
              <option value="rolled_back">{t("salesReadiness.st_rolled_back")}</option>
            </Select>
          </label>
          <label className={labelCls}>{t("salesReadiness.backup_ref")}<input name="backup_ref" maxLength={500} className={inputCls} /></label>
          {reasonField()}
          <button type="submit" className="btn self-end" disabled={recordRun.isPending} aria-busy={recordRun.isPending} data-testid="sales-record-run">{t("salesReadiness.record_run")}</button>
        </form>
        <MutationError mutation={recordRun} testid="sales-record-run-error" />
        <QueryError query={runsQ} testid="sales-runs-error" />
        {runsQ.data && runsQ.data.length > 0 && (
          <ul className="space-y-1 text-sm">
            {runsQ.data.slice(0, 5).map((r) => (
              <li key={r.id} data-testid={`sales-run-${r.id}`}>
                {r.kind} {r.from_version} → {r.to_version} {chip(r.status)} · {fmtDateTime(r.recorded_at, lang)}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-3 rounded-md border border-line p-3" data-testid="sales-license">
        <h3 className="font-semibold">{t("salesReadiness.license_title")}</h3>
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span data-testid="sales-license-status">{chip(s.license.status)}</span>
          {s.license.issued_to && <span>{s.license.issued_to}</span>}
          {s.license.expires_at && <span>{fmtDateTime(s.license.expires_at, lang)}</span>}
          {s.license.fingerprint_prefix && (
            <span className="font-mono text-xs" dir="ltr">{s.license.fingerprint_prefix}…</span>
          )}
        </p>
        <p className="text-sm text-mute">{t("salesReadiness.license_note")}</p>
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            if (activate.isPending) return;
            activate.mutate(
              {
                key: values.key,
                issued_to: values.issued_to,
                expires_at: values.expires_at || null,
                reason: values.reason,
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("salesReadiness.key")}<input name="key" type="password" autoComplete="off" required className={inputCls} placeholder={t("salesReadiness.key_ph")} dir="ltr" data-testid="sales-license-key" /></label>
          <label className={labelCls}>{t("salesReadiness.issued_to")}<input name="issued_to" required maxLength={200} className={inputCls} /></label>
          <label className={labelCls}>{t("salesReadiness.expires_at")}<input name="expires_at" type="datetime-local" className={inputCls} /></label>
          {reasonField()}
          <div className="flex flex-wrap gap-2 self-end">
            <button type="button" className="btn" disabled={verifyKey.isPending} aria-busy={verifyKey.isPending} data-testid="sales-license-verify"
              onClick={(e) => {
                const form = e.currentTarget.closest("form");
                const key = form ? String(new FormData(form).get("key") ?? "") : "";
                if (!key) return;
                verifyKey.mutate({ key }, {
                  onSuccess: (r) => setKeyVerifyResult(r.key?.detail ?? ""),
                  onError: (err) => setKeyVerifyResult(errorDetail(err)),
                });
              }}>{t("salesReadiness.verify")}</button>
            <button type="submit" className="btn" disabled={activate.isPending} aria-busy={activate.isPending} data-testid="sales-activate">{t("salesReadiness.activate")}</button>
          </div>
        </form>
        {keyVerifyResult && <p className="text-sm" role="status" data-testid="sales-license-verify-result">{keyVerifyResult}</p>}
        <MutationError mutation={activate} testid="sales-activate-error" />
        <form className="grid gap-2 sm:grid-cols-2" data-testid="sales-license-expiry-job" onSubmit={(e) => {
          const { values, form } = formValues(e);
          if (setExpiryJob.isPending) return;
          setExpiryJob.mutate({ enabled: values.enabled === "on", reason: values.reason }, { onSuccess: () => form.reset() });
        }}>
          <label className="text-sm">
            <input type="checkbox" name="enabled" defaultChecked={expiryJobQ.data?.enabled === true} key={String(expiryJobQ.data?.enabled)} data-testid="sales-license-expiry-enabled" />{" "}
            {t("salesReadiness.expiry_job")}
          </label>
          {reasonField()}
          <button type="submit" className="btn self-end" disabled={setExpiryJob.isPending} aria-busy={setExpiryJob.isPending} data-testid="sales-license-expiry-save">{t("salesReadiness.expiry_job_save")}</button>
        </form>
        <MutationError mutation={setExpiryJob} testid="sales-license-expiry-error" />
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            if (revoke.isPending) return;
            revoke.mutate({ reason: values.reason }, { onSuccess: () => form.reset() });
          }}
        >
          {reasonField()}
          <button type="submit" className="btn self-end" disabled={revoke.isPending} aria-busy={revoke.isPending} data-testid="sales-revoke">{t("salesReadiness.revoke")}</button>
        </form>
        <MutationError mutation={revoke} testid="sales-revoke-error" />
        <p className="text-xs text-mute">{t("salesReadiness.revoke_note")}</p>
      </div>

      <div className="space-y-3 rounded-md border border-line p-3" data-testid="sales-setup">
        <h3 className="font-semibold">{t("salesReadiness.setup_title")}</h3>
        <p className="text-sm text-mute">{t("salesReadiness.setup_note")}</p>
        <ul className="space-y-1 text-sm">
          {s.setup.steps.map((st) => (
            <li key={st.step} className="flex flex-wrap items-center gap-2" data-testid={`sales-setup-step-${st.step}`}>
              <span className="font-semibold">{t(`salesReadiness.step_${st.step}`)}</span>
              {chip(st.status)}
              {st.choice && <span className="text-mute">{st.choice}</span>}
            </li>
          ))}
        </ul>
        <p className="text-sm">
          {s.setup.required_done ? t("salesReadiness.required_done") : t("salesReadiness.required_missing")}
          {s.setup.completed_at && <> · {fmtDateTime(s.setup.completed_at, lang)}</>}
        </p>
        <p className="text-xs text-mute">{t("salesReadiness.project_limit_note")}</p>
        <form className="grid gap-2" data-testid="sales-setup-license" onSubmit={(e) => {
          const { values, form } = formValues(e);
          void (async () => {
            try {
              let document: Record<string, unknown>;
              try { document = JSON.parse(values.document) as Record<string, unknown>; }
              catch { setSetupLicenseResult(t("salesReadiness.prot_import_invalid_json")); return; }
              if (values.vendor_key_pem.trim()) {
                const tested = await testVendorKey.mutateAsync({ public_key_pem: values.vendor_key_pem });
                if (!tested.ok) { setSetupLicenseResult(tested.detail); return; }
                await saveVendorKey.mutateAsync({ enabled: true, public_key_pem: values.vendor_key_pem,
                  confirm_replace: values.confirm_replace === "on", reason: values.reason,
                  version: vendorKeyQ.data?.version ?? 0 });
              }
              const verified = await verifySetup.mutateAsync({ document });
              if (!verified.document?.ok) { setSetupLicenseResult(verified.document?.detail ?? ""); return; }
              const imported = await importSigned.mutateAsync({
                document: document as SalesImportSignedLicenseInput["document"], reason: values.reason });
              await recordStep.mutateAsync({ step: "license", status: "done", choice: "signed",
                detail: imported.license.license_id ?? verified.document.license_id ?? undefined, reason: values.reason });
              setSetupLicenseResult(verified.document.detail);
              form.reset();
            } catch (err) {
              setSetupLicenseResult(errorDetail(err));
            }
          })();
        }}>
          <h4 className="font-semibold">{t("salesReadiness.setup_license_title")}</h4>
          <p className="text-sm text-mute">{t("salesReadiness.setup_license_note")}</p>
          <label className={labelCls}>{t("salesReadiness.setup_vendor_key")}
            <textarea name="vendor_key_pem" rows={3} className={inputCls} dir="ltr" autoComplete="off" data-testid="sales-setup-vendor-key" /></label>
          <label className={labelCls}>{t("salesReadiness.prot_import_document")}
            <textarea name="document" required rows={5} className={inputCls} dir="ltr" data-testid="sales-setup-license-document" /></label>
          <label className="text-sm"><input type="checkbox" name="confirm_replace" /> {t("salesReadiness.setup_confirm_replace")}</label>
          {reasonField()}
          <button type="submit" className="btn self-end" data-testid="sales-setup-license-activate"
            disabled={testVendorKey.isPending || saveVendorKey.isPending || verifySetup.isPending || importSigned.isPending || recordStep.isPending}>
            {t("salesReadiness.setup_license_activate")}</button>
          {setupLicenseResult && <p className="text-sm" role="status" data-testid="sales-setup-license-result">{setupLicenseResult}</p>}
        </form>
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            if (recordStep.isPending) return;
            recordStep.mutate(
              {
                step: values.step as "domain" | "branding" | "identity" | "mfa" | "license" | "backup",
                status: values.status as "pending" | "done" | "skipped",
                choice: values.choice || undefined,
                detail: values.detail || undefined,
                reason: values.reason,
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("salesReadiness.step")}
            <Select name="step" className={inputCls} defaultValue="domain">
              {(["domain", "branding", "identity", "mfa", "license", "backup"] as const).map((k) => (
                <option key={k} value={k}>{t(`salesReadiness.step_${k}`)}</option>
              ))}
            </Select>
          </label>
          <label className={labelCls}>{t("salesReadiness.status")}
            <Select name="status" className={inputCls} defaultValue="done">
              <option value="done">{t("salesReadiness.st_done")}</option>
              <option value="pending">{t("salesReadiness.st_pending")}</option>
              <option value="skipped">{t("salesReadiness.st_skipped")}</option>
            </Select>
          </label>
          <label className={labelCls}>{t("salesReadiness.choice")}<input name="choice" maxLength={200} className={inputCls} /></label>
          <label className={labelCls}>{t("salesReadiness.detail")}<input name="detail" maxLength={1000} className={inputCls} /></label>
          {reasonField()}
          <button type="submit" className="btn self-end" disabled={recordStep.isPending} aria-busy={recordStep.isPending} data-testid="sales-record-step">{t("salesReadiness.record_step")}</button>
        </form>
        <MutationError mutation={recordStep} testid="sales-record-step-error" />
        <form
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            if (complete.isPending) return;
            complete.mutate({ reason: values.reason }, { onSuccess: () => form.reset() });
          }}
        >
          <div className="grid gap-2 sm:grid-cols-2">
            {reasonField()}
            <button type="submit" className="btn self-end" disabled={complete.isPending} aria-busy={complete.isPending} data-testid="sales-complete-setup">{t("salesReadiness.complete")}</button>
          </div>
        </form>
        <MutationError mutation={complete} testid="sales-complete-setup-error" />
      </div>

      <div className="space-y-3 rounded-md border border-line p-3" data-testid="sales-backups">
        <h3 className="font-semibold">{t("salesReadiness.backups_title")}</h3>
        <p className="text-sm" data-testid="sales-backup-last">
          {s.backups.last_success
            ? `${t("salesReadiness.last_success")}: ${fmtDateTime(s.backups.last_success.at, lang)} — ${s.backups.last_success.mode}/${s.backups.last_success.type}`
            : t("salesReadiness.last_success_never")}
        </p>
        <p className="text-sm text-mute">
          {t("salesReadiness.retention", { count: s.backups.retention_days })} ·{" "}
          {t("salesReadiness.runs_count", { count: s.backups.runs })} ·{" "}
          {t("salesReadiness.drills_count", { count: s.backups.drills })} ·{" "}
          {t("salesReadiness.restores_count", { count: s.backups.restores })}
        </p>
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            if (recordBackup.isPending) return;
            recordBackup.mutate(
              {
                kind: values.kind === "incremental" ? "incremental" : "full",
                location: values.location,
                size_bytes: values.size_bytes ? Number(values.size_bytes) : null,
                checksum: values.checksum || null,
                status: values.status as "ok" | "failed" | "running",
                reason: values.reason,
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("salesReadiness.kind")}
            <Select name="kind" className={inputCls} defaultValue="full">
              <option value="full">{t("salesReadiness.kind_full")}</option>
              <option value="incremental">{t("salesReadiness.kind_incremental")}</option>
            </Select>
          </label>
          <label className={labelCls}>{t("salesReadiness.location")}<input name="location" required maxLength={500} className={inputCls} /></label>
          <label className={labelCls}>{t("salesReadiness.size_bytes")}<input name="size_bytes" type="number" min={0} className={inputCls} /></label>
          <label className={labelCls}>{t("salesReadiness.checksum")}<input name="checksum" maxLength={64} className={inputCls} dir="ltr" /></label>
          <label className={labelCls}>{t("salesReadiness.status")}
            <Select name="status" className={inputCls} defaultValue="ok">
              <option value="ok">{t("salesReadiness.st_ok")}</option>
              <option value="failed">{t("salesReadiness.st_failed")}</option>
              <option value="running">{t("salesReadiness.st_running")}</option>
            </Select>
          </label>
          {reasonField()}
          <button type="submit" className="btn self-end" disabled={recordBackup.isPending} aria-busy={recordBackup.isPending} data-testid="sales-record-backup">{t("salesReadiness.record_backup")}</button>
        </form>
        <MutationError mutation={recordBackup} testid="sales-record-backup-error" />
        <QueryError query={backupsQ} testid="sales-backups-error" />
        {backupsQ.data && backupsQ.data.runs.length > 0 && (
          <ul className="space-y-1 text-sm">
            {backupsQ.data.runs.slice(0, 5).map((b) => (
              <li key={b.id} data-testid={`sales-backup-${b.id}`}>
                {b.kind} · {b.location} {chip(b.status)} · {fmtDateTime(b.recorded_at, lang)}
              </li>
            ))}
          </ul>
        )}
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            if (recordDrill.isPending) return;
            recordDrill.mutate({ result: values.result as "ok" | "failed", note: values.note || undefined, reason: values.reason }, { onSuccess: () => form.reset() });
          }}
        >
          <label className={labelCls}>{t("salesReadiness.backup_id")}
            <input value={drillBackupId} onChange={(e) => setDrillBackupId(e.target.value)} required className={inputCls} dir="ltr" />
          </label>
          <label className={labelCls}>{t("salesReadiness.result")}
            <Select name="result" className={inputCls} defaultValue="ok">
              <option value="ok">{t("salesReadiness.st_ok")}</option>
              <option value="failed">{t("salesReadiness.st_failed")}</option>
            </Select>
          </label>
          <label className={labelCls}>{t("salesReadiness.detail")}<input name="note" maxLength={1000} className={inputCls} /></label>
          {reasonField()}
          <button type="submit" className="btn self-end" disabled={recordDrill.isPending} aria-busy={recordDrill.isPending} data-testid="sales-record-drill">{t("salesReadiness.drill")}</button>
        </form>
        <MutationError mutation={recordDrill} testid="sales-record-drill-error" />
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            if (requestRestore.isPending) return;
            requestRestore.mutate({ reason: values.reason }, { onSuccess: () => form.reset() });
          }}
        >
          <label className={labelCls}>{t("salesReadiness.backup_id")}
            <input value={restoreBackupId} onChange={(e) => setRestoreBackupId(e.target.value)} required className={inputCls} dir="ltr" />
          </label>
          {reasonField()}
          <button type="submit" className="btn self-end" disabled={requestRestore.isPending} aria-busy={requestRestore.isPending} data-testid="sales-request-restore">{t("salesReadiness.restore_request")}</button>
        </form>
        <MutationError mutation={requestRestore} testid="sales-request-restore-error" />
        <p className="text-xs text-mute">{t("salesReadiness.restore_note")}</p>
      </div>

      <div className="space-y-3 rounded-md border border-line p-3" data-testid="sales-audit">
        <h3 className="font-semibold">{t("salesReadiness.audit_title")}</h3>
        <p className="text-sm text-mute">{t("salesReadiness.audit_note")}</p>
        <p className="text-sm">
          {t("salesReadiness.exports_count", { count: s.audit.exports })} · {t("salesReadiness.seals_count", { count: s.audit.seals })}
        </p>
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            if (exportAudit.isPending) return;
            exportAudit.mutate(
              {
                since: new Date(values.since).toISOString(),
                until: new Date(values.until).toISOString(),
                format: values.format === "csv" ? "csv" : "json",
                reason: values.reason,
              },
              {
                onSuccess: (r) => {
                  setLastExport(r);
                  form.reset();
                },
              },
            );
          }}
        >
          <label className={labelCls}>{t("salesReadiness.since")}<input name="since" type="datetime-local" required className={inputCls} /></label>
          <label className={labelCls}>{t("salesReadiness.until")}<input name="until" type="datetime-local" required className={inputCls} /></label>
          <label className={labelCls}>{t("salesReadiness.format")}
            <Select name="format" className={inputCls} defaultValue="json">
              <option value="json">JSON</option>
              <option value="csv">CSV</option>
            </Select>
          </label>
          {reasonField()}
          <button type="submit" className="btn self-end" disabled={exportAudit.isPending} aria-busy={exportAudit.isPending} data-testid="sales-export">{t("salesReadiness.export")}</button>
        </form>
        <MutationError mutation={exportAudit} testid="sales-export-error" />
        {lastExport && (
          <div className="rounded-md bg-card2 p-3 text-sm" data-testid="sales-last-export">
            <p>{t("salesReadiness.rows", { count: lastExport.row_count })} · <span className="font-mono text-xs" dir="ltr">{lastExport.sha256}</span></p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn px-2 py-1 text-xs" onClick={() => download(`audit-export-${lastExport.export_id}.json`, JSON.stringify(lastExport.rows, null, 2), "application/json")}>
                {t("salesReadiness.download_json")}
              </button>
              <button type="button" className="btn px-2 py-1 text-xs" onClick={() => download(`audit-export-${lastExport.export_id}.csv`, toCsv(lastExport.rows), "text/csv")}>
                {t("salesReadiness.download_csv")}
              </button>
            </div>
          </div>
        )}
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            if (verifyExport.isPending) return;
            verifyExport.mutate({ reason: values.reason }, { onSuccess: () => form.reset() });
          }}
        >
          <label className={labelCls}>{t("salesReadiness.export_id")}
            <input value={verifyExportId} onChange={(e) => setVerifyExportId(e.target.value)} required className={inputCls} dir="ltr" />
          </label>
          {reasonField()}
          <button type="submit" className="btn self-end" disabled={verifyExport.isPending} aria-busy={verifyExport.isPending} data-testid="sales-verify-export">{t("salesReadiness.verify")}</button>
        </form>
        <MutationError mutation={verifyExport} testid="sales-verify-export-error" />
        {verifyExport.data && (
          <p className="text-sm" data-testid="sales-verify-result">
            {verifyExport.data.matches ? t("salesReadiness.matches") : t("salesReadiness.mismatch")}
          </p>
        )}
        <form
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            if (seal.isPending) return;
            seal.mutate({ reason: values.reason }, { onSuccess: () => form.reset() });
          }}
        >
          <div className="grid gap-2 sm:grid-cols-2">
            {reasonField()}
            <button type="submit" className="btn self-end" disabled={seal.isPending} aria-busy={seal.isPending} data-testid="sales-seal">{t("salesReadiness.seal")}</button>
          </div>
        </form>
        <MutationError mutation={seal} testid="sales-seal-error" />
        <QueryError query={auditQ} testid="sales-audit-error" />
        {auditQ.data && auditQ.data.exports.length > 0 && (
          <ul className="space-y-1 text-sm">
            {auditQ.data.exports.slice(0, 5).map((x) => (
              <li key={x.id} data-testid={`sales-export-${x.id}`}>
                {fmtDateTime(x.since, lang)} → {fmtDateTime(x.until, lang)} · {x.row_count} · <span className="font-mono text-xs" dir="ltr">{x.sha256.slice(0, 8)}…</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-3 rounded-md border border-line p-3" data-testid="sales-support">
        <h3 className="font-semibold">{t("salesReadiness.support_title")}</h3>
        <p className="text-sm text-mute">{t("salesReadiness.support_note")}</p>
        <QueryError query={slaQ} testid="sales-sla-error" />
        {slaQ.data && (
          <div className="space-y-2">
            {slaQ.data.policies.map((p) => (
              <div key={p.plan} className="rounded-md bg-card2 p-3 text-sm" data-testid={`sales-sla-${p.plan}`}>
                <p className="font-semibold">
                  {t(`salesReadiness.plan_${p.plan}`)}
                  {slaQ.data.default_plan === p.plan && <> · {t("salesReadiness.default_plan")}</>}
                </p>
                <p>{t("salesReadiness.response_hours")}: {p.response_hours_critical}/{p.response_hours_high}/{p.response_hours_medium}/{p.response_hours_low}</p>
                <p>{t("salesReadiness.resolution_hours")}: {p.resolution_hours_critical}/{p.resolution_hours_high}/{p.resolution_hours_medium}/{p.resolution_hours_low}</p>
                <p>{p.business_hours} · {p.channels.join(", ")}</p>
              </div>
            ))}
          </div>
        )}
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            if (saveSla.isPending) return;
            const hours = (prefix: string) => ({
              critical: Number(values[`${prefix}_critical`]),
              high: Number(values[`${prefix}_high`]),
              medium: Number(values[`${prefix}_medium`]),
              low: Number(values[`${prefix}_low`]),
            });
            saveSla.mutate(
              {
                response_hours: hours("response"),
                resolution_hours: hours("resolution"),
                business_hours: values.business_hours,
                channels: (["in_app", "email", "phone"] as const).filter((c) => values[`channel_${c}`] === "on"),
                is_default: values.is_default === "on",
                reason: values.reason,
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("salesReadiness.plan")}
            <Select value={slaPlan} onChange={(e) => setSlaPlan(e.target.value)} className={inputCls}>
              <option value="standard">{t("salesReadiness.plan_standard")}</option>
              <option value="premium">{t("salesReadiness.plan_premium")}</option>
            </Select>
          </label>
          <label className={labelCls}>{t("salesReadiness.business_hours")}<input name="business_hours" required maxLength={200} className={inputCls} /></label>
          {(["critical", "high", "medium", "low"] as const).map((sev) => (
            <div key={sev} className="grid grid-cols-2 gap-2">
              <label className={labelCls}>{t("salesReadiness.response_hours")} ({t(`salesReadiness.sev_${sev}`)})
                <input name={`response_${sev}`} type="number" min={1} max={720} required className={inputCls} />
              </label>
              <label className={labelCls}>{t("salesReadiness.resolution_hours")} ({t(`salesReadiness.sev_${sev}`)})
                <input name={`resolution_${sev}`} type="number" min={1} max={720} required className={inputCls} />
              </label>
            </div>
          ))}
          <div>
            <p className={labelCls}>{t("salesReadiness.channels")}</p>
            {(["in_app", "email", "phone"] as const).map((c) => (
              <label key={c} className="me-3 text-sm"><input type="checkbox" name={`channel_${c}`} /> {c}</label>
            ))}
          </div>
          <label className="text-sm"><input type="checkbox" name="is_default" /> {t("salesReadiness.is_default")}</label>
          {reasonField()}
          <button type="submit" className="btn self-end" disabled={saveSla.isPending} aria-busy={saveSla.isPending} data-testid="sales-save-sla">{t("salesReadiness.save_sla")}</button>
        </form>
        <MutationError mutation={saveSla} testid="sales-save-sla-error" />
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            if (openCase.isPending) return;
            openCase.mutate(
              {
                title: values.title,
                severity: values.severity as "critical" | "high" | "medium" | "low",
                description: values.description || undefined,
                reason: values.reason,
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("salesReadiness.case_title")}<input name="title" required maxLength={200} className={inputCls} /></label>
          <label className={labelCls}>{t("salesReadiness.severity")}
            <Select name="severity" className={inputCls} defaultValue="medium">
              {(["critical", "high", "medium", "low"] as const).map((k) => (
                <option key={k} value={k}>{t(`salesReadiness.sev_${k}`)}</option>
              ))}
            </Select>
          </label>
          <label className={labelCls}>{t("salesReadiness.description")}<input name="description" maxLength={2000} className={inputCls} /></label>
          {reasonField()}
          <button type="submit" className="btn self-end" disabled={openCase.isPending} aria-busy={openCase.isPending} data-testid="sales-open-case">{t("salesReadiness.open_case")}</button>
        </form>
        <MutationError mutation={openCase} testid="sales-open-case-error" />
        <QueryError query={casesQ} testid="sales-cases-error" />
        {casesQ.data && casesQ.data.length > 0 && (
          <ul className="space-y-1 text-sm">
            {casesQ.data.slice(0, 5).map((c) => (
              <li key={c.id} data-testid={`sales-case-${c.id}`}>
                {c.title} {chip(c.status)} · {t(`salesReadiness.sev_${c.severity}`)}
                {c.breached && <> {chip("breached")}</>}
              </li>
            ))}
          </ul>
        )}
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            const { values, form } = formValues(e);
            if (setCaseStatus.isPending) return;
            setCaseStatus.mutate(
              {
                status: values.status as "open" | "in_progress" | "waiting" | "resolved" | "closed",
                note: values.note || undefined,
                reason: values.reason,
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className={labelCls}>{t("salesReadiness.case_id")}
            <input value={caseId} onChange={(e) => setCaseId(e.target.value)} required className={inputCls} dir="ltr" />
          </label>
          <label className={labelCls}>{t("salesReadiness.status")}
            <Select name="status" className={inputCls} defaultValue="in_progress">
              {(["open", "in_progress", "waiting", "resolved", "closed"] as const).map((k) => (
                <option key={k} value={k}>{t(`salesReadiness.st_${k}`)}</option>
              ))}
            </Select>
          </label>
          <label className={labelCls}>{t("salesReadiness.detail")}<input name="note" maxLength={1000} className={inputCls} /></label>
          {reasonField()}
          <button type="submit" className="btn self-end" disabled={setCaseStatus.isPending} aria-busy={setCaseStatus.isPending} data-testid="sales-set-case-status">{t("salesReadiness.set_status")}</button>
        </form>
        <MutationError mutation={setCaseStatus} testid="sales-set-case-status-error" />
      </div>
      <ProtectionSection />
      <EntitlementsSection />
      <UpdateTrustSection />
    </section>
  );
}
