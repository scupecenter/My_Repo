import { useState } from "react";
import { useTranslation } from "react-i18next";
import { refOptions, usePmoRefs, type BoardRow } from "@/api/pmoFeatureBoards";
import { usePmoCoreAction, usePmoCoreList } from "@/api/pmoCore";
import { errText } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";

function RebalanceButton({ strategyId }: { strategyId: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const refs = usePmoRefs();
  const act = usePmoCoreAction();
  const [projectId, setProjectId] = useState("");
  const [action, setAction] = useState("hold");
  return (
    <span className="flex flex-wrap items-end gap-2">
      <label className="text-sm">{t("pmoCore.field_project_id")}
        <select className="input ms-1" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="" />
          {refOptions(refs.data, "projects").map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select></label>
      <select className="input" value={action} onChange={(e) => setAction(e.target.value)}>
        {["increase", "decrease", "hold", "terminate"].map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
      <button type="button" className="btn" disabled={!projectId}
        onClick={() => act.mutate({ path: "/pmo/rebalance-runs",
          body: { reason: "Rebalance", strategy_id: strategyId,
            items: [{ project_id: projectId, action, reason: "Rebalance from strategies screen" }] } },
          { onSuccess: () => toast(t("pmoCore.saved")) })}>{t("pmoCore.rebalance")}</button>
    </span>
  );
}

/** PMO-02: /pmo/strategies — create/edit strategies, link goals and
 * benefit-goal links through the existing foundation doors. */
export function PmoStrategies() {
  const { t } = useTranslation();
  const toast = useToast();
  const refs = usePmoRefs();
  const list = usePmoCoreList("/pmo/strategies");
  const act = usePmoCoreAction();
  const [form, setForm] = useState({ code: "", name_en: "", name_ar: "", horizon: "", status: "draft" });
  const [editing, setEditing] = useState<BoardRow | null>(null);
  const [goalId, setGoalId] = useState("");
  const [benefit, setBenefit] = useState({ benefit_id: "", goal_id: "" });
  const goals = refOptions(refs.data, "goals");
  const save = () => act.mutate({
    method: editing ? "put" : "post",
    path: editing ? `/pmo/strategies/${editing.id}` : "/pmo/strategies",
    body: { reason: "PMO strategies", ...form, horizon: form.horizon || null },
  }, { onSuccess: () => { toast(t("pmoCore.saved")); setEditing(null); } });
  return (
    <main className="space-y-4 p-4" data-testid="pmo-strategies-page">
      <h1 className="text-xl font-bold">{t("pmoCore.strategies_title")}</h1>
      {!list.data && <QueryFallback queries={[list]} testid="pmo-strategies-loading" />}
      <ul className="space-y-2">
        {(list.data ?? []).map((r) => (
          <li key={String(r.id)} className="card space-y-2 p-3" data-testid="pmo-strategy-row">
            <span className="font-semibold">{String(r.code ?? "")} — {String(r.name_en ?? r.name_ar ?? "")}</span>
            <span className="chip ms-2">{String(r.status ?? "")}</span>
            <div className="flex flex-wrap items-end gap-2">
              <button type="button" className="btn" onClick={() => {
                setEditing(r);
                setForm({ code: String(r.code ?? ""), name_en: String(r.name_en ?? ""),
                  name_ar: String(r.name_ar ?? ""), horizon: String(r.horizon ?? ""),
                  status: String(r.status ?? "draft") });
              }}>{t("pmoCore.edit")}</button>
              <label className="text-sm">{t("pmoCore.goal")}
                <select className="input ms-1" value={goalId} onChange={(e) => setGoalId(e.target.value)}>
                  <option value="" />{goals.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select></label>
              <button type="button" className="btn" disabled={!goalId}
                onClick={() => act.mutate({ path: `/pmo/strategies/${r.id}/goals`,
                  body: { reason: "Link goal", goal_id: goalId } },
                  { onSuccess: () => toast(t("pmoCore.saved")) })}>{t("pmoCore.link_goal")}</button>
              <button type="button" className="btn" disabled={!goalId}
                onClick={() => act.mutate({ path: `/pmo/strategies/${r.id}/goals/remove`,
                  body: { reason: "Unlink goal", goal_id: goalId } },
                  { onSuccess: () => toast(t("pmoCore.saved")) })}>{t("pmoCore.unlink_goal")}</button>
              <RebalanceButton strategyId={String(r.id)} />
            </div>
          </li>
        ))}
      </ul>
      <section className="card grid gap-2 p-4 sm:grid-cols-3" data-testid="pmo-strategy-form">
        {(["code", "name_en", "name_ar", "horizon"] as const).map((f) => (
          <label key={f} className="block text-sm">{t(`pmoCore.field_${f}`)}
            <input className="input mt-1 block w-full" value={form[f]}
              onChange={(e) => setForm({ ...form, [f]: e.target.value })} /></label>
        ))}
        <label className="block text-sm">{t("pmoCore.field_status")}
          <select className="input mt-1 block w-full" value={form.status}
            onChange={(e) => setForm({ ...form, status: e.target.value })}>
            {["draft", "active", "archived"].map((o) => <option key={o} value={o}>{o}</option>)}
          </select></label>
        <button type="button" className="btn btn-accent self-end" onClick={save} disabled={act.isPending}>
          {editing ? t("pmoCore.save") : t("pmoCore.create")}</button>
      </section>
      <section className="card grid gap-2 p-4 sm:grid-cols-3" data-testid="pmo-benefit-goal-link">
        <h2 className="font-bold sm:col-span-3">{t("pmoCore.benefit_goal_link")}</h2>
        <label className="block text-sm">{t("pmoCore.benefit")}
          <select className="input mt-1 block w-full" value={benefit.benefit_id}
            onChange={(e) => setBenefit({ ...benefit, benefit_id: e.target.value })}>
            <option value="" />
            {refOptions(refs.data, "benefits").map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select></label>
        <label className="block text-sm">{t("pmoCore.goal")}
          <select className="input mt-1 block w-full" value={benefit.goal_id}
            onChange={(e) => setBenefit({ ...benefit, goal_id: e.target.value })}>
            <option value="" />{goals.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select></label>
        <button type="button" className="btn btn-accent self-end" disabled={!benefit.benefit_id || !benefit.goal_id}
          onClick={() => act.mutate({ path: "/pmo/benefit-goal-links",
            body: { reason: "Benefit goal link", ...benefit, measurement_source: "PMO strategies screen" } },
            { onSuccess: () => toast(t("pmoCore.saved")) })}>{t("pmoCore.link_goal")}</button>
      </section>
      {act.isError && <p role="alert" className="text-sm text-lateInk">{errText(act.error, t)}</p>}
    </main>
  );
}
