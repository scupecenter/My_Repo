import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { BoardRow } from "@/api/pmoFeatureBoards";
import { PmoPicker } from "@/components/PmoPicker";
import { useEngineSetting, usePmoCoreAction, usePmoCoreList, useSaveEngineSetting } from "@/api/pmoCore";
import { recommendedMatrix } from "@/components/AuthorityMatrixEditor";
import { errText } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";

/** PMO-12/07: Authority tab on the Steering Committee page — delegations,
 * alternates, revocations with user/role pickers and expiry chips, the
 * recommended authority matrix, and the governance.project_board_*
 * controls. Expiry notices run from the delegation tick (202612310605). */
function expiryChip(row: BoardRow): string {
  const end = String(row.valid_to ?? row.expires_at ?? "");
  if (!end) return "";
  const days = Math.ceil((Date.parse(end) - Date.now()) / 86_400_000);
  return Number.isFinite(days) ? `${end.slice(0, 10)} (${days}d)` : end;
}

export function PmoAuthorityTab() {
  const { t } = useTranslation();
  const toast = useToast();
  const act = usePmoCoreAction();
  const saveSetting = useSaveEngineSetting();
  const boardEnabled = useEngineSetting("governance.project_board_enabled");
  const boardPolicy = useEngineSetting("governance.project_board_default_escalation_policy");
  const boardHighValue = useEngineSetting("governance.project_board_required_for_high_value");
  const delegations = usePmoCoreList("/pmo-baseline/plc-governance/delegations");
  const alternates = usePmoCoreList("/pmo-baseline/plc-governance/alternates");
  const revocations = usePmoCoreList("/pmo-baseline/plc-governance/revocations");
  const [del, setDel] = useState({ delegator_id: "", delegate_id: "", scope_ref: "pmo",
    decision_types: "change", valid_from: "", valid_to: "", amount_ceiling: "" });
  const [alt, setAlt] = useState({ principal_id: "", alternate_id: "", scope_ref: "pmo", activation: "manual" });
  const [rev, setRev] = useState({ subject_id: "", kind: "authority", reassigned_to: "" });
  const [board, setBoard] = useState<{ enabled?: boolean; policy?: string; highValue?: boolean }>({});
  const userSelect = (value: string, onChange: (v: string) => void) => (
    <PmoPicker kind="users" value={value} onChange={onChange} />);
  const list = (rows: BoardRow[] | undefined, action?: (r: BoardRow) => { label: string; path: string }) => (
    <ul className="space-y-1 text-sm">{(rows ?? []).map((r, i) => (
      <li key={String(r.id ?? i)} data-testid="pmo-authority-row">
        {String(r.delegator_id ?? r.principal_id ?? r.subject_id ?? "")} → {String(r.delegate_id ?? r.alternate_id ?? r.reassigned_to ?? "")}
        <span className="chip ms-2">{String(r.status ?? r.kind ?? "")}</span>
        {expiryChip(r) && <span className="chip ms-1">{expiryChip(r)}</span>}
        {action && <button type="button" className="btn ms-2"
          onClick={() => act.mutate({ path: action(r).path, body: { reason: "Authority tab" } },
            { onSuccess: () => toast(t("pmoCore.saved")) })}>{action(r).label}</button>}
      </li>))}</ul>);
  return (
    <section className="card space-y-4 p-4" data-testid="pmo-authority-tab">
      <h2 className="font-bold">{t("pmoCore.authority_title")}</h2>
      <div>
        <h3 className="font-semibold">{t("pmoCore.delegations")}</h3>
        {list(delegations.data, (r) => ({ label: t("pmoCore.revoke"),
          path: `/pmo-baseline/plc-governance/delegations/${r.id}/revoke` }))}
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="block text-sm">{t("pmoCore.from")}{userSelect(del.delegator_id, (v) => setDel({ ...del, delegator_id: v }))}</label>
          <label className="block text-sm">{t("pmoCore.to")}{userSelect(del.delegate_id, (v) => setDel({ ...del, delegate_id: v }))}</label>
          <label className="block text-sm">{t("pmoCore.scope")}
            <input className="input mt-1 block w-full" value={del.scope_ref}
              onChange={(e) => setDel({ ...del, scope_ref: e.target.value })} /></label>
          <label className="block text-sm">{t("pmoCore.decision_types")}
            <input className="input mt-1 block w-full" value={del.decision_types}
              onChange={(e) => setDel({ ...del, decision_types: e.target.value })} /></label>
          <label className="block text-sm">{t("pmoCore.valid_from")}
            <input type="date" className="input mt-1 block w-full" value={del.valid_from}
              onChange={(e) => setDel({ ...del, valid_from: e.target.value })} /></label>
          <label className="block text-sm">{t("pmoCore.valid_to")}
            <input type="date" className="input mt-1 block w-full" value={del.valid_to}
              onChange={(e) => setDel({ ...del, valid_to: e.target.value })} /></label>
          <label className="block text-sm">{t("pmoCore.max_amount")}
            <input type="number" min={0} className="input mt-1 block w-full" value={del.amount_ceiling}
              onChange={(e) => setDel({ ...del, amount_ceiling: e.target.value })} /></label>
          <button type="button" className="btn btn-accent self-end"
            disabled={!del.delegator_id || !del.delegate_id || !del.valid_from || !del.valid_to}
            onClick={() => act.mutate({ path: "/pmo-baseline/plc-governance/delegations", body: {
              reason: "Add delegation", delegator_id: del.delegator_id, delegate_id: del.delegate_id,
              scope_ref: del.scope_ref, decision_types: del.decision_types.split(",").map((x) => x.trim()).filter(Boolean),
              valid_from: del.valid_from, valid_to: del.valid_to,
              amount_ceiling: del.amount_ceiling === "" ? null : Number(del.amount_ceiling) } },
              { onSuccess: () => toast(t("pmoCore.saved")) })}>{t("pmoCore.add_delegation")}</button>
        </div>
      </div>
      <div>
        <h3 className="font-semibold">{t("pmoCore.alternates")}</h3>
        {list(alternates.data, (r) => ({ label: t("pmoCore.activate"),
          path: `/pmo-baseline/plc-governance/alternates/${r.id}/activate` }))}
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="block text-sm">{t("pmoCore.principal")}{userSelect(alt.principal_id, (v) => setAlt({ ...alt, principal_id: v }))}</label>
          <label className="block text-sm">{t("pmoCore.alternate")}{userSelect(alt.alternate_id, (v) => setAlt({ ...alt, alternate_id: v }))}</label>
          <label className="block text-sm">{t("pmoCore.activation")}
            <select className="input mt-1 block w-full" value={alt.activation}
              onChange={(e) => setAlt({ ...alt, activation: e.target.value })}>
              {["manual", "automatic"].map((o) => <option key={o} value={o}>{o}</option>)}
            </select></label>
          <button type="button" className="btn btn-accent self-end" disabled={!alt.principal_id || !alt.alternate_id}
            onClick={() => act.mutate({ path: "/pmo-baseline/plc-governance/alternates",
              body: { reason: "Add alternate", ...alt } },
              { onSuccess: () => toast(t("pmoCore.saved")) })}>{t("pmoCore.add")}</button>
        </div>
      </div>
      <div>
        <h3 className="font-semibold">{t("pmoCore.revocations")}</h3>
        {list(revocations.data)}
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="block text-sm">{t("pmoCore.subject")}{userSelect(rev.subject_id, (v) => setRev({ ...rev, subject_id: v }))}</label>
          <label className="block text-sm">{t("pmoCore.kind")}
            <select className="input mt-1 block w-full" value={rev.kind}
              onChange={(e) => setRev({ ...rev, kind: e.target.value })}>
              {["authority", "delegation", "alternate"].map((o) => <option key={o} value={o}>{o}</option>)}
            </select></label>
          <label className="block text-sm">{t("pmoCore.reassigned_to")}{userSelect(rev.reassigned_to, (v) => setRev({ ...rev, reassigned_to: v }))}</label>
          <button type="button" className="btn btn-accent self-end" disabled={!rev.subject_id}
            onClick={() => act.mutate({ path: "/pmo-baseline/plc-governance/revocations", body: {
              reason: "Revoke authority", subject_id: rev.subject_id, kind: rev.kind,
              reassigned_to: rev.reassigned_to || null } },
              { onSuccess: () => toast(t("pmoCore.saved")) })}>{t("pmoCore.revoke")}</button>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {(["small", "medium", "large"] as const).map((size) => (
          <button key={size} type="button" className="btn"
            onClick={() => saveSetting.mutate({ key: "governance.authority_matrix",
              value: recommendedMatrix(size), reason: "Load recommended authority matrix" },
              { onSuccess: () => toast(t("pmoCore.saved")) })}>
            {t("pmoCore.load_recommended")} ({t(`pmoCore.size_${size}`)})</button>
        ))}
      </div>
      <div className="space-y-2 border-t border-line pt-3" data-testid="steering-project-board-settings">
        <h3 className="font-semibold">{t("pmoCore.project_board")}</h3>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={board.enabled ?? (boardEnabled.data?.value as unknown) === true}
            onChange={(e) => setBoard({ ...board, enabled: e.target.checked })} />
          {t("pmoCore.project_board_enabled")}</label>
        <label className="block text-sm">{t("pmoCore.escalation_policy")}
          <select className="input mt-1 block"
            value={board.policy ?? (typeof boardPolicy.data?.value === "string" ? (boardPolicy.data.value as unknown as string) : "parent_steering")}
            onChange={(e) => setBoard({ ...board, policy: e.target.value })}>
            {["parent_steering", "pmo_then_parent", "manual"].map((o) =>
              <option key={o} value={o}>{t(`pmoCore.board_policy_${o}`)}</option>)}
          </select></label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={board.highValue ?? (boardHighValue.data?.value as unknown) === true}
            onChange={(e) => setBoard({ ...board, highValue: e.target.checked })} />
          {t("pmoCore.project_board_required_for_high_value")}</label>
        <button type="button" className="btn btn-accent" onClick={async () => {
          await saveSetting.mutateAsync({ key: "governance.project_board_enabled",
            value: board.enabled ?? (boardEnabled.data?.value as unknown) === true, reason: "Project board settings" });
          await saveSetting.mutateAsync({ key: "governance.project_board_default_escalation_policy",
            value: board.policy ?? (typeof boardPolicy.data?.value === "string" ? (boardPolicy.data.value as unknown as string) : "parent_steering"),
            reason: "Project board settings" });
          await saveSetting.mutateAsync({ key: "governance.project_board_required_for_high_value",
            value: board.highValue ?? (boardHighValue.data?.value as unknown) === true, reason: "Project board settings" });
          toast(t("pmoCore.saved"));
        }}>{t("pmoCore.save")}</button>
      </div>
      {act.isError && <p role="alert" className="text-sm text-lateInk">{errText(act.error, t)}</p>}
    </section>
  );
}
