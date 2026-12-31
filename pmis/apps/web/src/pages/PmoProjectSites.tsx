import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { usePmoProject } from "@/api/pmoFoundation";
import { QueryFallback } from "@/components/States";
import { PmoSitesTable } from "./PmoSitesTable";
import { PmoMultiPicker } from "@/components/PmoPicker";
import { usePmoCoreAction, usePmoCoreGet } from "@/api/pmoCore";
import { useOrchestrationReadiness } from "@/api/pmoTail";
import { errText } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";

/** The sites of one project (contract 0.15.9643, item 1k): the rows of the project the dashboard linked from, with a return link to /pmo. */
export function PmoProjectSites() {
  const { t, i18n } = useTranslation();
  const { projectId } = useParams();
  const q = usePmoProject(projectId ?? "");
  const act = usePmoCoreAction();
  const toast = useToast();
  const [siteIds, setSiteIds] = useState<string[]>([]);
  const [termReason, setTermReason] = useState("");
  const [actReason, setActReason] = useState("");
  const readiness = useOrchestrationReadiness(projectId ?? "");
  const [terminationId, setTerminationId] = useState("");
  const fit = usePmoCoreGet<Record<string, unknown>>(
    `/pmo/projects/${projectId ?? ""}/strategic-fit`, !!projectId);
  const termination = usePmoCoreGet<Record<string, unknown>>(
    `/pmo/terminations/${terminationId}`, !!terminationId);
  const ar = i18n.language.startsWith("ar");
  if (!q.data)
    return (
      <section className="card p-4" data-testid="page-pmo-project-sites">
        <QueryFallback queries={[q]} testid="pmo-project-sites-loading" />
      </section>
    );
  const p = q.data;
  return (
    <main className="space-y-4 p-4" data-testid="page-pmo-project-sites">
      <h1 className="text-xl font-bold">{ar ? p.name_ar ?? p.name_en : p.name_en}</h1>
      <p className="text-sm">
        <Link className="text-accent hover:underline" to="/pmo" data-testid="pmo-return-to-pmo">
          {t("pmo.return_to_pmo")}
        </Link>
      </p>
      <p className="text-sm text-mute" data-testid="pmo-project-sites-total">
        {t("pmo.project_sites_total", { total: p.sites.length, code: p.code })}
      </p>
      <PmoSitesTable rowTestid="pmo-project-site-row" sites={p.sites.map((s) => ({ ...s, project: p.code }))} />
      <p><Link className="btn" to={`/pmo/gates?kind=project&id=${projectId}`}>{t("pmoCore.open_gates")}</Link></p>
      {p.status === "draft" && (
        <section className="card space-y-2 p-4" data-testid="pmo-project-activate">
          <h2 className="font-bold">{t("pmoCore.activate_project")}</h2>
          {readiness.data && (
            <ul className="space-y-1 text-sm" data-testid="activation-readiness">
              {(Array.isArray(readiness.data.missing) ? readiness.data.missing as string[] : []).map((m) => (
                <li key={m}>{t("pmoCore.missing_item")}: {m}{" "}
                  <Link className="underline" to={m.startsWith("stage_gate") ? `/pmo/gates?kind=project&id=${projectId}`
                    : m === "plc_package" || m.startsWith("initiation_plan") ? `/pmo/initiation?project=${projectId}&code=${p.code}`
                    : m.startsWith("wbs") ? "/pmo/wbs" : "/admin/settings/pmo/overview"}>
                    {t("pmoCore.fix_missing")}</Link></li>))}
              {readiness.data.ready === true && <li>{t("pmoCore.ready")}</li>}
            </ul>)}
          <label className="block text-sm">{t("pmoCore.reason")}
            <input className="input mt-1 block w-full" value={actReason}
              onChange={(e) => setActReason(e.target.value)} /></label>
          <div className="flex gap-2">
            <button type="button" className="btn btn-accent" data-testid="project-activate"
              disabled={actReason.trim().length < 3 || act.isPending}
              onClick={() => act.mutate({ path: `/pmo/projects/${projectId}/activate`,
                body: { reason: actReason.trim() } },
                { onSuccess: () => toast(t("pmoCore.activated")) })}>{t("pmoCore.activate")}</button>
            <Link className="btn" data-testid="project-start-initiation"
              to={`/pmo/initiation?project=${projectId}&code=${p.code}`}>{t("pmoCore.start_initiation")}</Link>
          </div>
        </section>)}
      <section className="card space-y-2 p-4" data-testid="pmo-project-attach-sites">
        <h2 className="font-bold">{t("pmoCore.attach_sites")}</h2>
        <PmoMultiPicker kind="sites" values={siteIds} onChange={setSiteIds} />
        <button type="button" className="btn btn-accent" disabled={!siteIds.length || act.isPending}
          onClick={async () => {
            for (const site_id of siteIds) {
              await act.mutateAsync({ path: `/pmo/projects/${projectId}/sites`,
                body: { reason: "Attach sites", site_id } });
            }
            toast(t("pmoCore.saved")); setSiteIds([]);
          }}>{t("pmoCore.attach_sites")}</button>
      </section>
      <section className="card space-y-2 p-4" data-testid="pmo-project-strategic-fit">
        <h2 className="font-bold">{t("pmoCore.strategic_fit")}</h2>
        <pre className="overflow-x-auto text-sm">{JSON.stringify(fit.data ?? {}, null, 2)}</pre>
      </section>
      <section className="card space-y-2 p-4" data-testid="pmo-project-terminate">
        <h2 className="font-bold">{t("pmoCore.terminate")}</h2>
        <label className="block text-sm">{t("pmoCore.reason")}
          <input className="input mt-1 block w-full" value={termReason}
            onChange={(e) => setTermReason(e.target.value)} /></label>
        <button type="button" className="btn" disabled={termReason.trim().length < 3 || act.isPending}
          onClick={() => act.mutate({ path: `/pmo/projects/${projectId}/terminate`,
            body: { reason: termReason.trim() } },
            { onSuccess: (r) => {
              const row = r as Record<string, unknown>;
              setTerminationId(String(row.id ?? row.termination_id ?? ""));
              toast(t("pmoCore.saved"));
            } })}>{t("pmoCore.terminate")}</button>
        {termination.data && (
          <div data-testid="pmo-termination-steps">
            <pre className="overflow-x-auto text-sm">{JSON.stringify(termination.data, null, 2)}</pre>
            <button type="button" className="btn"
              onClick={() => act.mutate({ path: `/pmo/terminations/${terminationId}/rerun`,
                body: { reason: termReason.trim() || "Rerun termination" } },
                { onSuccess: () => toast(t("pmoCore.saved")) })}>{t("pmoCore.rerun")}</button>
          </div>
        )}
        {act.isError && <p role="alert" className="text-sm text-lateInk">{errText(act.error, t)}</p>}
      </section>
    </main>
  );
}
