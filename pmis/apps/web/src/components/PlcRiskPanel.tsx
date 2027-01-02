import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { refOptions, usePmoRefs } from "@/api/pmoFeatureBoards";
import { usePmoCoreAction } from "@/api/pmoCore";
import { errText } from "@/components/FormDialog";
import { useTranslation } from "react-i18next";
import { api } from "@/api/client";
import {
  PLC_RISK_DOOR_DEFAULTS,
  PLC_RISK_DOOR_KEYS,
  plcGateAssessmentBody,
  plcRiskContextLabel,
  sortPlcRiskSurfaceRows,
  type PlcRiskDoorSettings,
  type PlcRiskExceptionRow,
  type PlcRiskLinkRow,
  type PlcRiskSurfaceRow,
} from "@/lib/pmoRisk";

// PLC risk doors screen (carrier #3869, migration 9924): stored door
// settings and stored PLC risk links on the cross-project risk page.
// The server decides every verdict; this card only shows the switches
// an admin may change (with a reason) and the links with their project
// / PLC version / stage / WBS context by reference. AI, external-read,
// export, sensitive export and notification emit stay off until an
// admin enables them; AI/Ask is proposal + diff + draft only and no
// door here writes outside the system.

interface PlcSettingsState {
  settings: PlcRiskDoorSettings;
  version: number;
  updated_at: string | null;
}

export function PlcRiskPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const settingsQuery = useQuery({
    queryKey: ["plc-risk-settings"],
    queryFn: () => api.get<PlcSettingsState>("/pmo/risks/plc/settings"),
  });
  const linksQuery = useQuery({
    queryKey: ["plc-risk-links"],
    queryFn: () =>
      api.get<{ items: PlcRiskLinkRow[]; exceptions: PlcRiskExceptionRow[] }>(
        "/pmo/risks/plc/links",
      ),
  });
  const save = useMutation({
    mutationFn: (body: {
      settings: PlcRiskDoorSettings;
      reason: string;
      version?: number;
    }) => api.put<PlcSettingsState>("/pmo/risks/plc/settings", { body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["plc-risk-settings"] });
    },
  });
  const refs = usePmoRefs();
  const coreAct = usePmoCoreAction();
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({ risk_id: "", owner_id: "", issue_id: "", evidence_ref: "",
    role: "pmo_controlling", action: "assure", category: "schedule", expires_at: today });
  const items = linksQuery.data?.items ?? [];
  const exceptions = linksQuery.data?.exceptions ?? [];
  // The surface rows (blocking / excepted / overdue) are the server's
  // verdict from the existing gate-assessment door over the stored links
  // and exceptions — never false-filled on the web. A refusal (for
  // example a high risk with no stored response plan) leaves the surface
  // unavailable, shown with the server's reason.
  const gateQuery = useQuery({
    queryKey: ["plc-risk-gate-assessment", items.map((r) => `${r.risk_id}:${r.row_version}`).join(","), exceptions.map((e) => e.id).join(",")],
    enabled: items.length > 0 && settingsQuery.data?.settings.gate_assessment_enabled === true,
    retry: false,
    queryFn: () =>
      api.post<{ gate_may_proceed: boolean; rows: PlcRiskSurfaceRow[] }>(
        "/pmo/risks/plc/gate-assessment",
        { body: plcGateAssessmentBody(items, exceptions, new Date().toISOString().slice(0, 10)) },
      ),
  });
  if (!settingsQuery.data) return null;
  const st = settingsQuery.data.settings;
  return (
    <section
      className="space-y-3 rounded-lg border border-line bg-card p-4"
      data-testid="plc-risk-panel"
    >
      <h2 className="font-semibold">
        {t("pmoRisk.plc_title", { defaultValue: "PLC risk doors" })}
      </h2>
      <p className="text-sm text-mute">
        {t("pmoRisk.plc_note", {
          defaultValue:
            "Stored door switches and PLC risk links. Risky doors are off by default; AI proposes drafts only.",
        })}
      </p>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const settings = {
            ...Object.fromEntries(
              PLC_RISK_DOOR_KEYS.map((k) => [k, fd.has(k)]),
            ),
            // Echo the stored initiation whole: this card edits only
            // the nine switches and must never reset it to defaults.
            ...(st.initiation ? { initiation: st.initiation } : {}),
          } as unknown as PlcRiskDoorSettings;
          save.mutate({
            settings,
            reason: String(fd.get("reason") ?? ""),
            version: settingsQuery.data.version,
          });
        }}
      >
        <div className="grid gap-2 sm:grid-cols-2">
          {PLC_RISK_DOOR_KEYS.map((key) => (
            <label key={key} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name={key}
                defaultChecked={st[key] ?? PLC_RISK_DOOR_DEFAULTS[key]}
                data-testid={`plc-risk-${key}`}
              />
              {t(`pmoRisk.plc_${key}`, { defaultValue: key })}
            </label>
          ))}
        </div>
        <label className="block text-sm font-semibold">
          {t("pmoRisk.plc_reason", { defaultValue: "Reason" })}
          <input
            name="reason"
            required
            minLength={3}
            maxLength={500}
            className="w-full rounded-md border border-line bg-card px-2 py-1 text-sm"
            data-testid="plc-risk-reason"
          />
        </label>
        <button
          type="submit"
          className="rounded-md bg-primary px-3 py-1 text-sm text-white"
          data-testid="plc-risk-save"
        >
          {t("pmoRisk.plc_save", { defaultValue: "Save PLC risk doors" })}
        </button>
      </form>
      {items.length > 0 && (
        <ul className="space-y-1 text-sm" data-testid="plc-risk-links">
          {items.map((row) => (
            <li key={row.risk_id}>
              <span className="font-semibold">{row.title}</span>{" "}
              <span>{row.band}</span> <span>{row.status}</span>{" "}
              <span className="text-mute">{plcRiskContextLabel(row)}</span>
              {row.register_bound && (
                <span>
                  {" "}
                  {t("pmoRisk.plc_register", { defaultValue: "register" })}:{" "}
                  {row.register_visible
                    ? `${row.register_code ?? ""} ${row.register_status ?? ""} ${row.register_band ?? ""}`.trim()
                    : t("pmoRisk.plc_register_hidden", {
                        defaultValue: "bound, not visible in your regions",
                      })}
                </span>
              )}
              {row.residual_band && (
                <span>
                  {" "}
                  {t("pmoRisk.plc_residual", { defaultValue: "residual" })}:{" "}
                  {row.residual_band}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {items.length > 0 && (
        <div className="space-y-1 border-t border-line pt-3" data-testid="plc-risk-surface">
          {gateQuery.isPending ? (
            <p className="text-sm text-mute" data-testid="plc-risk-surface-loading">{t("pmoRisk.loading")}</p>
          ) : gateQuery.isError || !gateQuery.data ? (
            <p className="text-sm text-mute" role="alert" data-testid="plc-risk-surface-unavailable">
              {t("pmoRisk.unavailable")} {errText(gateQuery.error, t)}
            </p>
          ) : (
            <>
              <p className="text-sm" data-testid="plc-risk-gate-verdict">
                {t("pmoRisk.plc_gate_assessment_enabled")}: {gateQuery.data.gate_may_proceed ? "✓" : "✗"}
              </p>
              <ul className="space-y-1 text-sm">
                {sortPlcRiskSurfaceRows(gateQuery.data.rows).map((row) => (
                  <li key={row.risk_id} data-testid={`plc-risk-surface-${row.risk_id}`}>
                    <span className="font-semibold">{row.title}</span> <span>{row.band}</span>{" "}
                    <span>{row.status}</span>{" "}
                    <span className="text-mute">{plcRiskContextLabel(row)}</span>
                    {row.blocking && <span className="chip" data-testid={`plc-risk-blocking-${row.risk_id}`}>blocking</span>}
                    {row.overdue_response && <span className="chip" data-testid={`plc-risk-overdue-${row.risk_id}`}>{t("pmoRisk.overdue")}</span>}
                    {row.excepted && <span className="chip" data-testid={`plc-risk-excepted-${row.risk_id}`}>excepted</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      <div className="grid gap-2 border-t border-line pt-3 sm:grid-cols-3" data-testid="plc-risk-actions">
        <h3 className="font-semibold sm:col-span-3">{t("pmoCore.plc_risk_actions")}</h3>
        <label className="block text-sm">{t("pmoCore.risk")}
          <select className="input mt-1 block w-full" value={form.risk_id}
            onChange={(e) => setForm({ ...form, risk_id: e.target.value })}>
            <option value="" />
            {items.map((r) => <option key={r.risk_id} value={r.risk_id}>{r.title}</option>)}
          </select></label>
        <label className="block text-sm">{t("pmoCore.owner")}
          <select className="input mt-1 block w-full" value={form.owner_id}
            onChange={(e) => setForm({ ...form, owner_id: e.target.value })}>
            <option value="" />
            {refOptions(refs.data, "users", "members").map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select></label>
        <label className="block text-sm">{t("pmoCore.evidence_ref")}
          <input className="input mt-1 block w-full" value={form.evidence_ref}
            onChange={(e) => setForm({ ...form, evidence_ref: e.target.value })} /></label>
        <label className="block text-sm">{t("pmoCore.role")}
          <select className="input mt-1 block w-full" value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })}>
            {["steering_board", "executive_sponsor", "pmo_controlling", "project_manager", "assurance", "finance", "operations"].map((o) => <option key={o} value={o}>{o}</option>)}
          </select></label>
        <label className="block text-sm">{t("pmoCore.action")}
          <select className="input mt-1 block w-full" value={form.action}
            onChange={(e) => setForm({ ...form, action: e.target.value })}>
            {["approve_initiation", "set_tolerance", "assure", "waive_qualification", "close_ncr"].map((o) => <option key={o} value={o}>{o}</option>)}
          </select></label>
        <div className="flex flex-wrap gap-1 self-end">
          <button type="button" className="btn" onClick={() => coreAct.mutate({
            path: "/pmo/risks/plc/roles", body: { role: form.role, action: form.action, actor_id: form.owner_id || undefined } })}>
            {t("pmoCore.check_role")}</button>
          <button type="button" className="btn" disabled={!form.risk_id || !form.owner_id}
            onClick={() => coreAct.mutate({ path: "/pmo/risks/plc/exceptions", body: {
              reason: "PLC risk exception", record: { risk_id: form.risk_id, reason: "PLC risk exception",
                scope: "risk", owner_id: form.owner_id, expires_at: form.expires_at, category: form.category } } })}>
            {t("pmoCore.add_exception")}</button>
          <button type="button" className="btn" disabled={!form.risk_id || !form.owner_id || !form.evidence_ref}
            onClick={() => coreAct.mutate({ path: "/pmo/risks/plc/realise", body: {
              reason: "Risk realised", record: { risk_id: form.risk_id, issue_id: form.issue_id || form.risk_id,
                owner_id: form.owner_id, due_date: today, realised_at: today,
                evidence_ref: form.evidence_ref, expected_row_version: 1 } } })}>
            {t("pmoCore.realise")}</button>
          <button type="button" className="btn" disabled={!form.risk_id || !form.owner_id || !form.evidence_ref}
            onClick={() => coreAct.mutate({ path: "/pmo/risks/plc/close", body: {
              reason: "Risk closed", record: { risk_id: form.risk_id, issue_status: "resolved",
                resolved_by: form.owner_id, resolved_at: today, verified_by: form.owner_id, verified_at: today,
                verification_evidence_ref: form.evidence_ref, residual_probability: 1, residual_impact: 1,
                expected_row_version: 1 } } })}>
            {t("pmoCore.close_risk")}</button>
        </div>
        {coreAct.isError && <p role="alert" className="text-sm text-lateInk sm:col-span-3">{errText(coreAct.error, t)}</p>}
      </div>
    </section>
  );
}

