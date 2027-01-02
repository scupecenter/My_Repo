import { useState } from "react";
import { useTranslation } from "react-i18next";
import { refOptions, usePmoRefs } from "@/api/pmoFeatureBoards";
import { usePmoCoreGet } from "@/api/pmoCore";
import { Table } from "@/components/Table";

/** PMO-13: authority matrix table editor — kind, approver/recommender/
 * notify role multi-selects with source (committee:/system:), amount,
 * currency, days, tolerance %, always-committee. No JSON on screen.
 * Recommended presets and a test-a-decision box over the route door. */
interface AuthorityRow {
  kind: string; approver_roles: string[]; recommender_roles: string[]; notify_roles: string[];
  max_amount: number | null; currency: string | null; max_schedule_days: number | null;
  tolerance_pct: number; always_committee: boolean;
}
export interface AuthorityMatrix { enabled: boolean; rows: AuthorityRow[] }

const AUTHORITY_KINDS = ["business_case", "charter", "plan", "report", "risk", "change",
  "gate", "gate_pmbok", "gate_prince2", "waiver", "reprioritization", "investment", "document", "other"];
const AUTHORITY_ROLES = [
  "committee:chair", "committee:vice_chair", "committee:member", "committee:sponsor",
  "committee:pmo_secretary", "committee:presenter", "committee:observer",
  "system:PMO_MANAGER", "system:SYSTEM_ADMIN", "system:PROJECT_MANAGER", "system:PROGRAMME_MANAGER",
];

export function recommendedMatrix(size: "small" | "medium" | "large"): AuthorityMatrix {
  const limit = size === "small" ? 10000 : size === "medium" ? 50000 : 250000;
  return { enabled: true, rows: AUTHORITY_KINDS.map((kind) => ({
    kind,
    approver_roles: kind.startsWith("gate") ? ["committee:chair"] : ["system:PMO_MANAGER"],
    recommender_roles: ["committee:pmo_secretary"],
    notify_roles: ["committee:sponsor", "committee:pmo_secretary"],
    max_amount: kind.startsWith("gate") ? null : limit, currency: "LYD",
    max_schedule_days: kind.startsWith("gate") ? null : 14, tolerance_pct: 0,
    always_committee: kind.startsWith("gate"),
  })) };
}

function RoleSelect({ value, onChange, label }: {
  value: string[]; onChange: (v: string[]) => void; label: string;
}) {
  return (
    <label className="block text-xs">{label}
      <select multiple className="input mt-1 block w-full" value={value}
        onChange={(e) => onChange([...e.target.selectedOptions].map((o) => o.value))}>
        {AUTHORITY_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
      </select></label>
  );
}

export function AuthorityMatrixEditor({ value, onChange }: {
  value: AuthorityMatrix; onChange: (m: AuthorityMatrix) => void;
}) {
  const { t } = useTranslation();
  const refs = usePmoRefs();
  const [test, setTest] = useState({ kind: "change", amount: "40000", currency: "LYD" });
  const route = usePmoCoreGet<Record<string, unknown>>(
    `/pmo/governance/authority-route?kind=${test.kind}&amount=${test.amount}&currency=${test.currency}`, false);
  // Stored settings may predate the matrix shape ({} or partial rows);
  // normalize before rendering/editing so a missing array never crashes.
  const rows: AuthorityRow[] = (Array.isArray(value?.rows) ? value.rows : []).map((r) => ({
    ...r,
    approver_roles: Array.isArray(r?.approver_roles) ? r.approver_roles : [],
    recommender_roles: Array.isArray(r?.recommender_roles) ? r.recommender_roles : [],
    notify_roles: Array.isArray(r?.notify_roles) ? r.notify_roles : [],
    tolerance_pct: typeof r?.tolerance_pct === "number" ? r.tolerance_pct : 0,
    always_committee: r?.always_committee === true,
  }));
  const edit = (i: number, patch: Partial<AuthorityRow>) =>
    onChange({ ...value, enabled: value?.enabled === true, rows: rows.map((r, k) => (k === i ? { ...r, ...patch } : r)) });
  const users = refOptions(refs.data, "users", "members");
  return (
    <div className="space-y-3" data-testid="authority-matrix-editor">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={value?.enabled === true}
            onChange={(e) => onChange({ ...value, enabled: e.target.checked, rows })} />
          {t("pmoCore.matrix_enabled")}</label>
        {(["small", "medium", "large"] as const).map((size) => (
          <button key={size} type="button" className="btn"
            onClick={() => onChange(recommendedMatrix(size))}>
            {t("pmoCore.load_recommended")} ({t(`pmoCore.size_${size}`)})</button>
        ))}
      </div>
      {users.length === 0 && <p role="alert" className="text-sm text-lateInk">{t("pmoCore.role_no_user_warn")}</p>}
      <div className="overflow-x-auto"><Table caption={t("pmoCore.matrix_enabled")} className="w-full text-sm">
        <thead><tr>
          <th className="text-start">{t("pmoCore.kind")}</th><th>{t("pmoCore.approvers")}</th>
          <th>{t("pmoCore.recommenders")}</th><th>{t("pmoCore.notify")}</th>
          <th>{t("pmoCore.max_amount")}</th><th>{t("pmoCore.currency")}</th>
          <th>{t("pmoCore.max_days")}</th><th>{t("pmoCore.tolerance")}</th>
          <th>{t("pmoCore.always_committee")}</th></tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={r.kind} data-testid={`authority-row-${r.kind}`}>
            <td className="font-semibold">{r.kind}</td>
            <td><RoleSelect label="" value={r.approver_roles} onChange={(v) => edit(i, { approver_roles: v })} /></td>
            <td><RoleSelect label="" value={r.recommender_roles} onChange={(v) => edit(i, { recommender_roles: v })} /></td>
            <td><RoleSelect label="" value={r.notify_roles} onChange={(v) => edit(i, { notify_roles: v })} /></td>
            <td><input type="number" min={0} className="input w-28" value={r.max_amount ?? ""}
              onChange={(e) => edit(i, { max_amount: e.target.value === "" ? null : Number(e.target.value) })} /></td>
            <td><input className="input w-20" maxLength={3} value={r.currency ?? ""}
              onChange={(e) => edit(i, { currency: e.target.value.toUpperCase() || null })} /></td>
            <td><input type="number" min={0} className="input w-20" value={r.max_schedule_days ?? ""}
              onChange={(e) => edit(i, { max_schedule_days: e.target.value === "" ? null : Number(e.target.value) })} /></td>
            <td><input type="number" min={0} max={100} className="input w-20" value={r.tolerance_pct}
              onChange={(e) => edit(i, { tolerance_pct: Number(e.target.value) })} /></td>
            <td><input type="checkbox" checked={r.always_committee}
              onChange={(e) => edit(i, { always_committee: e.target.checked })} /></td>
          </tr>))}</tbody>
      </Table></div>
      <div className="flex flex-wrap items-end gap-2" data-testid="authority-test-decision">
        <h3 className="font-semibold">{t("pmoCore.test_decision")}</h3>
        <select className="input" value={test.kind} onChange={(e) => setTest({ ...test, kind: e.target.value })}>
          {AUTHORITY_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}</select>
        <input type="number" className="input w-32" value={test.amount}
          onChange={(e) => setTest({ ...test, amount: e.target.value })} />
        <input className="input w-20" maxLength={3} value={test.currency}
          onChange={(e) => setTest({ ...test, currency: e.target.value.toUpperCase() })} />
        <button type="button" className="btn" onClick={() => void route.refetch()}>{t("pmoCore.test_decision")}</button>
        {route.data && <span className="text-sm">{JSON.stringify(route.data)}</span>}
      </div>
    </div>
  );
}
