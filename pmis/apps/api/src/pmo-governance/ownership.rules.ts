/**
 * Single-owner registry (PMO8-20261214-05): every PMO concern has exactly
 * one writer/owner; every other carrier is a read-only consumer. This ends
 * the parallel duplicates of the business case, governance and dynamic
 * reprioritization that grew across carriers: the business case is owned
 * by pmo-benefits, governance routing by pmo-governance, and dynamic
 * reprioritization by pmo-allocation. A second writer claim is an error,
 * never a silent fork. Pure rules; no approval is granted here.
 */
export const SINGLE_OWNERS = {
  business_case: "pmo-benefits",
  benefits: "pmo-benefits",
  exception_and_benefit: "pmo-benefits",
  governance_routing: "pmo-governance",
  reprioritization: "pmo-allocation",
  pmo_features_settings: "pmo-features",
} as const;

export type OwnedConcern = keyof typeof SINGLE_OWNERS;

export function resolveOwner(concern: OwnedConcern): string {
  return SINGLE_OWNERS[concern];
}

export interface OwnershipClaim {
  concern: string;
  module: string;
  access: "write" | "read";
}

/** Errors for any claim set: unknown concern, a writer that is not the
 *  single owner, or two writers for one concern. Read-only consumers pass. */
export function ownershipErrors(claims: OwnershipClaim[]): string[] {
  const errors: string[] = [];
  const writers = new Map<string, string[]>();
  for (const c of claims) {
    const owner = (SINGLE_OWNERS as Record<string, string>)[c.concern];
    if (!owner) { errors.push(`unknown_concern:${c.concern}`); continue; }
    if (c.access === "write") {
      writers.set(c.concern, [...(writers.get(c.concern) ?? []), c.module]);
      if (c.module !== owner) errors.push(`not_single_owner:${c.concern}:${c.module}`);
    }
  }
  for (const [concern, mods] of writers) {
    if (new Set(mods).size > 1) errors.push(`duplicate_writers:${concern}`);
  }
  return errors;
}

/** True only when the module may write the concern (it is the single owner). */
export function mayWrite(concern: OwnedConcern, module: string): boolean {
  return SINGLE_OWNERS[concern] === module;
}
