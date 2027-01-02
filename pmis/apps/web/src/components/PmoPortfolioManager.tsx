import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { usePmoPortfolios, usePmoSettings } from "@/api/pmoFoundation";
import { refOptions, usePmoRefs, type BoardRow } from "@/api/pmoFeatureBoards";
import { usePmoCoreAction, usePmoCoreList } from "@/api/pmoCore";
import { api } from "@/api/client";
import { errText } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";

/** PMO-02: portfolio management on the existing PMO page — new/edit
 * portfolio, Members, Board and Projects drawers. Buttons hide by the
 * server operator rights (pmo.settings.portfolio.operator_*). */
function Drawer({ portfolioId, kind }: { portfolioId: string; kind: "members" | "board" | "projects" }) {
  const { t } = useTranslation();
  const toast = useToast();
  const refs = usePmoRefs();
  const act = usePmoCoreAction();
  const path = kind === "projects" ? `/pmo/portfolios/${portfolioId}/projects`
    : `/pmo/portfolios/${portfolioId}/${kind}`;
  const list = usePmoCoreList(path);
  const [pick, setPick] = useState("");
  const [level, setLevel] = useState("viewer");
  const options = kind === "projects" ? refOptions(refs.data, "projects") : refOptions(refs.data, "users", "members");
  const add = async () => {
    if (kind === "projects") {
      const proj = await api.get<Record<string, unknown>>(`/pmo/projects/${pick}`);
      act.mutate({ path: `/pmo/projects/${pick}`, method: "put",
        body: { reason: "Assign project to portfolio", code: proj.code, name_en: proj.name_en,
          name_ar: proj.name_ar, status: proj.status ?? "active", portfolio_id: portfolioId } },
        { onSuccess: () => toast(t("pmoCore.saved")) });
      return;
    }
    act.mutate({ path, body: kind === "members"
      ? { reason: "Portfolio member", user_id: pick, level }
      : { reason: "Portfolio board", user_id: pick, seat: level === "secretary" ? "member" : level } },
      { onSuccess: () => toast(t("pmoCore.saved")) });
  };
  return (
    <div className="space-y-2 border-t border-line pt-2" data-testid={`pmo-portfolio-${kind}`}>
      <ul className="text-sm">
        {(list.data ?? []).map((r: BoardRow, i: number) => (
          <li key={String(r.id ?? r.user_id ?? i)} className="flex items-center gap-2">
            <span>{String(r.name_en ?? r.name ?? r.email ?? r.code ?? r.user_id ?? r.id ?? "")}</span>
            <span className="chip">{String(r.level ?? r.role ?? r.status ?? "")}</span>
            {kind !== "projects" && (
              <button type="button" className="btn" onClick={() => act.mutate({
                path: `${path}/remove`, body: { reason: "Remove", user_id: r.user_id ?? r.id },
              }, { onSuccess: () => toast(t("pmoCore.saved")) })}>{t("pmoCore.remove")}</button>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">{t(kind === "projects" ? "pmoCore.field_project_id" : "pmoCore.field_user_id")}
          <select className="input ms-1" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="" />{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select></label>
        {kind !== "projects" && (
          <select className="input" value={level} onChange={(e) => setLevel(e.target.value)}>
            {(kind === "members" ? ["executive", "pmo", "delivery", "operator", "viewer"]
              : ["chair", "member", "secretary"]).map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        )}
        <button type="button" className="btn" disabled={!pick || act.isPending} onClick={add}>
          {t("pmoCore.add")}</button>
      </div>
      {act.isError && <p role="alert" className="text-sm text-lateInk">{errText(act.error, t)}</p>}
    </div>
  );
}

export function PmoPortfolioManager() {
  const { t } = useTranslation();
  const toast = useToast();
  const portfolios = usePmoPortfolios();
  const settings = usePmoSettings();
  const act = usePmoCoreAction();
  const [form, setForm] = useState({ code: "", name_en: "", name_ar: "", is_default: false });
  const [editing, setEditing] = useState<BoardRow | null>(null);
  const [drawer, setDrawer] = useState<{ id: string; kind: "members" | "board" | "projects" } | null>(null);
  const rights = ((settings.data as unknown as Record<string, unknown> | undefined)?.settings
    ?? settings.data ?? {}) as Record<string, unknown>;
  const portfolioRights = (rights.portfolio ?? {}) as Record<string, unknown>;
  const canMembers = portfolioRights.operator_can_manage_members !== false;
  const canProjects = portfolioRights.operator_can_assign_projects !== false;
  const rows = ((portfolios.data as unknown as { items?: BoardRow[] } | undefined)?.items
    ?? (Array.isArray(portfolios.data) ? (portfolios.data as unknown as BoardRow[]) : []));
  const save = () => act.mutate({
    method: editing ? "put" : "post",
    path: editing ? `/pmo/portfolios/${editing.id}` : "/pmo/portfolios",
    body: { reason: "Portfolio", ...form },
  }, { onSuccess: () => { toast(t("pmoCore.saved")); setEditing(null); } });
  return (
    <section className="card space-y-3 p-4" data-testid="pmo-portfolio-manager">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold">{t("pmoCore.portfolios_title")}</h2>
        <Link className="btn" to="/pmo/strategies">{t("pmoCore.strategies_title")}</Link>
        <Link className="btn" to="/pmo/control/changes">{t("pmoCore.control_title")}</Link>
      </div>
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={String(r.id)} className="border-t border-line pt-2" data-testid="pmo-portfolio-row">
            <span className="font-semibold">{String(r.code ?? "")} — {String(r.name_en ?? r.name_ar ?? "")}</span>
            <span className="ms-2 inline-flex flex-wrap gap-1">
              <button type="button" className="btn" onClick={() => {
                setEditing(r);
                setForm({ code: String(r.code ?? ""), name_en: String(r.name_en ?? ""),
                  name_ar: String(r.name_ar ?? ""), is_default: Boolean(r.is_default) });
              }}>{t("pmoCore.edit")}</button>
              {canMembers && <button type="button" className="btn"
                onClick={() => setDrawer({ id: String(r.id), kind: "members" })}>{t("pmoCore.members")}</button>}
              {canMembers && <button type="button" className="btn"
                onClick={() => setDrawer({ id: String(r.id), kind: "board" })}>{t("pmoCore.board")}</button>}
              {canProjects && <button type="button" className="btn"
                onClick={() => setDrawer({ id: String(r.id), kind: "projects" })}>{t("pmoCore.projects")}</button>}
            </span>
            {drawer?.id === String(r.id) && <Drawer portfolioId={drawer.id} kind={drawer.kind} />}
          </li>
        ))}
      </ul>
      <div className="grid gap-2 sm:grid-cols-4">
        {(["code", "name_en", "name_ar"] as const).map((f) => (
          <label key={f} className="block text-sm">{t(`pmoCore.field_${f}`)}
            <input className="input mt-1 block w-full" value={form[f]}
              onChange={(e) => setForm({ ...form, [f]: e.target.value })} /></label>
        ))}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.is_default}
            onChange={(e) => setForm({ ...form, is_default: e.target.checked })} />
          {t("pmoCore.is_default")}</label>
        <button type="button" className="btn btn-accent self-end" onClick={save} disabled={act.isPending}
          data-testid="pmo-portfolio-save">
          {editing ? t("pmoCore.save") : t("pmoCore.new_portfolio")}</button>
      </div>
      {act.isError && <p role="alert" className="text-sm text-lateInk">{errText(act.error, t)}</p>}
    </section>
  );
}
