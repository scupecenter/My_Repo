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
  // Fail-closed: no signed-in actor means no caller context at all; callers
  // refuse instead of gating an anonymous/empty-role context as internal.
  if (!row?.user_id) throw new Error("AI platform caller context: no signed-in actor");
  const roles = [...(row?.roles ?? [])];
  if (row?.is_admin && !roles.includes("system_admin")) roles.push("system_admin");
  return {
    tenant: "installation",
    project: dir[0]?.r?.current_project_code ?? undefined,
    user: row.user_id,
    roles,
  };
}

/**
 * Durable estimated-cost ledger (99987): every completed model call stamps its estimated cost on
 * its ai_calls row (est_cost), and the day's spend is the sum of those rows. The counter therefore
 * survives restarts and is shared by every process - it never re-zeroes. The gate refuses a new
 * call before it starts when the spend plus this call's estimate would pass the daily hard cap.
 */
export async function aiCostSpentToday(db: DbService): Promise<{ spent: number; calls: number }> {
  // Spend and count both come through the ai_cost_today definer door: ai_calls itself is
  // closed to the app role (REVOKE ALL in app_grants), so counting it directly would fail.
  const rows = await db.tx.$queryRaw<{ r: { spent?: string | number; calls?: number } | null }[]>(
    Prisma.sql`SELECT public.ai_cost_today() AS r`);
  return { spent: Number(rows[0]?.r?.spent ?? 0), calls: Number(rows[0]?.r?.calls ?? 0) };
}

/** ARCH46-25: the same durable ledger summed over the calendar month, behind its own definer
 * door (99998), for the monthly hard cap. */
export async function aiCostSpentThisMonth(db: DbService): Promise<{ spent: number; calls: number }> {
  const rows = await db.tx.$queryRaw<{ r: { spent?: string | number; calls?: number } | null }[]>(
    Prisma.sql`SELECT public.ai_cost_month() AS r`);
  return { spent: Number(rows[0]?.r?.spent ?? 0), calls: Number(rows[0]?.r?.calls ?? 0) };
}

export async function aiCostSnapshot(db: DbService, p: AiPlatformSettings, limit: number): Promise<Record<string, unknown>> {
  const { spent, calls } = await aiCostSpentToday(db);
  // ARCH46-25: the monthly cap reads on the same snapshot as the daily one, from the same
  // durable ledger, so every screen shows the same spend against the same two caps.
  const month = await aiCostSpentThisMonth(db);
  const monthBudget = costBudget(p, month.spent, p.limits.max_cost_per_month);
  return {
    day: new Date().toISOString().slice(0, 10), calls, durable: true, ...costBudget(p, spent, limit),
    month: new Date().toISOString().slice(0, 7), month_calls: month.calls,
    spent_this_month: monthBudget.spent_today, month_limit: monthBudget.limit,
    month_remaining: monthBudget.remaining, month_state: monthBudget.state,
  };
}

/** Worst-case estimate when fallback may try every reachable provider: the request is sent once
 * per attempt, so it is priced at the dearest reachable provider with the request counted per
 * attempt. An unpriced provider prices at 0 here; the caller refuses an unpriced external
 * attempt outright while a cap is set, fallback included. Pure, so it is unit-provable. */
export function worstCaseCallEstimate(requestBytes: number, responseAllowanceBytes: number, per1kPrices: number[]): number {
  if (!per1kPrices.length) return 0;
  return Math.max(...per1kPrices.map((per1k) => estimateCallCost(requestBytes * per1kPrices.length, responseAllowanceBytes, per1k)));
}

/** Settled estimated cost of a call that may have attempted several providers (fallback): the
 * request is priced once per attempt at that attempt's own per-1k price, plus the response at
 * the last attempt's price. Pricing every attempt at the last provider's price would drop a
 * failed external attempt's spend from the durable ledger and let the hard cap under-count.
 * Pure, so it is unit-provable. */
export function settledCallCost(requestBytes: number, responseBytes: number, attemptPrices: number[]): number {
  if (!attemptPrices.length) return 0;
  return attemptPrices.reduce((sum, per1k) => sum + estimateCallCost(requestBytes, 0, per1k), 0)
    + estimateCallCost(0, responseBytes, attemptPrices[attemptPrices.length - 1]!);
}

/** Estimated cost of one call from its byte sizes at a per-1k-token price (about 4 bytes per token). */
export function estimateCallCost(requestBytes: number, responseBytes: number, costPer1kTokens: number): number {
  if (costPer1kTokens <= 0) return 0;
  return ((requestBytes + responseBytes) / 4 / 1000) * costPer1kTokens;
}

/**
 * The hard daily cost cap, checked before a call starts: the durable spend plus this call's
 * estimate (request + the response allowance) may not pass the limit. Null = the call may run;
 * limit 0 = unlimited. Pure, so the refusal is unit-provable without a model.
 */
export function hardCostRefusal(spent: number, estimate: number, limit: number, period: "daily" | "monthly" = "daily"): string | null {
  if (limit <= 0) return null;
  if (spent + estimate <= limit) return null;
  const window = period === "monthly" ? "this month" : "today";
  const until = period === "monthly" ? "next month" : "tomorrow";
  return `AI ${period} cost hard cap: estimated ${spent.toFixed(4)} already spent ${window} and this call is estimated at ${estimate.toFixed(4)}, over the ${period} limit of ${limit}; the call is refused until ${until} or an admin raises the limit`;
}
