import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { usePmoFeaturesSettings } from "@/api/pmoFeatures";
import {
  BOOLS_TAB, PMO_CONTROL_TABS, TAB_SETTING, useBoardAction, useBoardList,
  type BoardRow, type PmoControlTab, type PmoPickerKind,
} from "@/api/pmoFeatureBoards";
import { PmoPicker } from "@/components/PmoPicker";
import { errText, FormDialog } from "@/components/FormDialog";
import { StandardTable } from "@/components/StandardTable";
import { humanLabel, humanValue } from "@/components/StructuredValue";
import { PmoControlView } from "@/components/PmoControlViews";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";

/** PMO-01: /pmo/control/:tab — a rendered screen for every PMO feature
 * switch. Each family lists, creates and acts through its existing
 * /pmo-features door; pickers come from GET /pmo/pickers, never
 * free-text UUIDs. A tab whose switch is off links to the switch. */
type FieldKind = "text" | "number" | "date" | "select" | "ref" | "check";
interface Field { name: string; kind: FieldKind; options?: string[]; refs?: string[]; required?: boolean }
interface Family {
  key: string; list: string; create?: string; fields: Field[];
  actions?: { key: string; path: (r: BoardRow) => string;
    dialog?: Field[];
    body?: (r: BoardRow, reason: string, values: Record<string, string>) => Record<string, unknown> }[];
  edit?: (r: BoardRow) => string;
}
const R = (refs: string[]): Field => ({ name: refs[0]!, kind: "ref", refs: refs.slice(1), required: true });
const T = (name: string, required = true): Field => ({ name, kind: "text", required });
const N = (name: string): Field => ({ name, kind: "number", required: true });
const D = (name: string): Field => ({ name, kind: "date", required: true });
const S = (name: string, options: string[]): Field => ({ name, kind: "select", options, required: true });
const PICKER_KIND: Record<string, PmoPickerKind> = {
  portfolios: "portfolios", projects: "projects", sites: "sites", programmes: "programmes",
  users: "users", members: "users", goals: "goals", benefits: "benefits",
  boards: "boards", change_boards: "boards", documents: "documents",
  document_files: "documents", files: "documents", risks: "risks",
};
const pickerKindOf = (refs?: string[]): PmoPickerKind | null => {
  for (const r of refs ?? []) if (PICKER_KIND[r]) return PICKER_KIND[r]!;
  return null;
};
const PORT = ["portfolio_id", "portfolios"];
const PROJ = ["project_id", "projects"];
const USER = ["user_id", "users", "members"];
const DOC = ["document_file_id", "documents", "document_files", "files"];

const FAMILIES: Record<PmoControlTab, Family[]> = {
  changes: [
    { key: "boards", list: "/pmo-features/change-boards", create: "/pmo-features/change-boards",
      fields: [R(PORT), T("code"), T("name_en"), T("name_ar")],
      actions: [{ key: "add_chair", path: (r) => `/pmo-features/change-boards/${r.id}/members`,
        dialog: [R(USER)], body: (_r, reason, v) => ({ reason, role: "chair", user_id: v.user_id ?? "" }) },
        { key: "add_member", path: (r) => `/pmo-features/change-boards/${r.id}/members`,
          dialog: [R(USER)], body: (_r, reason, v) => ({ reason, role: "member", user_id: v.user_id ?? "" }) }] },
    { key: "changes", list: "/pmo-features/changes", create: "/pmo-features/changes",
      fields: [R(["board_id", "change_boards", "boards"]), R(PORT), T("title"),
        S("kind", ["scope", "schedule", "cost", "quality", "other"]), T("description")],
      edit: (r) => `/pmo-features/changes/${r.id}`,
      actions: [
        { key: "approve", path: (r) => `/pmo-features/changes/${r.id}/decide`, body: (_r, reason) => ({ reason, decision: "approve" }) },
        { key: "reject", path: (r) => `/pmo-features/changes/${r.id}/decide`, body: (_r, reason) => ({ reason, decision: "reject" }) },
        { key: "hold", path: (r) => `/pmo-features/changes/${r.id}/decide`, body: (_r, reason) => ({ reason, decision: "hold" }) },
        { key: "kill", path: (r) => `/pmo-features/changes/${r.id}/decide`, body: (_r, reason) => ({ reason, decision: "kill" }) },
        { key: "enforce", path: () => "/pmo-features/changes/enforce",
          body: (r, reason) => ({ reason, change_id: r.id, project_id: r.project_id ?? "", gate_code: r.gate_code ?? "gate", decision: "hold" }) },
        { key: "refreeze", path: () => "/pmo-features/changes/refreeze",
          body: (r, reason) => ({ reason, change_id: r.id, baseline_version_id: r.baseline_version_id ?? "" }) },
      ] },
    { key: "change_log", list: "/pmo-features/change-log", fields: [] },
  ],
  dependencies: [
    { key: "board", list: "/pmo-features/dependencies/board", fields: [] },
    { key: "dependencies", list: "/pmo-features/dependencies", create: "/pmo-features/dependencies",
      fields: [R(["source_project_id", "projects"]), R(["target_project_id", "projects"]),
        S("link_type", ["FS", "SS", "FF", "SF"]), { name: "lag_days", kind: "number" }],
      edit: (r) => `/pmo-features/dependencies/${r.id}`,
      actions: [{ key: "propagate", path: (r) => `/pmo-features/dependencies/${r.id}/propagate` }] },
  ],
  scenarios: [
    { key: "scenarios", list: "/pmo-features/scenarios", create: "/pmo-features/scenarios",
      fields: [R(PORT), T("name_en"), T("name_ar")], edit: (r) => `/pmo-features/scenarios/${r.id}`,
      actions: [{ key: "optimise", path: (r) => `/pmo-features/scenarios/${r.id}/optimize`,
        body: (_r, reason) => ({ reason, method: "constrained" }) },
        { key: "add_project", path: (r) => `/pmo-features/scenarios/${r.id}/projects`,
          dialog: [R(PROJ), N("funding_amount"), N("value_score")],
          body: (_r, reason, v) => ({ reason, project_id: v.project_id ?? "", funding_amount: Number(v.funding_amount ?? 0), value_score: Number(v.value_score ?? 50) }) }] },
    { key: "monte_carlo", list: "/pmo-features/monte-carlo/runs", create: "/pmo-features/monte-carlo/runs",
      fields: [R(PORT), R(PROJ), N("optimistic_days"), N("likely_days"), N("pessimistic_days"),
        N("cost_low"), N("cost_likely"), N("cost_high")] },
  ],
  capacity: [
    { key: "heatmap", list: "/pmo-features/capacity/heatmap", fields: [R(PORT)],
      actions: [{ key: "compute", path: () => "/pmo-features/capacity/heatmap/compute",
        body: (_r, reason, values) => ({ reason, portfolio_id: values.portfolio_id ?? "" }) }] },
    { key: "allocations", list: "/pmo-features/capacity/forecasts", create: "/pmo-features/capacity/allocations",
      fields: [R(PORT), R(PROJ), R(USER), D("week_start"), N("hours")] },
    { key: "forecast", list: "/pmo-features/capacity/forecasts", create: "/pmo-features/capacity/forecast",
      fields: [R(PORT), { name: "horizon_weeks", kind: "number" }] },
  ],
  stakeholders: [
    { key: "map", list: "/pmo-features/stakeholder-map", fields: [] },
    { key: "stakeholders", list: "/pmo-features/stakeholders", create: "/pmo-features/stakeholders",
      fields: [R(PORT), T("name"), T("role"), N("influence"), N("interest")],
      edit: (r) => `/pmo-features/stakeholders/${r.id}` },
    { key: "plans", list: "/pmo-features/communication-plans", create: "/pmo-features/communication-plans",
      fields: [R(PORT), T("name_en"), T("name_ar")], edit: (r) => `/pmo-features/communication-plans/${r.id}`,
      actions: [{ key: "add_item", path: (r) => `/pmo-features/communication-plans/${r.id}/items`,
        body: (_r, reason) => ({ reason, audience: "stakeholders", channel: "in_app", cadence: "weekly" }) }] },
  ],
  roadmap: [
    { key: "items", list: "/pmo-features/roadmap", create: "/pmo-features/roadmap/items",
      fields: [R(PORT), T("milestone"), D("planned_date"), S("kind", ["milestone", "phase"])],
      edit: (r) => `/pmo-features/roadmap/items/${r.id}` },
    { key: "roadmap_scenarios", list: "/pmo-features/roadmap", create: "/pmo-features/roadmap/scenarios",
      fields: [R(PORT), T("name_en")],
      actions: [{ key: "apply", path: (r) => `/pmo-features/roadmap/scenarios/${r.id}/apply` },
        { key: "move", path: (r) => `/pmo-features/roadmap/scenarios/${r.id}/moves`,
          dialog: [T("roadmap_item_id"), D("new_date")],
          body: (_row, reason, v) => ({ reason, roadmap_item_id: v.roadmap_item_id ?? "", new_date: v.new_date ?? "", move_reason: reason }) }] },
  ],
  lessons: [
    { key: "lessons", list: "/pmo-features/lessons", create: "/pmo-features/lessons",
      fields: [R(PORT), S("source_kind", ["gate", "closure", "other"]), T("source_ref"), T("title"), T("body")],
      edit: (r) => `/pmo-features/lessons/${r.id}`,
      actions: [{ key: "suggest", path: (r) => `/pmo-features/lessons/${r.id}/suggest`,
        body: (row, reason) => ({ reason, project_id: row.project_id ?? "", suggestion: reason }) },
        { key: "accept", path: (r) => `/pmo-features/lessons/suggestions/${r.id}/status`,
          body: (_r, reason) => ({ reason, status: "applied" }) }] },
    { key: "required", list: "/pmo-features/lessons/required", fields: [] },
  ],
  evidence: [
    { key: "gate_evidence", list: "/pmo-features/gate-evidence", create: "/pmo-features/gate-evidence",
      fields: [T("gate_code"), R(PROJ), R(DOC), S("kind", ["evidence", "approval", "minutes"])] },
    { key: "audit_packages", list: "/pmo-features/audit-packages", create: "/pmo-features/audit-packages",
      fields: [R(PORT), S("kind", ["gate", "approval", "audit_log", "retention"]), D("period_start"), D("period_end")],
      actions: [{ key: "seal", path: (r) => `/pmo-features/audit-packages/${r.id}/seal` }] },
    { key: "controlled_documents", list: "/pmo-features/controlled-documents",
      create: "/pmo-features/controlled-documents",
      fields: [R(PORT), R(DOC), S("control_status", ["draft", "controlled", "superseded"])],
      edit: (r) => `/pmo-features/controlled-documents/${r.id}` },
  ],
  ai: [
    { key: "forecasts", list: "/pmo-features/ai/forecasts", create: "/pmo-features/ai/forecasts/compute",
      fields: [R(PORT), S("forecast_kind", ["delay", "cost"]), D("horizon_date")] },
    { key: "next_actions", list: "/pmo-features/ai/next-actions", create: "/pmo-features/ai/next-actions",
      fields: [R(PORT), T("action"), S("priority", ["high", "medium", "low"]), T("rationale")],
      edit: (r) => `/pmo-features/ai/next-actions/${r.id}` },
    { key: "assistant", list: "/pmo-features/ai/next-actions", create: "/pmo-features/ai/assistant",
      fields: [R(PORT), T("question")] },
  ],
  comments: [
    { key: "comments", list: "/pmo-features/comments", create: "/pmo-features/comments",
      fields: [R(["comment_id", "comments"]), S("record_type",
        ["programme", "dependency", "change", "roadmap_item", "lesson", "scenario", "forecast", "stakeholder", "audit_package", "controlled_document", "benefit"]),
        R(["record_id", "projects", "programmes", "changes"])] },
  ],
  portal: [
    { key: "portal_view", list: "/pmo-features/portal/view", fields: [] },
    { key: "grants", list: "/pmo-features/portal/view", create: "/pmo-features/portal/grants",
      fields: [R(PORT), R(USER), S("role", ["executive", "funder"])] },
  ],
  programmes: [
    { key: "programmes", list: "/pmo-features/programmes", create: "/pmo-features/programmes",
      fields: [R(PORT), T("code"), T("name_en"), T("name_ar")],
      edit: (r) => `/pmo-features/programmes/${r.id}`,
      actions: [{ key: "add_project", path: (r) => `/pmo-features/programmes/${r.id}/projects`,
          dialog: [R(PROJ)], body: (_r, reason, v) => ({ reason, project_id: v.project_id ?? "" }) },
        { key: "remove_project", path: (r) => `/pmo-features/programmes/${r.id}/projects/remove`,
          dialog: [R(PROJ)], body: (_r, reason, v) => ({ reason, project_id: v.project_id ?? "" }) }] },
    { key: "benefits_rollup", list: "/pmo-features/benefits/rollup", create: "/pmo-features/benefits/rollup",
      fields: [R(PORT)] },
  ],
};

const PORTFOLIO_LISTS = new Set([
  "/pmo-features/change-boards", "/pmo-features/dependencies/board", "/pmo-features/change-log",
  "/pmo-features/scenarios", "/pmo-features/monte-carlo/runs", "/pmo-features/capacity/heatmap",
  "/pmo-features/capacity/forecasts", "/pmo-features/stakeholder-map",
  "/pmo-features/communication-plans", "/pmo-features/roadmap", "/pmo-features/portal/view",
]);

// DOM-05: cells are formatted labelled text (humanValue), never raw JSON.

function FamilyBoard({ tab, fam }: { tab: PmoControlTab; fam: Family }) {
  const { t, i18n } = useTranslation();
  const [actionDlg, setActionDlg] = useState<{ row: BoardRow; key: string } | null>(null);
  const [dlgValues, setDlgValues] = useState<Record<string, string>>({});
  const toast = useToast();
  const [portfolioId, setPortfolioId] = useState("");
  const needsPortfolio = PORTFOLIO_LISTS.has(fam.list);
  const list = useBoardList(`${tab}-${fam.key}-${portfolioId}`,
    needsPortfolio && portfolioId ? `${fam.list}?portfolio=${portfolioId}` : fam.list,
    !needsPortfolio || !!portfolioId);
  const act = useBoardAction(`${tab}-${fam.key}`);
  const [values, setValues] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState<BoardRow | null>(null);
  const rows = useMemo(() => list.data?.items ?? [], [list.data]);
  // DOM-02: a select's shown default is state from the start, so it is sent.
  useEffect(() => {
    setValues((v) => {
      const next = { ...v };
      for (const f of fam.fields) {
        if (f.kind === "select" && next[f.name] === undefined && f.options?.[0]) next[f.name] = f.options[0];
      }
      return next;
    });
  }, [fam]);
  const cols = useMemo(() => {
    const seen: string[] = [];
    for (const r of rows) for (const k of Object.keys(r)) {
      if (!seen.includes(k) && !k.endsWith("_id") && k !== "id") seen.push(k);
      if (seen.length >= 6) break;
    }
    return seen;
  }, [rows]);
  const submit = () => {
    const body: Record<string, unknown> = { reason: reason.trim() };
    for (const f of fam.fields) {
      const v = values[f.name];
      if (v === undefined || v === "") continue;
      body[f.name] = f.kind === "number" ? Number(v) : v;
    }
    if (fam.key === "monte_carlo") {
      const { project_id, optimistic_days, likely_days, pessimistic_days, cost_low, cost_likely, cost_high, ...rest } = body;
      Object.assign(body, rest, { inputs: [{ project_id, optimistic_days, likely_days, pessimistic_days, cost_low, cost_likely, cost_high }] });
      for (const k of ["project_id", "optimistic_days", "likely_days", "pessimistic_days", "cost_low", "cost_likely", "cost_high"]) delete body[k];
    }
    // DOM-02: an edit carries the row's required status/lifecycle fields
    // that the form does not render, plus If-Match from row_version.
    if (editing) {
      for (const k of ["status", "lifecycle_stage", "kind", "lag_days", "control_status"]) {
        if (body[k] === undefined && editing[k] !== undefined && editing[k] !== null) body[k] = editing[k];
      }
    }
    const path = editing && fam.edit ? fam.edit(editing) : fam.create;
    if (!path) return;
    act.mutate({ method: editing ? "put" : "post", path, body,
      version: editing && typeof editing.row_version === "number" ? editing.row_version : undefined },
      { onSuccess: () => { toast(t("pmoCore.saved")); setValues({}); setEditing(null); } });
  };
  return (
    <section className="card space-y-3 p-4" data-testid={`pmo-control-family-${fam.key}`}>
      <h2 className="font-bold">{t(`pmoCore.family_${fam.key}`)}</h2>
      {needsPortfolio && (
        <label className="block text-sm">{t("pmoTail.portfolio")}
          <PmoPicker kind="portfolios" value={portfolioId} testId={`pmo-control-portfolio-${fam.key}`}
            onChange={(v) => { setPortfolioId(v); setValues((x) => ({ ...x, portfolio_id: v })); }} />
        </label>
      )}
      {needsPortfolio && !portfolioId && <p className="text-sm text-mute">{t("pmoCore.empty")}</p>}
      {(!needsPortfolio || portfolioId) && !list.data && <QueryFallback queries={[list]} testid={`pmo-control-loading-${fam.key}`} />}
      {list.data && rows.length === 0 && <p className="text-sm text-mute">{t("pmoCore.empty")}</p>}
      <PmoControlView family={fam.key} rows={rows as Record<string, unknown>[]} />
      {rows.length > 0 && (
        <StandardTable<BoardRow> screen={`pmo-control-${fam.key}`} testid={`pmo-control-table-${fam.key}`}
          exportName={`pmo-control-${fam.key}`} empty={t("pmoCore.empty")}
          rows={rows} rowId={(r) => String(r.id ?? JSON.stringify(r).slice(0, 40))}
          rowTestId={() => `pmo-control-row-${fam.key}`}
          cols={[
            ...cols.map((c) => ({ id: c, label: humanLabel(c, t), w: 170,
              cell: (r: BoardRow) => humanValue(r[c], t, i18n.language),
              text: (r: BoardRow) => humanValue(r[c], t, i18n.language) })),
            { id: "actions", label: t("pmoCore.actions", { defaultValue: "Actions" }), w: 260, action: true,
              text: () => "", cell: (r: BoardRow) => (
                <span className="flex flex-wrap gap-1">
                  {fam.edit && <button type="button" className="btn" onClick={() => {
                    setEditing(r);
                    setValues(Object.fromEntries(fam.fields.map((f) => [f.name, String(r[f.name] ?? "")])));
                  }}>{t("pmoCore.edit")}</button>}
                  {(fam.actions ?? []).map((a) => (
                    <button key={a.key} type="button" className="btn" disabled={act.isPending}
                      data-testid={`pmo-control-action-${fam.key}-${a.key}`}
                      onClick={() => { setDlgValues({}); setActionDlg({ row: r, key: a.key }); }}>
                      {t(`pmoCore.action_${a.key}`)}
                    </button>))}
                </span>) },
          ]} />
      )}
      {actionDlg && (() => {
        const a = (fam.actions ?? []).find((x) => x.key === actionDlg.key);
        if (!a) return null;
        return (
          <FormDialog open onClose={() => setActionDlg(null)} testid={`pmo-control-dialog-${fam.key}-${a.key}`}
            title={t(`pmoCore.action_${a.key}`)} busy={act.isPending}
            error={act.isError ? errText(act.error, t) : null}
            onSubmit={(dlgReason) => act.mutate({ method: "post", path: a.path(actionDlg.row),
              body: a.body ? a.body(actionDlg.row, dlgReason, dlgValues) : { reason: dlgReason } },
              { onSuccess: () => { toast(t("pmoCore.saved")); setActionDlg(null); } })}>
            {(a.dialog ?? []).map((f) => (
              <label key={f.name} className="block text-sm">{t(`pmoCore.field_${f.name}`, { defaultValue: humanLabel(f.name, t) })}
                {f.kind === "ref" && pickerKindOf(f.refs) ? (
                  <PmoPicker kind={pickerKindOf(f.refs)!} value={dlgValues[f.name] ?? ""}
                    testId={`pmo-control-dialog-field-${f.name}`}
                    onChange={(v) => setDlgValues({ ...dlgValues, [f.name]: v })} />
                ) : (
                  <input className="input mt-1 block w-full"
                    type={f.kind === "number" ? "number" : f.kind === "date" ? "date" : "text"}
                    data-testid={`pmo-control-dialog-field-${f.name}`}
                    value={dlgValues[f.name] ?? ""}
                    onChange={(e) => setDlgValues({ ...dlgValues, [f.name]: e.target.value })} />
                )}
              </label>
            ))}
          </FormDialog>
        );
      })()}
      {(fam.create || editing) && (
        <div className="grid gap-2 sm:grid-cols-3">
          {fam.fields.map((f) => (
            <label key={f.name} className="block text-sm">{t(`pmoCore.field_${f.name}`)}
              {f.name === "comment_id" ? (
                <select className="input mt-1 block w-full" value={values[f.name] ?? ""}
                  data-testid={`pmo-control-field-${fam.key}-${f.name}`}
                  onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}>
                  <option value="" />
                  {rows.map((r) => <option key={String(r.id)} value={String(r.id)}>{String(r.body ?? r.id)}</option>)}
                </select>
              ) : f.kind === "ref" && pickerKindOf(f.refs) ? (
                <PmoPicker kind={pickerKindOf(f.refs)!} value={values[f.name] ?? ""}
                  testId={`pmo-control-field-${fam.key}-${f.name}`}
                  onChange={(v) => setValues({ ...values, [f.name]: v })} />
              ) : f.kind === "select" ? (
                <select className="input mt-1 block w-full" value={values[f.name] ?? (f.options?.[0] ?? "")}
                  onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}>
                  {(f.options ?? []).map((o) => <option key={o} value={o}>{humanValue(o, t, i18n.language)}</option>)}
                </select>
              ) : (
                <input className="input mt-1 block w-full" type={f.kind === "number" ? "number" : f.kind === "date" ? "date" : "text"}
                  value={values[f.name] ?? ""}
                  onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
              )}
            </label>
          ))}
          <label className="block text-sm">{t("pmoCore.reason")}
            <input className="input mt-1 block w-full" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button type="button" className="btn btn-accent self-end" disabled={act.isPending || reason.trim().length < 3}
            data-testid={`pmo-control-save-${fam.key}`} onClick={submit}>
            {editing ? t("pmoCore.save") : t("pmoCore.create")}
          </button>
          {editing && <button type="button" className="btn self-end" onClick={() => setEditing(null)}>{t("pmoCore.cancel")}</button>}
        </div>
      )}
      {act.isError && <p role="alert" className="text-sm text-lateInk">{errText(act.error, t)}</p>}
    </section>
  );
}

export function PmoControl() {
  const { t } = useTranslation();
  const { tab } = useParams();
  const settings = usePmoFeaturesSettings();
  if (!tab || !(PMO_CONTROL_TABS as readonly string[]).includes(tab)) {
    return <Navigate to="/pmo/control/changes" replace />;
  }
  const active = tab as PmoControlTab;
  const s = (settings.data ?? {}) as unknown as Record<string, Record<string, unknown>>;
  const on = TAB_SETTING[active].some((k) => {
    const [section, field] = k.split(".");
    return Boolean(s[section!]?.[field!]);
  });
  return (
    <main className="space-y-4 p-4" data-testid="pmo-control-page">
      <h1 className="text-xl font-bold">{t("pmoCore.control_title")}</h1>
      <nav className="flex flex-wrap gap-2">
        {PMO_CONTROL_TABS.map((x) => (
          <Link key={x} to={`/pmo/control/${x}`} className={x === active ? "btn btn-accent" : "btn"}
            data-testid={`pmo-control-tab-${x}`}>{t(`pmoCore.tab_${x}`)}</Link>
        ))}
      </nav>
      {settings.data && !on ? (
        <section className="card space-y-2 p-4" data-testid="pmo-control-off">
          <p className="text-sm">{t("pmoCore.tab_off")}</p>
          <Link className="text-accent hover:underline" to="/admin/settings/data/features">
            {t("pmoCore.open_switch")}
          </Link>
        </section>
      ) : (
        FAMILIES[active].map((fam) => <FamilyBoard key={fam.key} tab={active} fam={fam} />)
      )}
    </main>
  );
}

export { BOOLS_TAB };
