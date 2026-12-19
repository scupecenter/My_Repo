import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { parseIfMatch } from "../common/etag";
import { ProblemException } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";

const putSettings = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
    register_keys: z.array(z.string().regex(/^[a-z][a-z0-9_]{1,60}$/)).max(20),
    warehouse_items: z.boolean(),
    show_names: z.boolean(),
    size: z.enum(["small", "medium", "large"]),
  })
  .strict();

interface SettingJson { enabled: boolean; register_keys: string[]; warehouse_items: boolean; show_names: boolean; size: string; version: number; updated_at: string | null; updated_by: string | null }

/**
 * ENG-5 (migration 1449, contract 0.15.1449): printable QR labels and scan-to-open. A draft: the Settings switch is off by default. The label is drawn in the browser and the code
 * is the ordinary page address, so this service stores and decides nothing but the setting. The database enforces who may change it (System Admin, reason, step-up, If-Match, audit).
 */
@Injectable()
export class QrLabelsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async setting(): Promise<SettingJson> {
    const r = await this.db.tx.$queryRaw<{ j: SettingJson }[]>(Prisma.sql`SELECT qr_labels_json() AS j`);
    return r[0]!.j;
  }

  /** What the screens need (any signed-in user): the switch and the display choices. No secret. */
  async publicView() {
    const j = await this.setting();
    return { enabled: j.enabled, register_keys: j.register_keys, warehouse_items: j.warehouse_items, show_names: j.show_names, size: j.size };
  }

  private async dto(j: SettingJson) {
    let updated_by: { id: string; display_name: string } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string }[]>(Prisma.sql`SELECT display_name FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "" };
    }
    return { enabled: j.enabled, register_keys: j.register_keys, warehouse_items: j.warehouse_items, show_names: j.show_names, size: j.size, version: j.version, updated_at: j.updated_at, updated_by };
  }

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, "action_forbidden", { detail: "Only a System Admin sets the QR labels." });
  }

  async getSettings() {
    await this.requireSystemAdmin();
    return this.dto(await this.setting());
  }

  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSettings, raw);
    const cfg = { enabled: b.enabled, register_keys: b.register_keys, warehouse_items: b.warehouse_items, show_names: b.show_names, size: b.size };
    const r = await this.db.tx.$queryRaw<{ j: SettingJson }[]>(Prisma.sql`
      SELECT admin_save_qr_labels(${JSON.stringify(cfg)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
