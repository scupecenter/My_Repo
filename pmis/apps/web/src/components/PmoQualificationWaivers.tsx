import { useState } from "react";
import { useTranslation } from "react-i18next";
import { refOptions, usePmoRefs } from "@/api/pmoFeatureBoards";
import { usePmoCoreAction, usePmoCoreList } from "@/api/pmoCore";
import { errText } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";

/** PMO-12: qualification waivers/exemptions on the allocation page. */
export function PmoQualificationWaivers() {
  const { t } = useTranslation();
  const toast = useToast();
  const refs = usePmoRefs();
  const act = usePmoCoreAction();
  const waivers = usePmoCoreList("/pmo/allocations/qualification-waivers");
  const exemptions = usePmoCoreList("/pmo/allocations/qualification-exemptions");
  const [form, setForm] = useState({ person_id: "", skill_code: "", authority: "steering_board",
    valid_from: "", valid_until: "", reason: "" });
  const grant = (path: string) => act.mutate({ path, body: { ...form } },
    { onSuccess: () => toast(t("pmoCore.saved")) });
  const rows = (data: typeof waivers.data, base: string) => (
    <ul className="space-y-1 text-sm">{(data ?? []).map((r, i) => (
      <li key={String(r.id ?? i)}>{String(r.person_id ?? "")} · {String(r.skill_code ?? "")}
        <span className="chip ms-2">{String(r.valid_until ?? r.status ?? "")}</span>
        <button type="button" className="btn ms-2" disabled={form.reason.trim().length < 3}
          onClick={() => act.mutate({ path: `${base}/${r.id}/revoke`, body: { reason: form.reason } },
            { onSuccess: () => toast(t("pmoCore.saved")) })}>{t("pmoCore.revoke")}</button>
      </li>))}</ul>);
  return (
    <section className="card space-y-3 p-4" data-testid="pmo-qualification-waivers">
      <h2 className="font-bold">{t("pmoCore.qualification_waivers")}</h2>
      {rows(waivers.data, "/pmo/allocations/qualification-waivers")}
      <h3 className="font-semibold">{t("pmoCore.qualification_exemptions")}</h3>
      {rows(exemptions.data, "/pmo/allocations/qualification-exemptions")}
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="block text-sm">{t("pmoCore.person")}
          <select className="input mt-1 block w-full" value={form.person_id}
            onChange={(e) => setForm({ ...form, person_id: e.target.value })}>
            <option value="" />
            {refOptions(refs.data, "users", "members", "people").map((o) =>
              <option key={o.id} value={o.id}>{o.label}</option>)}
          </select></label>
        <label className="block text-sm">{t("pmoCore.skill_code")}
          <input className="input mt-1 block w-full" value={form.skill_code}
            onChange={(e) => setForm({ ...form, skill_code: e.target.value })} /></label>
        <label className="block text-sm">{t("pmoCore.authority")}
          <select className="input mt-1 block w-full" value={form.authority}
            onChange={(e) => setForm({ ...form, authority: e.target.value })}>
            {["executive_sponsor", "steering_board"].map((o) => <option key={o} value={o}>{o}</option>)}
          </select></label>
        <label className="block text-sm">{t("pmoCore.valid_from")}
          <input type="date" className="input mt-1 block w-full" value={form.valid_from}
            onChange={(e) => setForm({ ...form, valid_from: e.target.value })} /></label>
        <label className="block text-sm">{t("pmoCore.valid_to")}
          <input type="date" className="input mt-1 block w-full" value={form.valid_until}
            onChange={(e) => setForm({ ...form, valid_until: e.target.value })} /></label>
        <label className="block text-sm">{t("pmoCore.reason")}
          <input className="input mt-1 block w-full" value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
        <button type="button" className="btn btn-accent self-end"
          disabled={!form.person_id || !form.skill_code || form.reason.trim().length < 3}
          onClick={() => grant("/pmo/allocations/qualification-waivers")}>{t("pmoCore.grant_waiver")}</button>
        <button type="button" className="btn self-end"
          disabled={!form.person_id || !form.skill_code || form.reason.trim().length < 3}
          onClick={() => grant("/pmo/allocations/qualification-exemptions")}>{t("pmoCore.grant_exemption")}</button>
      </div>
      {act.isError && <p role="alert" className="text-sm text-lateInk">{errText(act.error, t)}</p>}
    </section>
  );
}
