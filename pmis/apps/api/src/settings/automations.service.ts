import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { MODULES } from '../permissions/catalogue';
import { customModuleDefs } from '../permissions/custom-modules';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * I-1 / G-C10 (migration 8026, contract 0.15.8026): the no-code automation builder. One rule = trigger + conditions + a notify action, a Settings row
 * (switchable, If-Match version, reason, audit, EN/AR labels), System Admin only. 8028 adds the pm_draft action (an entry draft from a PM schedule, as a named user). The database owns every check (automation_rule_errs,
 * admin_automation_rule_save); this service shapes the calls and composes the one list: the new rules, plus the alert rules and link triggers read through
 * from their own readers (not migrated). Nothing here writes into a record.
 */
const reason = z.string().trim().min(3).max(1000);
const ruleSchema = z.object({
  code: z.string().min(2).max(61),
  label_en: z.string().max(200),
  label_ar: z.string().max(200),
  trigger_kind: z.string().max(40),
  trigger_params: z.record(z.string(), z.unknown()).default({}),
  conditions: z.record(z.string(), z.unknown()).default({}),
  action_kind: z.enum(['notify', 'pm_draft']).optional(),
  action_params: z.record(z.string(), z.unknown()).default({}),
  audience: z.record(z.string(), z.unknown()).optional(),
  title_en: z.string().max(200).optional(),
  title_ar: z.string().max(200).optional(),
  body_en: z.string().max(2000).optional(),
  body_ar: z.string().max(2000).optional(),
  link: z.string().max(200).nullish(),
  enabled: z.boolean().optional(),
}).strict();
const bodySchema = z.intersection(ruleSchema, z.object({ reason }));
const UUID = /^[0-9a-f-]{36}$/i;

@Injectable()
export class AutomationsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async requireAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin manages the automations.' });
  }

  /** GET /settings/automations: the rules, the read-through alert rules and link triggers, and the closed catalogues of the form. */
  async get() {
    await this.requireAdmin();
    const one = async <T>(q: Prisma.Sql): Promise<T> => (await this.db.tx.$queryRaw<{ j: T }[]>(q))[0]!.j;
    const rules = await one<unknown[]>(Prisma.sql`SELECT automation_rules_json() AS j`);
    const alert_rules = (await one<{ code: string; kind: string; enabled: boolean; title_en: string; title_ar: string }[]>(Prisma.sql`SELECT alert_rules_json() AS j`))
      .map((r) => ({ code: r.code, kind: r.kind, enabled: r.enabled, title_en: r.title_en, title_ar: r.title_ar }));
    const link_triggers = await one<unknown[]>(Prisma.sql`SELECT link_triggers_json() AS j`);
    const registers = await this.db.tx.$queryRaw<{ register_key: string; name_en: string; name_ar: string | null; module_key: string }[]>(Prisma.sql`
      SELECT register_key, name_en, name_ar, module_key FROM register_definitions WHERE is_active ORDER BY sort_order`);
    const date_fields = await this.db.tx.$queryRaw<{ register_key: string; code: string; label_en: string; label_ar: string | null }[]>(Prisma.sql`
      SELECT f.register_key, f.code, f.label_en, f.label_ar FROM register_fields f JOIN register_definitions d ON d.register_key = f.register_key
       WHERE d.is_active AND f.field_type = 'date' ORDER BY d.sort_order, f.sort_order`);
    const groups = await this.db.tx.$queryRaw<{ id: string; name: string }[]>(Prisma.sql`SELECT id, name FROM groups WHERE is_active ORDER BY name`);
    // 8028: the PM schedules a pm_draft rule can use as its template, and the active people a draft can be created as
    const pmj = await one<{ schedules?: { id: string; name_en?: string; name_ar?: string; register_key?: string }[] }>(Prisma.sql`SELECT pm_schedules_json() AS j`);
    const pm_schedules = (pmj.schedules ?? []).map((s) => ({ id: s.id, name_en: s.name_en ?? s.id, name_ar: s.name_ar ?? null, register_key: s.register_key ?? '' }));
    const people = await this.db.tx.$queryRaw<{ id: string; display_name: string }[]>(Prisma.sql`
      SELECT id, display_name FROM users WHERE status = 'active' AND deleted_at IS NULL AND NOT is_break_glass ORDER BY display_name LIMIT 500`);
    return {
      rules, alert_rules, link_triggers,
      catalogue: {
        triggers: [
          { kind: 'state_reached', params: ['state'] },
          { kind: 'version_created', params: [] },
          { kind: 'date_reached', params: ['field', 'days'] },
          { kind: 'record_idle', params: ['state', 'days'] },
          { kind: 'weekly_status_missing', params: [] },
        ],
        actions: ['notify', 'pm_draft'],
        states: ['entry', 'in_review', 'in_approval', 'approved', 'voided'],
        audiences: ['system_admin', 'module', 'entry_holders', 'ball_holder', 'group'],
        placeholders: ['record', 'state', 'days', 'register', 'region', 'date', 'week'],
        registers, date_fields, groups, pm_schedules, people,
        modules: [...MODULES, ...(await customModuleDefs(this.db, true))].map((m) => ({ key: m.key, name_en: m.name_en })),
      },
    };
  }

  /** GET /settings/automations/{id}/preview: what the rule would do now. Nothing is written. */
  async preview(id: string) {
    await this.requireAdmin();
    if (!UUID.test(id)) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The rule id.' }]);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_rule_preview(${id}::uuid) AS j`))[0]!.j;
  }

  /** GET /settings/automations/{id}/log: the latest fires of the rule. */
  async log(id: string) {
    await this.requireAdmin();
    if (!UUID.test(id)) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The rule id.' }]);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_rule_log(${id}::uuid) AS j`))[0]!.j;
  }

  async create(raw: unknown): Promise<{ id: string; version: number }> {
    await this.requireAdmin();
    const { reason: r, ...rule } = parse(bodySchema, raw);
    const out = await this.db.tx.$queryRaw<{ j: { id: string; version: number } }[]>(Prisma.sql`
      SELECT admin_automation_rule_save(${JSON.stringify(rule)}::jsonb, ${r}::text, NULL::uuid, NULL::int) AS j`);
    return out[0]!.j;
  }

  async update(id: string, ifMatch: string | undefined, raw: unknown): Promise<{ id: string; version: number }> {
    await this.requireAdmin();
    if (!UUID.test(id)) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The rule id.' }]);
    const version = parseIfMatch(ifMatch);
    const { reason: r, ...rule } = parse(bodySchema, raw);
    const out = await this.db.tx.$queryRaw<{ j: { id: string; version: number } }[]>(Prisma.sql`
      SELECT admin_automation_rule_save(${JSON.stringify(rule)}::jsonb, ${r}::text, ${id}::uuid, ${version}::int) AS j`);
    return out[0]!.j;
  }

  /** GET /register-records/{record_id}/automations: the Automations tab of a record (what fired for it, what watches its register). Runs as the caller. */
  async forRecord(recordId: string) {
    if (!UUID.test(recordId)) throw problems.validation([{ path: '/record_id', code: 'invalid', message: 'The record id.' }]);
    const j = (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT record_automations_json(${recordId}::uuid) AS j`))[0]!.j;
    if (j === null) throw new ProblemException(404, 'not_found', {});
    return j;
  }
}
