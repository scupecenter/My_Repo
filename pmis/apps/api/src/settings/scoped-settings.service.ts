import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import {
  scopedDeleteSchema,
  scopedListQuerySchema,
  scopedResolveQuerySchema,
  scopedSaveSchema,
} from "./scoped-settings.schema";

type Json = Record<string, unknown>;

/**
 * P-18 (contract 0.15.9152): settings inheritance system > global > project > user. The `settings` table stays the global
 * layer; `settings_scoped` (migration 9152) holds the system, project, user and device layers, and settings_resolve returns
 * the effective value with the scope it won at. A device override beats the project default but never the user's own choice.
 * Reads and writes need admin.settings (view / edit for all regions); the global layer is not writable here — it stays owned
 * by the existing per-setting doors.
 */
@Injectable()
export class ScopedSettingsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  /** GET /settings/resolved: the effective value of one key for the caller. */
  async resolve(auth: AuthContext, query: unknown) {
    await this.access.requireAdmin("admin.settings", "view");
    const q = parse(scopedResolveQuerySchema, query);
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`
      SELECT settings_resolve(${q.key}::text, ${q.project ?? null}::text, ${auth.user.id}::uuid, ${q.device ?? null}::text) AS j`);
    const resolved = r[0]!.j as { found: boolean; value: unknown; scope: string | null };
    if (!resolved.found) throw problems.notFound("No layer holds this key.");
    return { key: q.key, ...resolved, locked: (await this.locked([q.key])).has(q.key) };
  }

  /** GET /settings/scoped: the rows of one list (admin, user, device or multi-project). */
  async list(auth: AuthContext, query: unknown) {
    await this.access.requireAdmin("admin.settings", "view");
    const q = parse(scopedListQuerySchema, query);
    void auth;
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`
      SELECT settings_scoped_list(${q.scope}::text, ${q.project ?? null}::text, ${q.user ?? null}::uuid, ${q.device ?? null}::text) AS j`);
    const out = r[0]!.j as { items?: { key: string }[] };
    const keys = (out.items ?? []).map((i) => i.key);
    const locked = await this.locked(keys);
    return { ...out, items: (out.items ?? []).map((i) => ({ ...i, locked: locked.has(i.key) })) };
  }

  /**
   * The keys that guard security or retention (9153, settings_layer_locked): a user or a device can never override them, only the
   * system or a project can. The list and the resolved value carry the mark so the screen can say so before an admin tries.
   */
  private async locked(keys: string[]): Promise<Set<string>> {
    if (!keys.length) return new Set();
    const r = await this.db.tx.$queryRaw<{ k: string }[]>(Prisma.sql`
      SELECT k FROM unnest(${keys}::text[]) AS k WHERE settings_layer_locked(k)`);
    return new Set(r.map((x) => x.k));
  }

  /** PUT /settings/scoped: save one scoped value. */
  async save(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(scopedSaveSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`
      SELECT admin_save_scoped_setting(${b.key}::text, ${b.scope}::text, ${b.project ?? null}::text, ${b.user ?? null}::uuid, ${b.device ?? null}::text, ${JSON.stringify(b.value)}::jsonb, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** DELETE /settings/scoped: delete one scoped value. */
  async remove(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(scopedDeleteSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`
      SELECT admin_delete_scoped_setting(${b.key}::text, ${b.scope}::text, ${b.project ?? null}::text, ${b.user ?? null}::uuid, ${b.device ?? null}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }
}
