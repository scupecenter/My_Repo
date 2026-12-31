import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useEngineSetting, usePmoCoreList, useSaveEngineSetting } from "@/api/pmoCore";
import { useStageGateSettings } from "@/api/stageGates";
import { useOrchestrationReadiness } from "@/api/pmoTail";
import { errText } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";

/** PMO-07: project orchestration + PMO assignment settings cards, saved
 * through PUT /settings/engine/value with version. Unknown stored fields
 * are preserved (merge over the stored document). */
function EngineCard({ settingKey, titleKey, testid, children, build }: {
  settingKey: string; titleKey: string; testid: string;
  children: (v: Record<string, unknown>, set: (p: Record<string, unknown>) => void) => React.ReactNode;
  build: (draft: Record<string, unknown>, stored: Record<string, unknown>) => Record<string, unknown>;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useEngineSetting(settingKey);
  const save = useSaveEngineSetting();
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [reason, setReason] = useState("");
  const stored = (q.data?.value && typeof q.data.value === "object" ? q.data.value : {}) as Record<string, unknown>;
  const v = { ...stored, ...draft };
  return (
    <section className="card space-y-3 p-4" data-testid={testid}>
      <h2 className="font-bold">{t(titleKey)}</h2>
      {children(v, (p) => setDraft({ ...draft, ...p }))}
      <label className="block text-sm">{t("pmoCore.reason")}
        <input className="input mt-1 block w-full" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <button type="button" className="btn btn-accent" disabled={reason.trim().length < 3 || save.isPending}
        onClick={() => save.mutate({ key: settingKey, value: build(v, stored), reason: reason.trim(),
          version: q.data?.version }, { onSuccess: () => toast(t("pmoCore.saved")) })}>
        {t("pmoCore.save")}</button>
      {save.isError && <p role="alert" className="text-sm text-lateInk">{errText(save.error, t)}</p>}
    </section>
  );
}
const check = (label: string, value: unknown, onChange: (b: boolean) => void) => (
  <label className="flex items-center gap-2 text-sm">
    <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />{label}</label>
);
const num = (label: string, value: unknown, onChange: (n: number) => void) => (
  <label className="block text-sm">{label}
    <input type="number" className="input mt-1 block w-full" value={Number(value ?? 0)}
      onChange={(e) => onChange(Number(e.target.value))} /></label>
);

function DryRunRow({ id, code, name, status }: { id: string; code: string; name: string; status: string }) {
  const { t } = useTranslation();
  const r = useOrchestrationReadiness(id);
  const missing = Array.isArray(r.data?.missing) ? (r.data.missing as string[]) : [];
  return (
    <li>{code} — {name} · {status}
      <span className="chip ms-2">{t("pmoCore.readiness")}: {r.isLoading ? "…" :
        r.data ? (r.data.ready === true ? t("pmoCore.ready") : `${t("pmoCore.not_ready")}: ${missing.join(", ")}`) : "—"}</span></li>);
}

export function ProjectOrchestrationSettings() {
  const { t } = useTranslation();
  const gates = useStageGateSettings();
  const projects = usePmoCoreList("/pmo/projects");
  const [dryRun, setDryRun] = useState(false);
  return (
    <div className="space-y-4">
      <EngineCard settingKey="pmo.project_orchestration" titleKey="pmoCore.orchestration_title"
        testid="project-orchestration-settings"
        build={(v, stored) => { const out = { ...stored, ...v } as Record<string, unknown>;
          for (const k of ["require_package", "require_plans", "require_gates", "plan_domains"]) delete out[k];
          const pm = { ...((out.payment_milestone as Record<string, unknown>) ?? {}) }; delete pm.pct;
          out.payment_milestone = pm; return out; }}>
        {(v, set) => (
          <div className="grid gap-2 sm:grid-cols-3">
            {check(t("pmoCore.enabled"), v.enabled, (b) => set({ enabled: b }))}
            {["require_plc_package", "require_initiation_plans", "require_wbs", "require_wbs_dictionary", "require_stage_gates", "require_steering"].map((k) =>
              <span key={k}>{check(t(`pmoCore.${k}`), v[k], (b) => set({ [k]: b }))}</span>)}
            <label className="block text-sm">{t("pmoCore.stage_gate_keys")}
              <select multiple className="input mt-1 block w-full"
                value={Array.isArray(v.stage_gate_keys) ? (v.stage_gate_keys as string[]) : []}
                onChange={(e) => set({ stage_gate_keys: [...e.target.selectedOptions].map((o) => o.value) })}>
                {(gates.data?.definitions ?? []).map((d) =>
                  <option key={d.gate_key} value={d.gate_key}>{d.name_en}</option>)}
              </select></label>
            <label className="block text-sm">{t("pmoCore.initiation_plan_domains")}
              <input className="input mt-1 block w-full"
                value={Array.isArray(v.initiation_plan_domains) ? (v.initiation_plan_domains as string[]).join(",") : ""}
                onChange={(e) => set({ initiation_plan_domains: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} /></label>
            {check(t("pmoCore.payment_milestone_enabled"),
              (v.payment_milestone as Record<string, unknown> | undefined)?.enabled,
              (b) => set({ payment_milestone: { ...((v.payment_milestone as object) ?? {}), enabled: b } }))}
            {["require_po", "require_ipc", "require_approval"].map((k) => (
              <span key={k}>{check(t(`pmoCore.payment_${k}`),
                (v.payment_milestone as Record<string, unknown> | undefined)?.[k],
                (b) => set({ payment_milestone: { ...((v.payment_milestone as object) ?? {}), [k]: b } }))}</span>))}
          </div>
        )}
      </EngineCard>
      <section className="card space-y-2 p-4" data-testid="orchestration-dry-run">
        <button type="button" className="btn" onClick={() => setDryRun(!dryRun)}>{t("pmoCore.dry_run")}</button>
        {dryRun && (
          <ul className="text-sm">{(projects.data ?? []).map((p) => (
            <DryRunRow key={String(p.id)} id={String(p.id)} code={String(p.code ?? "")}
              name={String(p.name_en ?? "")} status={String(p.status ?? "")} />))}
          </ul>)}
      </section>
    </div>
  );
}

export function PmoAssignmentSettings() {
  const { t } = useTranslation();
  const [types, setTypes] = useState<{ code: string; name_en: string; name_ar: string }[]>([]);
  return (
    <div className="space-y-4">
      <EngineCard settingKey="pmo.assignment.settings" titleKey="pmoCore.assignment_title"
        testid="pmo-assignment-settings"
        build={(v, stored) => ({ ...stored, ...v, work_types: types.length ? types : v.work_types })}>
        {(v, set) => (
          <div className="grid gap-2 sm:grid-cols-3">
            {check(t("pmoCore.enabled"), v.enabled, (b) => set({ enabled: b }))}
            {num(t("pmoCore.sla_hours"), v.sla_hours, (n) => set({ sla_hours: n }))}
            {num(t("pmoCore.escalation_hours"), v.escalation_hours, (n) => set({ escalation_hours: n }))}
            {num(t("pmoCore.inbox_limit"), v.inbox_limit, (n) => set({ inbox_limit: n }))}
            <div className="sm:col-span-3">
              <h3 className="font-semibold">{t("pmoCore.work_types")}</h3>
              {(types.length ? types : (Array.isArray(v.work_types) ? v.work_types as typeof types : [])).map((w, i) => (
                <div key={i} className="flex gap-2">
                  {(["code", "name_en", "name_ar"] as const).map((f) => (
                    <input key={f} className="input" placeholder={f} value={w[f]}
                      onChange={(e) => {
                        const base = types.length ? types : (v.work_types as typeof types);
                        setTypes(base.map((x, k) => (k === i ? { ...x, [f]: e.target.value } : x)));
                      }} />))}
                </div>))}
              <button type="button" className="btn mt-1"
                onClick={() => setTypes([...(types.length ? types : []), { code: "", name_en: "", name_ar: "" }])}>
                {t("pmoCore.add")}</button>
            </div>
          </div>
        )}
      </EngineCard>
      <EngineCard settingKey="pmo.assignment.hub.settings" titleKey="pmoCore.assignment_hub_title"
        testid="pmo-assignment-hub-settings" build={(v, stored) => ({ ...stored, ...v })}>
        {(v, set) => (
          <div className="grid gap-2 sm:grid-cols-3">
            {check(t("pmoCore.enabled"), v.enabled, (b) => set({ enabled: b }))}
            {num(t("pmoCore.inbox_limit"), v.inbox_limit, (n) => set({ inbox_limit: n }))}
            {num(t("pmoCore.escalation_hours"), v.escalation_hours, (n) => set({ escalation_hours: n }))}
          </div>
        )}
      </EngineCard>
    </div>
  );
}
