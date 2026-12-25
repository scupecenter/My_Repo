import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { useMe } from "@/api/hooks";
import { allowedWorkspaces, defaultWorkspace, workspaceFromPath, workspaceRoute, type WorkspaceKey } from "@/lib/workspace";
import { useProjectDirectory, useSetDefaultProject } from "@/api/projects";
import { Select } from '@/components/ui/Select';

/** Multi Project switcher: hidden while disabled or configured hidden; only member projects are listed. */
export function ProjectSwitcher() {
  const { t, i18n } = useTranslation();
  const q = useProjectDirectory();
  const setDefault = useSetDefaultProject();
  const d = q.data;
  if (!d || !d.settings.enabled || !d.settings.switcher_visible || d.projects.length < 2) return null;
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="sr-only">{t("projects.switcher")}</span>
      <Select
        className="input"
        data-testid="project-switcher"
        value={d.current_project_code}
        disabled={setDefault.isPending}
        onChange={(e) => setDefault.mutate(e.target.value)}
      >
        {d.projects.map((p) => (
          <option key={p.id} value={p.code}>
            {(i18n.language === "ar" && p.name_ar) || p.name_en}
          </option>
        ))}
      </Select>
    </label>
  );
}

/**
 * Portfolio / Delivery / O&M workspace switcher (999990): three
 * perspectives over the existing engines (Portfolio, Site Hub, Dashboard
 * ?workspace=om). Options come from role, team, dashboard tabs and module
 * grants; guest/external accounts and single-workspace users see no
 * switcher. It never creates a parallel surface.
 */
export function WorkspaceSwitcher() {
  const { t } = useTranslation();
  const me = useMe(true);
  const loc = useLocation();
  const nav = useNavigate();
  const allowed = allowedWorkspaces(me.data);
  if (allowed.length < 2) return null;
  const current = workspaceFromPath(loc.pathname, loc.search);
  const value = current && allowed.includes(current) ? current : (defaultWorkspace(me.data) ?? allowed[0]);
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="sr-only">{t("workspace.switcher")}</span>
      <Select
        className="input"
        data-testid="workspace-switcher"
        aria-label={t("workspace.switcher")}
        value={value}
        onChange={(e) => nav(workspaceRoute(e.target.value as WorkspaceKey))}
      >
        {allowed.map((key) => (
          <option key={key} value={key} data-testid={`workspace-option-${key}`}>
            {t(`workspace.${key}`)}
          </option>
        ))}
      </Select>
    </label>
  );
}
