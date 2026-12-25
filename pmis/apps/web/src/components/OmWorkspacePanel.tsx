import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import {
  nextOmStage,
  OM_STAGES,
  useOmLifecycleTransition,
  useOmWorkspace,
  type OmLifecycleTransitionInput,
} from "@/api/omWorkspace";
import { ShareDashboardButton } from "@/components/DashboardShare";
import { LoadingSkeleton } from "@/components/States";
import { useToast } from "@/components/Toast";
import { Select } from "@/components/ui/Select";

const REGISTER_KEYS = [
  "readiness_handover",
  "acceptance_tests",
  "warranty_dlp",
  "issues",
  "corrective_work_orders",
] as const;

/**
 * The O&M dashboard inside the Dashboard engine (999744-999746, ?workspace=om; #4478/#4479 folded into #4476):
 * live lifecycle and register counts from GET /dashboard/om-workspace,
 * customer links over the existing portal / share links / Site Hub, the
 * hard Ask posture (can_execute=false, external blocked), the settings
 * link only when the caller's permission shows it, and one lifecycle
 * advance form. No parallel surface and no hand-written numbers.
 */
export function OmWorkspacePanel() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [sp] = useSearchParams();
  const q = useOmWorkspace();
  const move = useOmLifecycleTransition();
  const sites = useMemo(() => q.data?.dashboard.sites ?? [], [q.data]);
  const [siteId, setSiteId] = useState("");
  const [reason, setReason] = useState("");
  const [spareStatus, setSpareStatus] = useState<"available" | "reserved" | "missing">("available");
  const [spareRef, setSpareRef] = useState("");
  const [faultRef, setFaultRef] = useState("");
  const [customerSiteRef, setCustomerSiteRef] = useState("");
  const [subWoRef, setSubWoRef] = useState("");
  const [evidenceRef, setEvidenceRef] = useState("");
  const [retention, setRetention] = useState("");

  if (q.isLoading) return <LoadingSkeleton variant="cards" testid="om-workspace-loading" />;
  if (q.isError || !q.data) {
    return (
      <section className="card space-y-2 p-4" data-testid="om-workspace-error">
        <h2 className="text-lg font-semibold">{t("workspace.om_title")}</h2>
        <p className="text-sm text-mute">{t("workspace.om_error")}</p>
        <button type="button" className="btn" onClick={() => void q.refetch()}>
          {t("common.retry", { defaultValue: "Retry" })}
        </button>
      </section>
    );
  }
  const d = q.data;
  const selected = sites.find((s) => s.site_id === siteId) ?? sites[0];
  const next = selected ? nextOmStage(selected.stage) : null;
  const stageLabel = (stage: string) => t(`workspace.om_stage_${stage}`, { defaultValue: stage });

  const submit = () => {
    if (!selected || !next || reason.trim().length < 3) return;
    const body: OmLifecycleTransitionInput = { to_stage: next, reason: reason.trim() };
    if (next === "PAC") {
      body.spare_status = spareStatus;
      if (spareRef.trim()) body.spare_ref = spareRef.trim();
    }
    if (next === "FAULT" && faultRef.trim()) body.fault_ref = faultRef.trim();
    if (next === "CUSTOMER_SITE") {
      if (customerSiteRef.trim()) body.customer_site_ref = customerSiteRef.trim();
      if (subWoRef.trim()) body.sub_wo_ref = subWoRef.trim();
    }
    if (evidenceRef.trim()) body.evidence_ref = evidenceRef.trim();
    if (next === "RETENTION" && retention.trim()) body.retention_percent = Number(retention);
    move.mutate(
      { siteId: selected.site_id, body },
      {
        onSuccess: () => {
          toast(t("workspace.om_done"));
          setReason("");
          setSpareRef("");
          setFaultRef("");
          setCustomerSiteRef("");
          setSubWoRef("");
          setEvidenceRef("");
          setRetention("");
        },
        onError: () => toast(t("workspace.om_failed")),
      },
    );
  };

  return (
    <section className="card space-y-4 p-4" data-testid="om-workspace-panel" aria-label={t("workspace.om_title")}>
      <header className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold">{t("workspace.om_title")}</h2>
          <p className="text-sm text-mute">{t("workspace.om_subtitle")}</p>
          <p className="text-sm text-mute" data-testid="om-ask-posture">
            {t("workspace.om_ask")}
          </p>
        </div>
        {d.settings_visibility.visible && (
          <Link className="btn" data-testid="om-settings-link" to={d.settings_visibility.path}>
            {t("workspace.om_settings")}
          </Link>
        )}
      </header>
      <div className="flex flex-wrap items-center gap-2" data-testid="om-workspace">
        <Link className="btn px-2 py-1 text-xs" to={d.dashboard.site_hub_route} data-testid="om-site-hub">
          {t("omWorkspace.site_hub")}
        </Link>
        <Link className="btn px-2 py-1 text-xs" to={d.dashboard.mobile_route} data-testid="om-mobile">
          {t("omWorkspace.mobile_qr")}
        </Link>
        {d.dashboard.customer_links_enabled && d.dashboard.share_via_existing_share_links && !d.external && (
          <span data-testid="om-customer-share"><ShareDashboardButton sp={sp} /></span>
        )}
        {d.ask.visible ? (
          <p className="text-xs text-mute" data-testid="om-ask">{t("omWorkspace.ask_note")}</p>
        ) : null}
      </div>

      {d.settings_list.length > 0 && (
        <div data-testid="om-settings-visible">
          <h3 className="text-sm font-semibold">{t("omWorkspace.settings")}</h3>
          <ul className="mt-1 space-y-1 text-xs text-mute">
            {d.settings_list.map((s) => (
              <li key={s.key} data-testid={`om-setting-${s.key}`}>
                <code>{s.key}</code>
                {s.enabled !== undefined && (
                  <span> — {s.enabled ? t("omWorkspace.on") : t("omWorkspace.off")}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}


      <div>
        <h3 className="font-semibold">{t("workspace.om_stages")}</h3>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {OM_STAGES.map((stage) => (
            <div key={stage} className="rounded-lg border border-line p-3" data-testid={`om-stage-${stage}`}>
              <p className="text-sm text-mute">{stageLabel(stage)}</p>
              <p className="text-2xl font-bold">{d.dashboard.stages[stage] ?? 0}</p>
            </div>
          ))}
        </div>
        <p className="mt-2 text-sm text-mute">
          {t("workspace.om_hypercare")}: {d.dashboard.hypercare_days} · {t("workspace.om_dlp")}:{" "}
          {d.dashboard.dlp_months}
        </p>
      </div>

      <div>
        <h3 className="font-semibold">{t("workspace.om_registers")}</h3>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {REGISTER_KEYS.map((key) => (
            <div key={key} className="rounded-lg border border-line p-3" data-testid={`om-register-${key}`}>
              <p className="text-sm text-mute">{t(`workspace.om_register_${key}`)}</p>
              <p className="text-2xl font-bold">{d.dashboard.registers[key] ?? 0}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2" data-testid="om-customer-links">
        <span className="font-semibold">{t("workspace.om_customer_links")}</span>
        {d.customer_links.map((link) => (
          <Link key={link.kind} className="btn" data-testid={`om-customer-link-${link.kind}`} to={link.path}>
            {t(
              link.kind === "portal"
                ? "workspace.om_portal"
                : link.kind === "site_hub"
                  ? "workspace.om_site_hub_link"
                  : "workspace.om_dashboard_link",
            )}
          </Link>
        ))}
        {!d.external && <ShareDashboardButton sp={sp} />}
      </div>

      <div>
        <h3 className="font-semibold">{t("workspace.om_sites")}</h3>
        {sites.length === 0 ? (
          <p className="mt-2 text-sm text-mute" data-testid="om-sites-empty">
            {t("workspace.om_empty")}
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-line" data-testid="om-sites">
            {sites.map((site) => (
              <li key={site.site_id} className="flex flex-wrap items-center gap-2 py-2" data-testid={`om-site-${site.site_code}`}>
                <Link className="font-semibold hover:underline" to={site.site_path}>
                  {site.site_code}
                </Link>
                <span className="text-sm text-mute">
                  {(i18n.language === "ar" && site.name_ar) || site.name || ""}
                </span>
                <span className="chip" data-testid={`om-site-stage-${site.site_code}`}>
                  {stageLabel(site.stage)}
                </span>
                <Link className="btn ms-auto" to={site.hub_path}>
                  {t("workspace.om_site_hub_link")}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      {!d.external && selected && (
        <form
          className="space-y-3 rounded-lg border border-line p-3"
          data-testid="om-advance-form"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <h3 className="font-semibold">{t("workspace.om_advance")}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-semibold">
              {t("workspace.om_site")}
              <Select
                className="input mt-1 w-full"
                data-testid="om-advance-site"
                value={selected.site_id}
                onChange={(e) => setSiteId(e.target.value)}
              >
                {sites.map((site) => (
                  <option key={site.site_id} value={site.site_id}>
                    {site.site_code} — {stageLabel(site.stage)}
                  </option>
                ))}
              </Select>
            </label>
            <p className="text-sm" data-testid="om-advance-next">
              {t("workspace.om_current_stage")}: {stageLabel(selected.stage)}
              {next && (
                <>
                  {" · "}
                  {t("workspace.om_next_stage")}: {stageLabel(next)}
                </>
              )}
            </p>
            {next === "PAC" && (
              <>
                <label className="block text-sm font-semibold">
                  {t("workspace.om_spare_status")}
                  <Select
                    className="input mt-1 w-full"
                    data-testid="om-spare-status"
                    value={spareStatus}
                    onChange={(e) => setSpareStatus(e.target.value as typeof spareStatus)}
                  >
                    <option value="available">{t("workspace.om_spare_available")}</option>
                    <option value="reserved">{t("workspace.om_spare_reserved")}</option>
                    <option value="missing">{t("workspace.om_spare_missing")}</option>
                  </Select>
                </label>
                <label className="block text-sm font-semibold">
                  {t("workspace.om_spare_ref")}
                  <input className="input mt-1 w-full" data-testid="om-spare-ref" value={spareRef} onChange={(e) => setSpareRef(e.target.value)} />
                </label>
              </>
            )}
            {next === "FAULT" && (
              <label className="block text-sm font-semibold">
                {t("workspace.om_fault_ref")}
                <input className="input mt-1 w-full" data-testid="om-fault-ref" value={faultRef} onChange={(e) => setFaultRef(e.target.value)} />
              </label>
            )}
            {next === "CUSTOMER_SITE" && (
              <>
                <label className="block text-sm font-semibold">
                  {t("workspace.om_customer_site_ref")}
                  <input className="input mt-1 w-full" data-testid="om-customer-site-ref" value={customerSiteRef} onChange={(e) => setCustomerSiteRef(e.target.value)} />
                </label>
                <label className="block text-sm font-semibold">
                  {t("workspace.om_sub_wo_ref")}
                  <input className="input mt-1 w-full" data-testid="om-sub-wo-ref" value={subWoRef} onChange={(e) => setSubWoRef(e.target.value)} />
                </label>
              </>
            )}
            {next === "RETENTION" && (
              <label className="block text-sm font-semibold">
                {t("workspace.om_retention_percent")}
                <input
                  className="input mt-1 w-full"
                  data-testid="om-retention-percent"
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={retention}
                  onChange={(e) => setRetention(e.target.value)}
                />
              </label>
            )}
            <label className="block text-sm font-semibold">
              {t("workspace.om_evidence_ref")}
              <input className="input mt-1 w-full" data-testid="om-evidence-ref" value={evidenceRef} onChange={(e) => setEvidenceRef(e.target.value)} />
            </label>
            <label className="block text-sm font-semibold">
              {t("workspace.om_reason")}
              <input className="input mt-1 w-full" data-testid="om-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
          </div>
          <button
            type="submit"
            className="btn btn-primary"
            data-testid="om-advance-submit"
            disabled={!next || reason.trim().length < 3 || move.isPending}
          >
            {t("workspace.om_submit")}
          </button>
        </form>
      )}
    </section>
  );
}
