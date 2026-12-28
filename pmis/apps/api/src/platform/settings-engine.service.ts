import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { settingsChangedDedupe, settingsChangedSubject } from "./settings-changed";
import {
  settingsEngineDeleteSchema,
  settingsEngineRollbackSchema,
  settingsEngineSaveSchema,
  settingsEngineSearchSchema,
} from "./settings-engine.schema";

type Json = Record<string, unknown>;

/**
 * The settings engine (contract 0.15.9640): one registry declaration per key (9639 + 9640), one read door
 * (settings_resolve, registry default last) and one write door (admin_save_setting / admin_delete_setting,
 * every layer including global). A per-key change contributes its registry row and its screen only; where-used
 * and shipped-default state are generated from the registry, never kept as a second catalogue. When the key's
 * declared audit policy requires step-up, the write is refused until the caller has stepped up.
 */
@Injectable()
export class SettingsEngineService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  /** GET /settings/engine/where-used: generated from the registry consumers declaration. */
  async whereUsed(_auth: AuthContext) {
    void _auth;
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`SELECT settings_where_used_json() AS j`);
    return r[0]!.j;
  }

  /** GET /settings/engine/defaults: shipped (registry default) vs current, generated from the registry. */
  async defaults(_auth: AuthContext) {
    void _auth;
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`SELECT settings_defaults_json() AS j`);
    return r[0]!.j;
  }

  /** GET /settings/engine/constants (9655): the five main-constants groups declared in the registry, override off by default. */
  async constants(_auth: AuthContext) {
    void _auth;
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`SELECT main_constants_json() AS j`);
    return r[0]!.j;
  }

  /** GET /settings/engine/matrix: every key in every domain — one definition, owner, default, consumers, rollback. */
  async matrix(_auth: AuthContext) {
    void _auth;
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`SELECT settings_key_matrix_json() AS j`);
    return r[0]!.j;
  }

  /** GET /settings/engine/keys: every registered key with its labels, screen, owner door and guard state (9999996). */
  async keys(_auth: AuthContext) {
    void _auth;
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`SELECT settings_engine_keys_json() AS j`);
    return r[0]!.j;
  }

  /** GET /settings/engine/coverage: registry completeness counts and the central-guard trigger count (9999996). */
  async coverage(_auth: AuthContext) {
    void _auth;
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`SELECT settings_engine_coverage_json() AS j`);
    return r[0]!.j;
  }

  /** POST /settings/engine/rollback: the declared rollback of every key — clear the layer, fall back to the registry default. */
  async rollback(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(settingsEngineRollbackSchema, raw);
    await this.requireStepUpIfDeclared(auth, b.key);
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`
      SELECT admin_delete_setting(${b.key}::text, ${b.scope}::text, ${b.project ?? null}::text,
        ${b.user ?? null}::uuid, ${b.device ?? null}::text, ${b.reason}::text) AS j`);
    await this.emitSettingsChanged(b.key, b.scope);
    return { ...(r[0]!.j as Json), rolled_back: true, falls_back_to: "next_layer_then_registry_default" };
  }

  /** GET /settings/engine/search: registry search for web, mobile and Connect settings search. */
  async search(_auth: AuthContext, query: unknown) {
    void _auth;
    await this.access.requireAdmin("admin.settings", "view");
    const q = parse(settingsEngineSearchSchema, query);
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(
      Prisma.sql`SELECT settings_registry_search(${q.q ?? ""}::text) AS j`,
    );
    return r[0]!.j;
  }

  /** The declared audit policy of one key, read through its door (9642): the registry table itself is closed to the app role. */
  private async requireStepUpIfDeclared(auth: AuthContext, key: string) {
    const pol = await this.db.tx.$queryRaw<{ j: Json }[]>(
      Prisma.sql`SELECT settings_key_policy_json(${key}::text) AS j`,
    );
    if ((pol[0]!.j as { step_up?: boolean }).step_up) await this.stepUp.require(auth);
  }

  /** PUT /settings/engine/value: the one write door, every layer including global. */
  async save(auth: AuthContext, raw: unknown, ifMatch: string | undefined) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(settingsEngineSaveSchema, raw);
    const version = ifMatch ? Number(ifMatch.replace(/"/g, "")) : null;
    await this.requireStepUpIfDeclared(auth, b.key);
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`
      SELECT admin_save_setting(${b.key}::text, ${b.scope}::text, ${b.project ?? null}::text,
        ${b.user ?? null}::uuid, ${b.device ?? null}::text, ${JSON.stringify(b.value)}::jsonb,
        ${b.reason}::text, ${Number.isInteger(version) ? version : null}::int) AS j`);
    await this.emitSettingsChanged(b.key, b.scope);
    return r[0]!.j;
  }

  /** DELETE /settings/engine/value: clear one layer; resolution falls back to the next layer, then the default. */
  async remove(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(settingsEngineDeleteSchema, raw);
    await this.requireStepUpIfDeclared(auth, b.key);
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`
      SELECT admin_delete_setting(${b.key}::text, ${b.scope}::text, ${b.project ?? null}::text,
        ${b.user ?? null}::uuid, ${b.device ?? null}::text, ${b.reason}::text) AS j`);
    await this.emitSettingsChanged(b.key, b.scope);
    return r[0]!.j;
  }

  /**
   * One settings_changed event per write, through the one orchestration intake
   * (automation_emit_event, automation carrier) with a dedupe key, so consumers
   * subscribe instead of polling. Guarded and best-effort: while the intake is
   * not merged or its switch is off this is a no-op and never fails the write;
   * the audit row of the write door remains the record either way.
   */
  private async emitSettingsChanged(key: string, scope: string): Promise<void> {
    const subject = settingsChangedSubject(key, scope);
    const dedupe = settingsChangedDedupe(key, scope, Date.now());
    try {
      const present = await this.db.tx.$queryRaw<{ ok: boolean }[]>(
        Prisma.sql`SELECT to_regprocedure('public.automation_emit_event(text,text,text,text)') IS NOT NULL AS ok`,
      );
      if (present[0]?.ok) {
        await this.db.tx.$queryRaw(
          Prisma.sql`SELECT public.automation_emit_event('settings', 'settings_changed', ${subject}, ${dedupe})`,
        );
      }
    } catch {
      /* best-effort: a settings write never fails because the event intake is absent */
    }
  }
}
