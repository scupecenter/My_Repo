import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbDoorService } from "../platform/db-door";
import {
  OM_PERMITS_CAN_EXECUTE, omFreezeGate, omPermitGate, omPermitObligationSchema,
  omPermitsBoardSchema, omPtwGate, omPtwSchema, omWindowSchema,
} from "./om-permits.schema";

/**
 * Items 43/49/50 (migration 999752) inside carrier #4463: lease/permit
 * obligations over pmo_contracts + permits_hse records, PTW/LOTO over
 * corrective_work_orders records, maintenance windows / change freeze.
 * Settings OFF by default; DB doors enforce actor/region and the guards;
 * automation through automation_event_outbox alone; can_execute=false.
 */
@Injectable()
export class OmPermitsService {
  constructor(
    private readonly dbDoor: DbDoorService,
    private readonly access: AccessService,
  ) {}

  private async door(fn: string, body: unknown) {
    const j = JSON.stringify(body);
    const q = {
      om_permits_board: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_permits_board(${j}::jsonb) AS j`,
      om_permits_save: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_permits_save(${j}::jsonb) AS j`,
      om_ptw_save: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_ptw_save(${j}::jsonb) AS j`,
      om_windows_save: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_windows_save(${j}::jsonb) AS j`,
      om_permits_delete: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_permits_delete(${j}::jsonb) AS j`,
    }[fn];
    if (!q) throw new Error(`unknown om permits door ${fn}`);
    const r = await q();
    return r[0]?.j;
  }

  /** GET /om/operations/permits-board: obligations, PTW and windows in scope. */
  async board(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "corrective_work_orders");
    const result = (await this.door(
      "om_permits_board", parse(omPermitsBoardSchema, raw ?? {}),
    )) as {
      obligations?: Record<string, unknown>[]; ptw?: Record<string, unknown>[];
      windows?: Record<string, unknown>[];
    };
    const today = new Date().toISOString().slice(0, 10);
    const now = new Date().toISOString();
    // Gate verdicts the board displays (same rules the DB triggers enforce
    // on the work paths): expired mandatory permit, PTW/LOTO state, freeze.
    return {
      ...result,
      can_execute: OM_PERMITS_CAN_EXECUTE,
      obligations: (result.obligations ?? []).map((o) => ({
        ...o,
        gate: omPermitGate({
          mandatory: o.mandatory === true,
          validTo: typeof o.valid_to === "string" ? o.valid_to : null,
          today, emergency: false,
        }),
      })),
      ptw: (result.ptw ?? []).map((row) => ({
        ...row,
        gate: omPtwGate({
          status: String(row.status ?? ""),
          ttlExpiresAt: typeof row.ttl_expires_at === "string" ? row.ttl_expires_at : null,
          now,
          requiresLoto: row.requires_loto === true,
          lockOwnerId: typeof row.lock_owner_id === "string" ? row.lock_owner_id : null,
          lockReleasedBy: typeof row.lock_released_by === "string" ? row.lock_released_by : null,
          breakGlassReason: typeof row.break_glass_reason === "string" ? row.break_glass_reason : null,
        }),
      })),
      windows: (result.windows ?? []).map((w) => ({
        ...w,
        gate: omFreezeGate({
          freeze: (w.freeze_enabled === true || w.freeze === true)
            && ["approved", "active"].includes(String(w.status ?? ""))
            && String(w.starts_at ?? "") <= now && String(w.ends_at ?? "") > now,
          emergency: false, approved: false,
        }),
      })),
    };
  }

  /** POST /om/operations/permits: one lease/permit obligation (item 43). */
  async savePermit(auth: AuthContext, raw: unknown) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    return this.door("om_permits_save", parse(omPermitObligationSchema, raw));
  }

  /** POST /om/operations/ptw: request/approve/start/release/break-glass/close a PTW/LOTO (REL-04). */
  async savePtw(auth: AuthContext, raw: unknown) {
    const body = parse(omPtwSchema, raw);
    const grant = body.action === "approve" || body.action === "break_glass"
      ? "approve" : body.id ? "edit" : "create";
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", grant))) throw problems.forbidden();
    return this.door("om_ptw_save", body);
  }

  /** POST /om/operations/windows: maintenance window / freeze (item 50). */
  async saveWindow(auth: AuthContext, raw: unknown) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    return this.door("om_windows_save", parse(omWindowSchema, raw));
  }

  /** POST /om/operations/permits/expiry-sweep: 90/60/30 Outbox alerts. */
  async expirySweep(auth: AuthContext) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "edit"))) throw problems.forbidden();
    const r = await this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_permits_expiry_sweep() AS j`;
    return r[0]?.j;
  }
  /** DELETE /om/operations/{permits|ptw|windows}/:id */
  async deleteEntity(auth: AuthContext, entity: string, id: string) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "delete"))) throw problems.forbidden();
    return this.door("om_permits_delete", { entity, id });
  }
}
