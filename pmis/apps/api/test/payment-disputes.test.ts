import { describe, expect, it } from "vitest";
import {
  disputeActionVerdict, disputeStateOf, evidenceDeadline,
} from "../src/settings/payment-disputes.rules";

/** Package 41 payment side acceptance, pure layer. */
describe("payment disputes 41", () => {
  it("Stripe and PayPal dispute events map to one state", () => {
    expect(disputeStateOf("stripe", { type: "charge.dispute.created" })).toBe("open");
    expect(disputeStateOf("stripe", { type: "charge.dispute.closed", status: "won" })).toBe("won");
    expect(disputeStateOf("stripe", { type: "charge.dispute.closed", status: "lost" })).toBe("lost");
    expect(disputeStateOf("paypal", { type: "CUSTOMER.DISPUTE.CREATED" })).toBe("open");
    expect(disputeStateOf("paypal", { type: "CUSTOMER.DISPUTE.RESOLVED", outcome: "RESOLVED_BUYER_FAVOUR" })).toBe("lost");
    expect(disputeStateOf("stripe", { type: "payment_intent.succeeded" })).toBeNull();
  });
  it("respond/accept verdicts respect state and evidence deadline", () => {
    expect(disputeActionVerdict("open", "respond", "2026-12-30T00:00:00Z", "2026-12-27T00:00:00Z").allowed).toBe(true);
    expect(disputeActionVerdict("open", "respond", "2026-12-26T00:00:00Z", "2026-12-27T00:00:00Z").allowed).toBe(false);
    expect(disputeActionVerdict("won", "accept", null, "2026-12-27T00:00:00Z").allowed).toBe(false);
    expect(disputeActionVerdict("open", "accept", null, "2026-12-27T00:00:00Z").allowed).toBe(true);
  });
  it("evidence deadline is explicit", () => {
    expect(evidenceDeadline("2026-12-27T00:00:00Z", 7)).toBe("2027-01-03T00:00:00.000Z");
  });
});
