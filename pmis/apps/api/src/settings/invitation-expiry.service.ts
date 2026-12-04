import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { invitationExpiryPutSchema } from "./invitation-expiry.schema";

interface ExpiryJson {
  hours: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Invitation link lifetime (contract 0.15.4151): how many hours an invitation link works (setting invitations.expiry_hours, 1 to 720, default 72).
 * Reads and writes need admin.settings (view and edit). The write goes through admin_save_invitation_expiry (reason, If-Match, one audit row with before and after).
 * Invitations already sent keep the end time they were created with.
 */
@Injectable()
export class InvitationExpiryService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async dto(j: ExpiryJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { version: j.version, hours: j.hours, updated_at: j.updated_at, updated_by };
  }

  /** GET /settings/invitation-expiry */
  async get(_auth: AuthContext) {
    void _auth; // the request context already carries the caller; kept for a uniform service signature
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: ExpiryJson }[]>`SELECT invitation_expiry_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/invitation-expiry */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(invitationExpiryPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: ExpiryJson }[]>(Prisma.sql`
      SELECT admin_save_invitation_expiry(${b.hours}::int, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
