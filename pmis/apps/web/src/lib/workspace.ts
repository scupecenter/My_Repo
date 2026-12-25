import type { Me } from "@/api/types";

/**
 * Portfolio / Delivery / O&M workspaces (999746): three perspectives over
 * the existing engines, never parallel surfaces. Portfolio is the PMO
 * portfolio view, Delivery is Site Hub, O&M is the Dashboard engine with
 * ?workspace=om (Site Hub scope=om carries the field side). The options a
 * person gets come from their role, team, dashboard tabs and module
 * grants; guest/external accounts get no staff switcher at all.
 */
export type WorkspaceKey = "portfolio" | "delivery" | "om";

export const WORKSPACE_KEYS: WorkspaceKey[] = ["portfolio", "delivery", "om"];

export function workspaceRoute(key: WorkspaceKey): string {
  if (key === "portfolio") return "/portfolio";
  if (key === "delivery") return "/sites?layout=hub";
  return "/dashboard?workspace=om";
}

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
    out.push("portfolio");
  }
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
  if (pathname === "/dashboard" && params.get("workspace") === "om") return "om";
  if (pathname === "/portfolio" || pathname.startsWith("/portfolio/")) return "portfolio";
  if (pathname === "/sites" && params.get("scope") === "om") return "om";
  if (pathname === "/sites" || pathname.startsWith("/sites/")) return "delivery";
  return null;
}
