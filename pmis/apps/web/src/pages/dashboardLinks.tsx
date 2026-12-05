import { createContext, useContext, type ComponentProps } from "react";
import { Link } from "react-router-dom";
import { encodeFilter } from "@/api/views";

/**
 * Card links keep the dashboard filters (DB item 8). The dashboard puts the filters a register understands (region, cluster, project phase, all fields of the
 * site) in this context; `RegLink` adds them to the link of a register, so the number on a card equals the list it opens. The scenario, the stream, the view and
 * the tree filter are fields of the sites, not of the registers, so they are not passed (the card text says what it counts). Outside the dashboard the context is
 * empty and the link is the plain one.
 */
export type DashLinkFilters = { region_id?: string; cluster_code?: string; project_phase?: string };
const Ctx = createContext<DashLinkFilters>({});
export const DashLinkProvider = Ctx.Provider;

/** The address of a register (or the sites list) with the dashboard filters it understands. */
export function withDashFilters(path: string, f: DashLinkFilters): string {
  const p = new URLSearchParams();
  for (const k of ["region_id", "cluster_code", "project_phase"] as const) if (f[k]) p.set(k, f[k] as string);
  const s = p.toString();
  if (!s) return path;
  return `${path}${path.includes("?") ? "&" : "?"}${s}`;
}

export function useDashLinkFilters(): DashLinkFilters {
  return useContext(Ctx);
}

export function RegLink({ to, ...rest }: Omit<ComponentProps<typeof Link>, "to"> & { to: string }) {
  const f = useContext(Ctx);
  return <Link to={withDashFilters(to, f)} {...rest} />;
}

/**
 * The Sites list with the dashboard region and cluster and the project phase: the phase of one row (`phase` text, or null = no phase), else the phases of the
 * dashboard quick filter. The Sites list takes a phase through its filter tree (`adv`), like the dashboard does.
 */
export function sitesLink(f: DashLinkFilters, phase?: string | null): string {
  const p = new URLSearchParams();
  if (f.region_id) p.set("region_id", f.region_id);
  if (f.cluster_code) p.set("cluster_code", f.cluster_code);
  const phases = phase !== undefined ? null : f.project_phase ? f.project_phase.split(",").filter(Boolean) : null;
  const tree =
    phase === null
      ? { op: "and" as const, items: [{ field: "project_phase", operator: "empty" as const }] }
      : phase !== undefined
        ? { op: "and" as const, items: [{ field: "project_phase", operator: "is" as const, value: phase }] }
        : phases && phases.length
          ? { op: "and" as const, items: [{ field: "project_phase", operator: "in" as const, value: phases }] }
          : null;
  if (tree) p.set("adv", encodeFilter(tree));
  const s = p.toString();
  return `/sites${s ? `?${s}` : ""}`;
}

/**
 * The Warehouse page with the dashboard region as its movements filter (DB item 8, part 2). The movements filter tree already knows `region_id`, so the link
 * only carries the tree; the page opens on the movements tab and shows the region as a removable pill. Cluster and phase are not fields of a movement, so they
 * are not passed.
 */
export function warehouseLink(f: DashLinkFilters): string {
  const p = new URLSearchParams();
  p.set("tab", "movements");
  if (f.region_id) p.set("adv", encodeFilter({ op: "and" as const, items: [{ field: "region_id", operator: "is" as const, value: f.region_id }] }));
  return `/warehouse?${p.toString()}`;
}

/**
 * The Approvals inbox with the dashboard region as a removable chip (DB item 8, part 3). The page filters the waiting tasks
 * by their region; cluster and phase are not fields of a task row there, so they are not passed.
 */
export function approvalsLink(f: DashLinkFilters): string {
  const p = new URLSearchParams();
  if (f.region_id) p.set("region_id", f.region_id);
  const s = p.toString();
  return `/approvals${s ? `?${s}` : ""}`;
}

/**
 * The company performance ranking with the dashboard region (DB item 8, part 3): `GET /reports/contractor-performance` takes
 * `region_id` (0.15.2002), so the card's numbers equal the screen's numbers. Cluster and phase are not passed.
 */
export function companiesRankingLink(f: DashLinkFilters): string {
  const p = new URLSearchParams();
  p.set("tab", "ranking");
  if (f.region_id) p.set("region_id", f.region_id);
  return `/companies?${p.toString()}`;
}
