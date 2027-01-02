import { Prisma } from "../generated/prisma/client";
import type { DbService } from "../db/db.service";
import { costBudget, type AiPlatformContext, type AiPlatformSettings } from "./ai-platform";

/**
 * The real caller context for the AI platform gate, resolved inside the request
 * transaction from the signed database context - never from client input:
 * user = app_actor(), roles = the caller's active role assignments (plus
 * system_admin), project = the caller's current/default project code from the
 * project directory door. This installation has no multi-tenant entity, so the
 * tenant scope is the installation itself ("installation"): a tenant-level
 * hierarchy override or kill-switch entry names that scope.
 */
export async function aiPlatformCallerContext(db: DbService): Promise<AiPlatformContext> {
  const rows = await db.tx.$queryRaw<{ user_id: string | null; roles: string[] | null; is_admin: boolean }[]>(Prisma.sql`
    SELECT public.app_actor()::text AS user_id,
      public.app_actor_is_system_admin() AS is_admin,
      ARRAY(SELECT DISTINCT r.code FROM public.user_role_assignments a
        JOIN public.roles r ON r.id = a.role_id
        WHERE a.user_id = public.app_actor() AND a.valid_from <= now()
          AND (a.valid_to IS NULL OR a.valid_to > now()) ORDER BY 1) AS roles`);
  const dir = await db.tx.$queryRaw<{ r: { current_project_code?: string } | null }[]>(
    Prisma.sql`SELECT public.project_directory_json() AS r`);
  const row = rows[0];
  const roles = [...(row?.roles ?? [])];
  if (row?.is_admin && !roles.includes("system_admin")) roles.push("system_admin");
  return {
    tenant: "installation",
    project: dir[0]?.r?.current_project_code ?? undefined,
    user: row?.user_id ?? undefined,
    roles,
  };
}

/**
 * Live estimated-cost counter for the current day (soft stop): every completed
 * model call records its estimated cost (bytes/4 tokens at the configured
 * per-1k price, or the registry price on the governance carrier); the gate
 * refuses NEW calls once the day's estimate reaches the effective daily limit,
 * while a call already in flight finishes (soft stop, never a mid-call abort).
 * In-process by design: it is the live counter, the ai_calls audit remains the
 * durable record; a restart re-zeroes the estimate, never the audit.
 */
class AiCostMeter {
  private day = "";
  private spent = 0;
  private calls = 0;
  private roll(): void {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.day) { this.day = today; this.spent = 0; this.calls = 0; }
  }
  record(estimatedCost: number): void {
    this.roll();
    if (estimatedCost > 0) this.spent += estimatedCost;
    this.calls += 1;
  }
  spentToday(): number { this.roll(); return this.spent; }
  snapshot(p: AiPlatformSettings, limit: number): Record<string, unknown> {
    this.roll();
    return { day: this.day, calls: this.calls, ...costBudget(p, this.spent, limit) };
  }
}
export const aiCostMeter = new AiCostMeter();

/** Estimated cost of one call from its byte sizes at a per-1k-token price (about 4 bytes per token). */
export function estimateCallCost(requestBytes: number, responseBytes: number, costPer1kTokens: number): number {
  if (costPer1kTokens <= 0) return 0;
  return ((requestBytes + responseBytes) / 4 / 1000) * costPer1kTokens;
}
