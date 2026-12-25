/**
 * Workspace Switcher routing (migration 999749, O&M carrier 8/8): pure
 * helpers. Portfolio / Delivery / O&M are perspectives over the existing
 * engines; the switcher only routes, permission stays with the API/DB
 * (FORCE RLS), never with this UX.
 */
export const WORKSPACE_KEYS = ["portfolio", "delivery", "om"] as const;
export type WorkspaceKey = (typeof WORKSPACE_KEYS)[number];

export const WORKSPACE_ROUTES: Record<WorkspaceKey, string> = {
  portfolio: "/portfolio",
  delivery: "/dashboard",
  om: "/dashboard?workspace=om",
};

export function isWorkspaceKey(v: string | null | undefined): v is WorkspaceKey {
  return v === "portfolio" || v === "delivery" || v === "om";
}

/** Which workspace a location belongs to (for the switcher's active state). */
export function workspaceOfLocation(pathname: string, search: string): WorkspaceKey {
  if (pathname.startsWith("/portfolio") || pathname.startsWith("/pmo")) return "portfolio";
  const ws = new URLSearchParams(search).get("workspace");
  if (ws === "om") return "om";
  if (pathname.startsWith("/sites") && new URLSearchParams(search).get("scope") === "om") return "om";
  if (pathname.startsWith("/field")) return "om";
  return "delivery";
}

/** Ask gate mirror: hidden from external accounts, can_execute hard false. */
export function askVisible(external: boolean): boolean {
  return !external;
}
