import type { Me } from "@/api/types";

/**
 * Portfolio / Delivery / O&M workspaces (999746): three perspectives over
 * the existing engines, never parallel surfaces. Portfolio is the PMO
 * portfolio view, Delivery is Site Hub, O&M is the Dashboard engine with
 * ?workspace=om (Site Hub scope=om carries the field side). The options a
 * person gets come from their role, team, dashboard tabs and module
 * grants; guest/external accounts get no staff switcher at all.
 */
export type WorkspaceKey = "portfolio" | "program" | "project" | "delivery" | "om";

export const WORKSPACE_KEYS: WorkspaceKey[] = ["portfolio", "program", "project", "delivery", "om"];
export const WORKSPACE_ROUTES: Record<WorkspaceKey, string> = {
  portfolio: "/dashboard?workspace=portfolio",
  // Program and Project are hierarchy surfaces of their own; sending them to
  // the dashboard would show the same unfiltered PMO figures under two more
  // names, so the switcher opens the real surface instead.
  program: "/pmo",
  project: "/projects",
  delivery: "/dashboard?workspace=delivery",
  om: "/dashboard?workspace=om",
};
export function isWorkspaceKey(v: string | null | undefined): v is WorkspaceKey {
  return (WORKSPACE_KEYS as string[]).includes(v ?? "");
}

export function workspaceRoute(key: WorkspaceKey): string {
  return WORKSPACE_ROUTES[key];
}

/** Dashboard perspective -> the dashboard tab whose data it scopes (the tab
 * is the view filter of the one Dashboard engine). Portfolio/Program/Project
 * read the PMO tab, Delivery the CW delivery tab, O&M the PMO tab under the
 * O&M panel with the OM workflow view filtering every figure. */
export function perspectiveTab(key: WorkspaceKey): "pmo" | "cw" {
  return key === "delivery" ? "cw" : "pmo";
}

/** Dashboard perspective -> the workflow `view` filter sent to the one
 * Dashboard engine, so the figures themselves are scoped, not just the tab
 * chrome: Delivery counts the CW view, O&M counts the OM view, and the
 * portfolio hierarchy reads the whole authorised project (no view filter). */
export function perspectiveView(key: WorkspaceKey): string {
  return key === "delivery" ? "CW" : key === "om" ? "OM" : "";
}

/** The existing surface each perspective opens beyond the dashboard. */
export const PERSPECTIVE_SURFACES: Record<WorkspaceKey, string> = {
  portfolio: "/portfolio",
  program: "/pmo",
  project: "/projects",
  delivery: "/sites",
  om: "/sites?layout=hub&scope=om",
};

function isGuest(me: Me | null | undefined): boolean {
  return (me?.assignments ?? []).some(
    (a) => a.is_active_now !== false && a.role.code.toUpperCase() === "GUEST",
  );
}

function hasGrant(me: Me, module: string, action = "view"): boolean {
  return (me.effective.grants ?? []).some(
    (g) => g.module_key === module && (g.action as string) === action,
  );
}

function roleText(me: Me): string[] {
  return (me.assignments ?? [])
    .filter((a) => a.is_active_now !== false)
    .map((a) => `${a.role.code} ${a.role.name_en}`.toUpperCase());
}

function isOmRoleText(text: string): boolean {
  return /(^|[^A-Z])OM([^A-Z]|$)|OPERATION|MAINTENANCE/.test(text);
}

/** The workspaces this person may open, in switcher order. */
export function allowedWorkspaces(me: Me | null | undefined): WorkspaceKey[] {
  if (!me || isGuest(me)) return [];
  if (me.is_system_admin) return [...WORKSPACE_KEYS];
  const tabs = me.effective.dashboard_tabs ?? ["pmo", "cw", "te"];
  const teams = (me.assignments ?? [])
    .filter((a) => a.is_active_now !== false)
    .map((a) => a.team ?? "none");
  const nav = me.effective.nav ?? [];
  const out: WorkspaceKey[] = [];
  if ((hasGrant(me, "dashboard") && tabs.includes("pmo")) || nav.includes("portfolio")) {
    out.push("portfolio", "program");
  }
  if (hasGrant(me, "sites") || hasGrant(me, "dashboard")) out.push("project");
  if (
    hasGrant(me, "sites") &&
    (tabs.includes("cw") || tabs.includes("te") || teams.some((t) => t === "cw" || t === "te" || t === "both"))
  ) {
    out.push("delivery");
  }
  if (
    hasGrant(me, "warranty_dlp") ||
    hasGrant(me, "corrective_work_orders") ||
    hasGrant(me, "readiness") ||
    roleText(me).some(isOmRoleText)
  ) {
    out.push("om");
  }
  return out;
}

/** Where this person lands by role when they chose no home screen. */
export function defaultWorkspace(me: Me | null | undefined): WorkspaceKey | null {
  const allowed = allowedWorkspaces(me);
  if (!me || allowed.length === 0) return null;
  const primary = (me.assignments ?? []).find(
    (a) => a.is_primary && a.is_active_now !== false,
  );
  if (primary && allowed.includes("om") && isOmRoleText(`${primary.role.code} ${primary.role.name_en}`.toUpperCase())) {
    return "om";
  }
  if (allowed.length === 1) return allowed[0];
  if (primary && allowed.includes("delivery") && (primary.team === "cw" || primary.team === "te" || primary.team === "both")) {
    return "delivery";
  }
  return allowed.includes("portfolio") ? "portfolio" : allowed[0];
}

/** The workspace the current route belongs to, for the switcher value. */
export function workspaceFromPath(pathname: string, search: string): WorkspaceKey | null {
  const params = new URLSearchParams(search);
  if (pathname === "/dashboard" && isWorkspaceKey(params.get("workspace"))) return params.get("workspace") as WorkspaceKey;
  if (pathname === "/portfolio" || pathname.startsWith("/portfolio/")) return "portfolio";
  if (pathname === "/pmo" || pathname.startsWith("/pmo/")) return "program";
  if (pathname === "/projects" || pathname.startsWith("/projects/")) return "project";
  if (pathname === "/sites" && params.get("scope") === "om") return "om";
  if (pathname === "/sites" || pathname.startsWith("/sites/")) return "delivery";
  return null;
}
