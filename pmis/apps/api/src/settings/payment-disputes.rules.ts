/**
 * Package 41 payment side (carrier #4067): Stripe/PayPal disputes beside the
 * existing checkout/settlement/refund/idempotency in activation.service.ts.
 * Pure state layer: one dispute state, evidence deadline, respond/accept
 * verdicts. Seller key stays sealed in Settings, zero env, events through
 * automation_event_outbox only, no parallel ledger.
 */
export type DisputeState = "open" | "under_review" | "won" | "lost" | "accepted";

export function disputeStateOf(provider: string, data: Record<string, unknown>): DisputeState | null {
  const type = String(data.type ?? "").toLowerCase();
  const status = String(data.status ?? data.outcome ?? "").toLowerCase();
  if (provider === "stripe") {
    if (type === "charge.dispute.created") return "open";
    if (type === "charge.dispute.updated") return status === "under_review" ? "under_review" : "open";
    if (type === "charge.dispute.closed") return status === "won" ? "won" : status === "lost" ? "lost" : "under_review";
    return null;
  }
  if (provider === "paypal") {
    if (type === "customer.dispute.created") return "open";
    if (type === "customer.dispute.updated") return "under_review";
    if (type === "customer.dispute.resolved") {
      return status.includes("seller") ? "won" : status.includes("buyer") ? "lost" : "under_review";
    }
    return null;
  }
  return null;
}

export function evidenceDeadline(openedAtIso: string, days: number): string {
  const d = new Date(openedAtIso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString();
}

export function disputeActionVerdict(
  state: DisputeState, action: "respond" | "accept",
  deadlineIso: string | null, nowIso: string,
): { allowed: boolean; error: string | null } {
  if (state !== "open" && state !== "under_review") {
    return { allowed: false, error: `dispute is ${state}; no action is possible` };
  }
  if (action === "respond" && deadlineIso && nowIso > deadlineIso) {
    return { allowed: false, error: "evidence deadline has passed" };
  }
  return { allowed: true, error: null };
}
