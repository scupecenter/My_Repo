import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import {
  omPermitObligationSchema, omPermitsBoardSchema, omPtwSchema, omWindowSchema,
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
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async door(fn: string, body: unknown) {
    const j = JSON.stringify(body);
    const q = {
      om_permits_board: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_permits_board(${j}::jsonb) AS j`,
      om_permits_save: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_permits_save(${j}::jsonb) AS j`,
      om_ptw_save: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_ptw_save(${j}::jsonb) AS j`,
      om_windows_save: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_windows_save(${j}::jsonb) AS j`,
    }[fn];
    if (!q) throw new Error(`unknown om permits door ${fn}`);
    const r = await q();
    return r[0]?.j;
  }

  /** GET /om/operations/permits-board: obligations, PTW and windows in scope. */
  async board(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "corrective_work_orders");
    return this.door("om_permits_board", parse(omPermitsBoardSchema, raw ?? {}));
  }

  /** POST /om/operations/permits: one lease/permit obligation (item 43). */
  async savePermit(auth: AuthContext, raw: unknown) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    return this.door("om_permits_save", parse(omPermitObligationSchema, raw));
  }

  /** POST /om/operations/ptw: create or transition a PTW/LOTO (item 49). */
  async savePtw(auth: AuthContext, raw: unknown) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    return this.door("om_ptw_save", parse(omPtwSchema, raw));
  }

  /** POST /om/operations/windows: maintenance window / freeze (item 50). */
  async saveWindow(auth: AuthContext, raw: unknown) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    return this.door("om_windows_save", parse(omWindowSchema, raw));
  }

  /** POST /om/operations/permits/expiry-sweep: 90/60/30 Outbox alerts. */
  async expirySweep(auth: AuthContext) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "edit"))) throw problems.forbidden();
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_permits_expiry_sweep() AS j`;
    return r[0]?.j;
  }
}
