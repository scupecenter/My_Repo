import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import { useMe } from "@/api/hooks";
import { useOmWorkspace } from "@/api/omWorkspace";
import { WORKSPACE_KEYS, WORKSPACE_ROUTES, allowedWorkspaces, workspaceFromPath } from "@/lib/workspace";

/**
 * Workspace Switcher [Portfolio | Delivery | O&M] (migration 999749,
 * carrier 8/8). Perspectives over the existing engines only; the switcher
 * routes and shows the role default, permission stays with the API/DB
 * (FORCE RLS). Hidden while om.workspace is off.
 */
export function WorkspaceSwitcher({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const loc = useLocation();
  const q = useOmWorkspace();
  const me = useMe(true);
  const allowed = WORKSPACE_KEYS.filter((k) => allowedWorkspaces(me.data).includes(k));
  if (!q.data?.enabled || allowed.length === 0) return null;
  const active = workspaceFromPath(loc.pathname, loc.search) ?? "delivery";
  return (
    <div className="px-3 pb-2" data-testid="workspace-switcher">
      <div role="group" aria-label={t("omWorkspace.switcher")}
        className="flex overflow-hidden rounded border border-line">
        {allowed.map((k) => (
          <Link key={k} to={WORKSPACE_ROUTES[k]} onClick={onNavigate}
            data-testid={`workspace-${k}`}
            aria-current={active === k ? "page" : undefined}
            className={`flex-1 px-2 py-1.5 text-center text-xs font-semibold ${active === k ? "bg-accentSoft text-accentText" : "text-mute"}`}>
            {t(`omWorkspace.${k}`)}
          </Link>
        ))}
      </div>
      <p className="mt-1 text-[11px] text-mute" data-testid="workspace-default">
        {t("omWorkspace.default_is", { workspace: t(`omWorkspace.${q.data.default_workspace}`) })}
      </p>
    </div>
  );
}
