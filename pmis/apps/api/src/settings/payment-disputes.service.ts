import { Injectable } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { DbDoorService } from "../platform/db-door";
import { disputeActionVerdict, disputeStateOf, type DisputeState } from "./payment-disputes.rules";

/**
 * Package 41 inside carrier #4067. Checkout/settlement/refund/idempotency
 * and the sealed seller key already live in activation.service.ts; this
 * adds disputes: state recorded through payment_dispute_record (999763)
 * into automation_event_outbox + audit, respond/accept gated by state and
 * evidence deadline, step-up and reason at the door. OFF by default.
 */
@Injectable()
export class PaymentDisputesService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService) {}

  private async settings(): Promise<Record<string, unknown>> {
    const rows = await this.door.queryRows<{ value: Record<string, unknown> }[]>(
      Prisma.sql`SELECT value FROM public.settings WHERE key = 'payment.disputes'`);
    return rows[0]?.value ?? { enabled: false };
  }

  async record(auth: AuthContext, raw: { provider?: string; invoice_id?: string; dispute_ref?: string; type?: string; status?: string; outcome?: string; reason?: string }): Promise<unknown> {
    await this.access.requireAdmin("admin.settings", "edit");
    const s = await this.settings();
    if (s.enabled !== true) throw problems.badRequest("payment.disputes is off in Settings.");
    const state = disputeStateOf(String(raw.provider ?? ""), raw as Record<string, unknown>);
    if (!state) throw problems.badRequest("Not a dispute event.");
    const j = JSON.stringify({ ...raw, state });
    const rows = await this.door.queryRows<{ j: unknown }[]>(
      Prisma.sql`SELECT payment_dispute_record(${j}::jsonb) AS j`);
    return rows[0]?.j;
  }

  async act(auth: AuthContext, raw: { state?: DisputeState; action?: "respond" | "accept"; deadline?: string; dispute_ref?: string; reason?: string }): Promise<unknown> {
    await this.access.requireAdmin("admin.settings", "edit");
    const verdict = disputeActionVerdict(raw.state ?? "open", raw.action ?? "respond", raw.deadline ?? null, new Date().toISOString());
    if (!verdict.allowed) throw problems.badRequest(verdict.error ?? "action refused");
    const j = JSON.stringify({ ...raw, state: raw.action === "accept" ? "accepted" : "under_review" });
    const rows = await this.door.queryRows<{ j: unknown }[]>(
      Prisma.sql`SELECT payment_dispute_record(${j}::jsonb) AS j`);
    return rows[0]?.j;
  }
}
