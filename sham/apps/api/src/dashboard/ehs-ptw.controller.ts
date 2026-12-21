import { Controller, Get, Header, Param } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { mapDbError } from "../common/db-errors";
import { ProblemException } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { DbCallService } from "../db/db-call.service";

const recordIdSchema = z.object({ record_id: uuidSchema }).strict();

interface EhsPtwReading {
  ptw_by_status: { status: string; count: number }[];
  ptw_active: number;
  ptw_stop_work: number;
  ptw_expired_open: number;
  ptw_extensions: number;
  ptw_expiring_7d: number;
  certificates_expiring_30d: number;
  certificates_expired: number;
  ppe_inspection_due_30d: number;
}

/** dashboard.view regions ∩ the register's view regions (null = every region, [] = none). */
function intersect(a: number[] | null, b: number[] | null): number[] | null {
  if (a === null) return b;
  if (b === null) return a;
  return a.filter((r) => b.includes(r)).sort((x, y) => x - y);
}

/**
 * EHS / Permit to Work live card and AI/Ask draft (contract 0.15.4136, ISDP-06). Read only: the card counts the latest
 * version of each permit_to_work / ehs_certificates / ppe_issues record inside the caller's scope (dashboard.view
 * regions intersected with each register's view regions, passed to ehs_ptw_dashboard), and a register the caller
 * cannot view answers null figures, never counts from outside the scope. The AI/Ask draft is a read-only summary of
 * one permit for a person to review; it writes nothing and never approves. A permit outside the caller's
 * permit_to_work regions answers 404, like every row outside the caller's regions.
 */
@Controller("dashboard/ehs-ptw")
export class EhsPtwController {
  constructor(
    private readonly dbCall: DbCallService,
    private readonly access: AccessService,
  ) {}

  @Get()
  @Header("Cache-Control", "no-store")
  async dashboard(@Auth() auth: AuthContext) {
    const dash = await this.access.requireRegions("dashboard", "view");
    const [ptwRegions, certRegions, ppeRegions] = await Promise.all([
      this.access.regions("permit_to_work", "view"),
      this.access.regions("ehs_certificates", "view"),
      this.access.regions("ppe_issues", "view"),
    ]);
    const ptwScope = intersect(dash, ptwRegions);
    const certScope = intersect(dash, certRegions);
    const ppeScope = intersect(dash, ppeRegions);
    const ptwOk = ptwRegions === null || ptwRegions.length > 0;
    const certOk = certRegions === null || certRegions.length > 0;
    const ppeOk = ppeRegions === null || ppeRegions.length > 0;
    try {
      const d = await this.dbCall.call<EhsPtwReading>(auth,
        Prisma.sql`SELECT ehs_ptw_dashboard(${ptwOk ? ptwScope : []}::int[], ${certOk ? certScope : []}::int[], ${ppeOk ? ppeScope : []}::int[]) AS r`,
      );
      return {
        available: ptwOk || certOk || ppeOk,
        scope_regions: dash,
        ptw_by_status: ptwOk ? d.ptw_by_status : null,
        ptw_active: ptwOk ? d.ptw_active : null,
        ptw_stop_work: ptwOk ? d.ptw_stop_work : null,
        ptw_expired_open: ptwOk ? d.ptw_expired_open : null,
        ptw_extensions: ptwOk ? d.ptw_extensions : null,
        ptw_expiring_7d: ptwOk ? d.ptw_expiring_7d : null,
        certificates_expiring_30d: certOk ? d.certificates_expiring_30d : null,
        certificates_expired: certOk ? d.certificates_expired : null,
        ppe_inspection_due_30d: ppeOk ? d.ppe_inspection_due_30d : null,
      };
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  /** The AI/Ask draft summary of one Permit to Work. Needs permit_to_work.view; read only, never an approval. */
  @Get("ai-draft/:record_id")
  @Header("Cache-Control", "no-store")
  async aiDraft(@Auth() auth: AuthContext, @Param() raw: unknown) {
    const { record_id } = parse(recordIdSchema, raw);
    const regions = await this.access.requireRegions("permit_to_work", "view");
    let draft: Record<string, unknown> | null;
    try {
      // DbCallService treats a NULL result as an internal error, so wrap the
      // draft: an unknown or out-of-scope permit stays an explicit null here
      // and answers 404 below, never a 500.
      const wrapped = await this.dbCall.call<{ draft: Record<string, unknown> | null }>(auth,
        Prisma.sql`SELECT jsonb_build_object('draft', ehs_ptw_ai_draft(${record_id}::uuid, ${regions === null ? Prisma.sql`NULL::int[]` : Prisma.sql`${regions}::int[]`})) AS r`,
      );
      draft = wrapped.draft;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
    if (!draft) throw new ProblemException(404, "not_found", { detail: "There is no such Permit to Work in your scope." });
    return draft;
  }
}
