/**
 * 999812: spare parts inside the existing Warehouse. Pure rules shared by the
 * item writer validation and the reconciliation read; the database CHECK
 * (warehouse_items_spare_allocation_check) enforces the same allocation rule
 * for every writer. No parallel table: reorder stays warehouse_reorder_limits,
 * movements stay wh_movements, installed stays the reconciliation register /
 * As-Built quantity the materials flow already derives.
 */
export interface SpareAllocation {
  is_spare?: boolean;
  contract_allocation_qty?: number | null;
  contract_ref?: string | null;
}

/** Errors for an allocation state, as field paths; empty means acceptable. */
export function spareAllocationErrors(a: SpareAllocation): { path: string; message: string }[] {
  const errors: { path: string; message: string }[] = [];
  const qty = a.contract_allocation_qty ?? null;
  const ref = a.contract_ref?.trim() ? a.contract_ref.trim() : null;
  if (qty !== null && (!Number.isFinite(qty) || qty < 0))
    errors.push({ path: "/contract_allocation_qty", message: "The contract allocation is zero or more." });
  if (!a.is_spare && (qty !== null || ref !== null))
    errors.push({ path: "/is_spare", message: "A contract allocation belongs to a spare part: mark the item as a spare part first." });
  if (qty !== null && ref === null)
    errors.push({ path: "/contract_ref", message: "A contract allocation names its contract." });
  if (ref !== null && ref.length > 120)
    errors.push({ path: "/contract_ref", message: "The contract reference is at most 120 characters." });
  return errors;
}

export type SpareReconciliationStatus = "balanced" | "remaining_on_site" | "over_installed" | "installed_unknown";

/**
 * Material reconciliation of one spare part: what was issued to sites, what
 * was installed there, what came back, and what remains unaccounted on site
 * (remaining = issued - installed - returned). Installed is null when no
 * installed source is viewable, and then remaining is null too: an unknown
 * installed quantity is never reported as a balanced zero.
 */
export function spareReconciliation(issued: number, installed: number | null, returned: number): {
  remaining: number | null;
  status: SpareReconciliationStatus;
} {
  if (installed === null) return { remaining: null, status: "installed_unknown" };
  const remaining = issued - installed - returned;
  const status = remaining < 0 ? "over_installed" : remaining > 0 ? "remaining_on_site" : "balanced";
  return { remaining, status };
}

/** Below-reorder for a spare: the existing reorder limit against available stock. */
export function spareBelowReorder(available: number, reorderLevel: number | null): boolean {
  return reorderLevel !== null && available <= reorderLevel;
}
