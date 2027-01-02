import { useTranslation } from "react-i18next";
import { useRolloutSettings, useRolloutSettingsSave } from "@/api/rolloutPlan";
import { Select } from '@/components/ui/Select';

/**
 * ISDP-01 rollout settings (9799): the whole pmo.rollout document with a toggle per
 * behaviour switch, System Admin + reason + If-Match, audited in the database door.
 * Safety switches (never touch done, AI draft only, AI needs a human) are shown locked on.
 * Scoped overrides (portfolio / project / site type) save through the overrides door.
 */
export function RolloutPlanSettings() {
  const { t } = useTranslation();
  const settings = useRolloutSettings();
  const save = useRolloutSettingsSave();
  if (!settings.data) return null;
  const s = settings.data.settings;
  const check = (name: string, label: string, value: boolean | undefined, disabled = false) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={value} disabled={disabled}
        data-testid={`rollout-set-${name}`} />{label}
    </label>);
  const num = (name: string, label: string, value: number | undefined) => (
    <label className="block text-sm">{label}
      <input type="number" name={name} defaultValue={value} className="input mt-1 block w-full"
        data-testid={`rollout-set-${name}`} />
    </label>);
  return (
    <section className="card space-y-4 p-4" data-testid="rollout-plan-settings">
      <div>
        <h2 className="font-bold">{t("rolloutPlan.settings_title")}</h2>
        <p className="text-sm text-mute">{t("rolloutPlan.settings_note")}</p>
      </div>
      <form className="grid gap-3 sm:grid-cols-3" data-testid="rollout-settings-form"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const v = Object.fromEntries([...fd.entries()].map(([k, val]) => [k, String(val)]));
          const on = (k: string) => k in v;
          save.mutate({ version: settings.data!.version, body: {
            reason: v.reason, enabled: on("enabled"),
            import: { max_lines: Math.trunc(Number(v.max_lines)),
              require_source_hash: on("require_source_hash"),
              allow_unmatched_sites: on("allow_unmatched_sites"),
              duplicate_policy: v.duplicate_policy },
            generation: { create_task_instances: on("create_task_instances"),
              create_wbs_nodes: on("create_wbs_nodes"), require_wbs_enabled: on("require_wbs_enabled"),
              update_planned_dates: on("update_planned_dates"), never_touch_done: true,
              hide_removed_lines: on("hide_removed_lines") },
            approval: { require_approval: on("require_approval"),
              separation_of_duties: on("separation_of_duties"), ai_draft_requires_human: true },
            notifications: { notify_on_preview: on("notify_on_preview"),
              notify_on_approved: on("notify_on_approved"), notify_on_applied: on("notify_on_applied"),
              notify_project_members: on("notify_project_members"),
              notify_system_admins: on("notify_system_admins") },
            ai: { enabled: on("ai_enabled"), draft_only: true },
            dashboard: { show_in_pmo: on("show_in_pmo") },
            retention: { keep_versions: Math.trunc(Number(v.keep_versions)) },
          } });
        }}>
        {check("enabled", t("rolloutPlan.enabled"), s.enabled)}
        {check("require_source_hash", t("rolloutPlan.require_source_hash"), s.import?.require_source_hash)}
        {check("allow_unmatched_sites", t("rolloutPlan.allow_unmatched"), s.import?.allow_unmatched_sites)}
        {check("create_task_instances", t("rolloutPlan.create_tasks"), s.generation?.create_task_instances)}
        {check("create_wbs_nodes", t("rolloutPlan.create_wbs"), s.generation?.create_wbs_nodes)}
        {check("require_wbs_enabled", t("rolloutPlan.require_wbs"), s.generation?.require_wbs_enabled)}
        {check("update_planned_dates", t("rolloutPlan.update_dates"), s.generation?.update_planned_dates)}
        {check("never_touch_done", t("rolloutPlan.never_touch_done"), true, true)}
        {check("hide_removed_lines", t("rolloutPlan.hide_removed"), s.generation?.hide_removed_lines)}
        {check("require_approval", t("rolloutPlan.require_approval"), s.approval?.require_approval)}
        {check("separation_of_duties", t("rolloutPlan.separation"), s.approval?.separation_of_duties)}
        {check("ai_draft_requires_human", t("rolloutPlan.ai_human"), true, true)}
        {check("notify_on_preview", t("rolloutPlan.notify_preview"), s.notifications?.notify_on_preview)}
        {check("notify_on_approved", t("rolloutPlan.notify_approved"), s.notifications?.notify_on_approved)}
        {check("notify_on_applied", t("rolloutPlan.notify_applied"), s.notifications?.notify_on_applied)}
        {check("notify_project_members", t("rolloutPlan.notify_members"), s.notifications?.notify_project_members)}
        {check("notify_system_admins", t("rolloutPlan.notify_admins"), s.notifications?.notify_system_admins)}
        {check("ai_enabled", t("rolloutPlan.ai_enabled"), s.ai?.enabled)}
        {check("show_in_pmo", t("rolloutPlan.show_in_pmo"), s.dashboard?.show_in_pmo)}
        {num("max_lines", t("rolloutPlan.max_lines"), s.import?.max_lines)}
        {num("keep_versions", t("rolloutPlan.keep_versions"), s.retention?.keep_versions)}
        <label className="block text-sm">{t("rolloutPlan.duplicate_policy")}
          <Select name="duplicate_policy" defaultValue={s.import?.duplicate_policy ?? "reject"}
            className="input mt-1 block w-full" data-testid="rollout-set-duplicate_policy">
            <option value="reject">{t("rolloutPlan.duplicate_reject")}</option>
            <option value="skip">{t("rolloutPlan.duplicate_skip")}</option>
          </Select>
        </label>
        <label className="block text-sm">{t("rolloutPlan.reason")}
          <input name="reason" required minLength={3} className="input mt-1 block w-full"
            data-testid="rollout-set-reason" /></label>
        <button type="submit" className="btn btn-accent self-end" data-testid="rollout-set-save"
          disabled={save.isPending}>{t("rolloutPlan.save")}</button>
      </form>
    </section>
  );
}
