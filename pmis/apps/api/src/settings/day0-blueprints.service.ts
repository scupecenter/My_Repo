import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import {
  SECTOR_BLUEPRINTS, blueprintById, blueprintNeedsRegister, buildBlueprintFlows,
  type BlueprintParams,
} from '../common/day0-blueprints.catalogue';

const reason = z.string().trim().min(3).max(1000);

const day0SettingsSchema = z.object({
  reason,
  enabled: z.boolean(),
  show_banner: z.boolean(),
  require_positions: z.boolean(),
  require_connectors: z.boolean(),
  require_initial_data: z.boolean(),
  allow_skip_optional: z.boolean(),
  require_reason: z.boolean(),
}).strict();

const blueprintSettingsSchema = z.object({
  reason,
  enabled: z.boolean(),
  require_preview: z.boolean(),
  allow_register_rules: z.boolean(),
  max_instances: z.number().int().min(1).max(500),
  default_enabled_on_apply: z.boolean(),
  allow_delete: z.boolean(),
}).strict();

const stepSchema = z.object({
  step: z.enum([
    'domain', 'branding', 'identity', 'mfa', 'license', 'backup',
    'positions', 'connectors', 'initial_data', 'activation',
  ]),
  status: z.enum(['pending', 'done', 'skipped']),
  choice: z.string().trim().max(200).nullable().optional(),
  detail: z.string().trim().max(1000).nullable().optional(),
  reason,
}).strict();

const paramsSchema = z.object({
  instance_code: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/),
  register_key: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/).nullable().default(null),
  idle_days: z.number().int().min(1).max(365).default(7),
  report_every_hours: z.number().int().min(1).max(720).default(168),
  audience_module: z.string().regex(/^[a-z0-9_]{1,60}$/).nullable().default(null),
  enabled_on_apply: z.boolean().default(false),
}).strict();

const previewSchema = z.object({ blueprint_id: z.string().min(1).max(80), params: paramsSchema }).strict();
const applySchema = previewSchema.extend({ reason, previewed: z.boolean().default(false) }).strict();
const instanceActionSchema = z.object({ reason, version: z.number().int().min(1) }).strict();

interface SettingsJson {
  [key: string]: unknown;
  version: number;
  can_edit: boolean;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Day-0 onboarding wizard + sector automation blueprints (migration 99980,
 * contract 0.15.99980). Screen-only setup: identity/white-label, positions and
 * permissions, connectors with their connection tests, initial data and final
 * activation are walked in one resumable, audited wizard over the doors that
 * already own each area (branding 10860/12612, positions 12311, Connect
 * framework 9991, migration/import + checklist 10870, setup steps 9962).
 * Blueprints apply as ordinary automation flows (4297). No code, no manual
 * .env, no new permission key: admin.settings view/edit, reason, If-Match.
 */
@Injectable()
export class Day0BlueprintsService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService) {}

  private async settings(key: 'client.day0_wizard' | 'automation.sector_blueprints'): Promise<SettingsJson> {
    return this.door.doorJ<SettingsJson>(Prisma.sql`SELECT day0_blueprint_settings_json(${key}::text) AS j`);
  }

  private async putSettings(
    key: 'client.day0_wizard' | 'automation.sector_blueprints',
    ifMatch: string | undefined, raw: unknown,
  ) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const schema = key === 'client.day0_wizard' ? day0SettingsSchema : blueprintSettingsSchema;
    const { reason: why, ...value } = parse(schema, raw);
    // One write door (9640, decision 520 guardrail 2): both keys are declared in
    // settings_registry by migration 99974, so the settings engine door enforces the
    // declared required_keys, reason, If-Match version and audit; no bespoke
    // per-key write door is added. The read shape stays day0_blueprint_settings_json.
    await this.door.doorJ<Record<string, unknown>>(Prisma.sql`
      SELECT admin_save_setting(${key}::text, 'global'::text, ${null}::text, ${null}::uuid,
        ${null}::text, ${JSON.stringify(value)}::jsonb, ${why}::text, ${version}::int) AS j`);
    return this.settings(key);
  }

  /** GET /settings/client-setup/day0/settings */
  async getDay0Settings() {
    await this.access.requireAdmin('settings', 'view');
    return this.settings('client.day0_wizard');
  }

  /** PUT /settings/client-setup/day0/settings */
  putDay0Settings(ifMatch: string | undefined, raw: unknown) {
    return this.putSettings('client.day0_wizard', ifMatch, raw);
  }

  /** GET /settings/client-setup/day0 — the resumable wizard state with live verification per step. */
  async getDay0() {
    await this.access.requireAdmin('settings', 'view');
    return this.door.doorJ<Record<string, unknown>>(Prisma.sql`SELECT day0_wizard_status() AS j`);
  }

  /** POST /settings/client-setup/day0/steps — record one step (done/skipped/pending), audited. */
  async recordStep(raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(stepSchema, raw);
    return this.door.doorJ<Record<string, unknown>>(Prisma.sql`
      SELECT day0_record_step(${b.step}::text, ${b.status}::text, ${b.choice ?? null}::text,
        ${b.detail ?? null}::text, ${b.reason}::text) AS j`);
  }

  /** POST /settings/client-setup/day0/completion — activation gate over the required steps. */
  async completeDay0(raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(z.object({ reason }).strict(), raw);
    return this.door.doorJ<Record<string, unknown>>(
      Prisma.sql`SELECT day0_complete(${b.reason}::text) AS j`);
  }

  /** GET /settings/automation-blueprints/settings */
  async getBlueprintSettings() {
    await this.access.requireAdmin('settings', 'view');
    return this.settings('automation.sector_blueprints');
  }

  /** PUT /settings/automation-blueprints/settings */
  putBlueprintSettings(ifMatch: string | undefined, raw: unknown) {
    return this.putSettings('automation.sector_blueprints', ifMatch, raw);
  }

  /** GET /settings/automation-blueprints — catalogue (telecom first), live registers, applied instances. */
  async listBlueprints() {
    await this.access.requireAdmin('settings', 'view');
    const instances = await this.door.doorJ<unknown>(
      Prisma.sql`SELECT sector_blueprint_instances_json() AS j`);
    const registers = await this.door.doorRows<{ register_key: string; name_en: string; name_ar: string | null }>(
      Prisma.sql`SELECT register_key, name_en, name_ar FROM register_definitions
                  WHERE is_active AND enabled ORDER BY sort_order`);
    return {
      settings: await this.settings('automation.sector_blueprints'),
      blueprints: SECTOR_BLUEPRINTS.map((b) => ({ ...b, needs_register: blueprintNeedsRegister(b) })),
      registers,
      instances,
    };
  }

  private resolve(raw: unknown, withReason: boolean) {
    const b = parse(withReason ? applySchema : previewSchema, raw) as {
      blueprint_id: string; params: BlueprintParams; reason?: string; previewed?: boolean;
    };
    const blueprint = blueprintById(b.blueprint_id);
    if (!blueprint) {
      throw new ProblemException(422, 'validation_failed', {
        detail: 'Unknown sector blueprint.',
        errors: [{ path: '/blueprint_id', code: 'invalid', message: 'A known blueprint id.' }],
      });
    }
    if (blueprintNeedsRegister(blueprint) && !b.params.register_key) {
      throw new ProblemException(422, 'validation_failed', {
        detail: 'This blueprint binds to a register: pick one from the live catalogue.',
        errors: [{ path: '/params/register_key', code: 'required', message: 'Pick a register.' }],
      });
    }
    return { ...b, blueprint, flows: buildBlueprintFlows(blueprint, b.params) };
  }

  /** POST /settings/automation-blueprints/previews — validate and show exactly what apply would create; writes nothing. */
  async previewBlueprint(raw: unknown) {
    await this.access.requireAdmin('settings', 'view');
    const { blueprint, params, flows } = this.resolve(raw, false);
    const check = await this.door.doorJ<Record<string, unknown>>(Prisma.sql`
      SELECT sector_blueprint_preview(${JSON.stringify(flows)}::jsonb) AS j`);
    return { blueprint_id: blueprint.id, sector: blueprint.sector, version: blueprint.version, params, flows, ...check };
  }

  /** POST /settings/automation-blueprints/instances — create the flows and the instance in one audited door. */
  async applyBlueprint(raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const { blueprint, params, flows, reason: why, previewed } = this.resolve(raw, true);
    return this.door.doorJ<Record<string, unknown>>(Prisma.sql`
      SELECT sector_blueprint_apply(${blueprint.id}::text, ${blueprint.sector}::text,
        ${blueprint.version}::int, ${JSON.stringify(params)}::jsonb, ${JSON.stringify(flows)}::jsonb,
        ${previewed === true}::boolean, ${why}::text) AS j`);
  }

  /** POST /settings/automation-blueprints/instances/:id/activation|deactivation|deletion */
  async instanceAction(id: string, action: 'enable' | 'disable' | 'delete', raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    parse(uuidSchema, id);
    const b = parse(instanceActionSchema, raw);
    return this.door.doorJ<Record<string, unknown>>(Prisma.sql`
      SELECT sector_blueprint_instance_action(${id}::uuid, ${action}::text,
        ${b.version}::int, ${b.reason}::text) AS j`);
  }
}
