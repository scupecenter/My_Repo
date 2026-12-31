import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useRolloutAction, useRolloutMetrics, useRolloutPlans, useRolloutSettings,
} from "@/api/rolloutPlan";
import { ScheduleExchangePanel } from '@/components/ScheduleExchangePanel'; // FEAT-24

/**
 * ISDP-01 Rollout Plan / One Plan panel (9799) on the one PMO page: live metrics,
 * staged plan versions with their preview Diff, and the governed path
 * import -> preview -> approve/reject (never the creator) -> apply, which generates
 * each site's tasks and WBS nodes idempotently. While the rollout switch is off the
 * panel renders nothing; enabling lives in Settings > Data > Rollout plan.
 */
export function RolloutPlanPanel() {
  const { t } = useTranslation();
  const settings = useRolloutSettings();
  const on = settings.data?.settings?.enabled === true
    && settings.data?.settings?.dashboard?.show_in_pmo !== false;
  const plans = useRolloutPlans(on);
  const metrics = useRolloutMetrics(on);
  const act = useRolloutAction();
  const [error, setError] = useState("");
  if (!on) return null;
  const run = (path: string, body: Record<string, unknown>) => {
    setError("");
    act.mutate({ path, body }, { onError: (e) => setError(e instanceof Error ? e.message : String(e)) });
  };
  const diffText = (diff?: Record<string, number>) => diff
    ? ["create", "update", "unchanged", "skip_done", "conflict", "error"]
        .map((k) => `${t(`rolloutPlan.diff_${k}`)} ${diff[k] ?? 0}`).join(" · ")
    : "";
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="rollout-plan-panel">
      <div>
        <h2 className="font-bold">{t("rolloutPlan.title")}</h2>
        <p className="text-sm text-mute">{t("rolloutPlan.note")}</p>
      </div>
      {metrics.data && (
        <p className="text-sm" data-testid="rollout-metrics">
          {t("rolloutPlan.generated_tasks")} {metrics.data.generated_tasks} ·{" "}
          {t("rolloutPlan.generated_wbs")} {metrics.data.generated_wbs_nodes} ·{" "}
          {t("rolloutPlan.error_lines")} {metrics.data.error_lines}
        </p>
      )}
      <ScheduleExchangePanel />
      <form className="grid gap-3 sm:grid-cols-2" data-testid="rollout-import"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          let lines: unknown;
          try { lines = JSON.parse(String(fd.get("lines") ?? "[]")); }
          catch { setError(t("rolloutPlan.lines_invalid")); return; }
          run("/pmo/rollout-plans/import", {
            project_id: String(fd.get("project_id") ?? ""),
            code: String(fd.get("code") ?? ""),
            name_en: String(fd.get("name_en") ?? ""),
            source_kind: "file",
            source_name: String(fd.get("source_name") ?? "") || null,
            idempotency_key: String(fd.get("idempotency_key") ?? ""),
            reason: String(fd.get("reason") ?? ""),
            lines,
          });
        }}>
        <label className="block text-sm">{t("rolloutPlan.project_id")}
          <input name="project_id" required className="input mt-1 block w-full" data-testid="rollout-project" /></label>
        <label className="block text-sm">{t("rolloutPlan.code")}
          <input name="code" required className="input mt-1 block w-full" data-testid="rollout-code" /></label>
        <label className="block text-sm">{t("rolloutPlan.name")}
          <input name="name_en" required className="input mt-1 block w-full" data-testid="rollout-name" /></label>
        <label className="block text-sm">{t("rolloutPlan.source_name")}
          <input name="source_name" className="input mt-1 block w-full" /></label>
        <label className="block text-sm">{t("rolloutPlan.idempotency_key")}
          <input name="idempotency_key" required minLength={8} className="input mt-1 block w-full" /></label>
        <label className="block text-sm">{t("rolloutPlan.reason")}
          <input name="reason" required minLength={3} className="input mt-1 block w-full" /></label>
        <label className="block text-sm sm:col-span-2">{t("rolloutPlan.lines")}
          <textarea name="lines" required rows={6} className="input mt-1 block w-full font-mono text-xs"
            data-testid="rollout-lines"
            placeholder='[{"site_code":"S1","activity_code":"SURVEY","planned_start":"2027-01-01","duration_days":5}]' /></label>
        <button type="submit" className="btn btn-accent self-end" data-testid="rollout-import-save"
          disabled={act.isPending}>{t("rolloutPlan.import")}</button>
      </form>
      {error && <p className="text-sm text-danger" data-testid="rollout-error">{error}</p>}
      <ul className="space-y-2 text-sm" data-testid="rollout-plans">
        {(plans.data?.items ?? []).map((p) => (
          <li key={p.id} className="border-t border-line pt-2">
            <span className="font-semibold">{p.code} v{p.version_no}</span> · {p.name_en} · {p.status}
            {" "}· {p.source_kind}
            {p.diff && Object.keys(p.diff).length > 0 && <span> · {diffText(p.diff)}</span>}
            <span className="ms-2 inline-flex flex-wrap gap-1">
              {(p.status === "draft" || p.status === "previewed") && (
                <button type="button" className="btn" data-testid={`rollout-preview-${p.id}`}
                  onClick={() => run(`/pmo/rollout-plans/${p.id}/preview`, {})}>{t("rolloutPlan.preview")}</button>)}
              {p.status === "previewed" && (<>
                <button type="button" className="btn" data-testid={`rollout-approve-${p.id}`}
                  onClick={() => run(`/pmo/rollout-plans/${p.id}/decide`,
                    { decision: "approved", reason: "Human approval in PMO rollout panel" })}>{t("rolloutPlan.approve")}</button>
                <button type="button" className="btn" data-testid={`rollout-reject-${p.id}`}
                  onClick={() => run(`/pmo/rollout-plans/${p.id}/decide`,
                    { decision: "rejected", reason: "Human rejection in PMO rollout panel" })}>{t("rolloutPlan.reject")}</button>
              </>)}
              {p.status === "approved" && (
                <button type="button" className="btn btn-accent" data-testid={`rollout-apply-${p.id}`}
                  onClick={() => run(`/pmo/rollout-plans/${p.id}/apply`,
                    { reason: "Apply approved rollout plan from PMO panel" })}>{t("rolloutPlan.apply")}</button>)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
