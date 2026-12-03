import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { problems } from "../common/problem";
import { meetingCarryPutSchema } from "./meeting-carry.schema";
import { RegistersService } from "./registers.service";

interface FlagJson {
  enabled: boolean;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Item 29 (contract 0.15.1487): carry the open actions of the previous meeting (same title and region) into a new meeting. The option (setting meetings.carry_over) is off by default; the
 * action is one definer call that writes through the normal entry save, so it needs the rights of editing the meeting. The read is open to any signed-in person (one on/off value); the write
 * goes through admin_save_meeting_carry_over (admin.settings edit, reason, If-Match, audited).
 */
@Injectable()
export class MeetingCarryService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly registers: RegistersService,
  ) {}

  private async dto(j: FlagJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { version: j.version, enabled: j.enabled, updated_at: j.updated_at, updated_by };
  }

  /** GET /meeting-carry-over */
  async get() {
    const r = await this.db.tx.$queryRaw<{ j: FlagJson }[]>`SELECT meeting_carry_over_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /meeting-carry-over */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(meetingCarryPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: FlagJson }[]>(Prisma.sql`
      SELECT admin_save_meeting_carry_over(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  /** POST /meeting-carry-over/{id}/carry: the open actions of the previous meeting become new actions of this meeting. */
  async carry(auth: AuthContext, id: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<{ j: { record_id: string; source_record_id: string | null; carried: number; skipped: number } }[]>(Prisma.sql`
      SELECT meeting_carry_actions(${id}::uuid) AS j`);
    const j = r[0]!.j;
    return { ...j, record: await this.registers.get(auth, "meetings", id) };
  }

  /** GET /meeting-carry-over/{id}/carried-to: the later meetings the actions of this meeting were carried to (derived, read only; the caller sees only the meetings row security shows). */
  async carriedTo(id: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<{ j: { action_id: string; record_id: string; title: string | null; meeting_date: string | null }[] }[]>(Prisma.sql`SELECT meeting_carried_to(${id}::uuid) AS j`);
    return { items: r[0]!.j };
  }
}
