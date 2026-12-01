import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { buildAdapters } from '../automation/automation-adapters';
import { AutomationService, type AutomationPreview, type PreviewRule } from '../automation/automation.service';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * Settings > Workflow > Automation rules (FR-10, migration 1170): the rules of the automation rule builder. The session guard is global; the database
 * checks the rights again (automation_rule_* functions, calc_require_admin). A save or delete needs a reason and is audited; a save takes the version
 * the screen read and refuses a stale one. The Test button is the preview: "would fire for N records", with the full dry run of the first 20.
 */
const clauseSchema = z
  .object({
    field: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
    op: z.enum(['eq', 'ne', 'in', 'gt', 'lt', 'filled', 'empty', 'changed']),
    value: z.unknown().optional(),
  })
  .strict();

const actionSchema = z
  .object({ kind: z.enum(['notify', 'set_field', 'propose_version']), params: z.record(z.string(), z.unknown()) })
  .strict();

const ruleSchema = z
  .object({
    code: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
    name: z.string().trim().min(1).max(120),
    enabled: z.boolean().optional(),
    register_key: z.string().max(80),
    on: z.enum(['state_changed', 'field_changed', 'created']),
    when: z.array(clauseSchema).max(10),
    actions: z.array(actionSchema).min(1).max(5),
  })
  .strict();

const saveSchema = z.object({ rule: ruleSchema, reason: z.string().trim().min(3).max(1000), version: z.number().int().optional() }).strict();
const builderSchema = z
  .object({ enabled: z.boolean(), max_rules_per_register: z.number().int().min(1).max(200), max_clauses: z.number().int().min(1).max(10), log_keep_days: z.number().int().min(1).max(3650), reason: z.string().trim().min(3).max(1000) })
  .strict();
const deleteSchema = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const previewSchema = z
  .object({ id: z.string().uuid().nullable().optional(), register_key: z.string().max(80), on: z.enum(['state_changed', 'field_changed', 'created']), when: z.array(clauseSchema).max(10), actions: z.array(actionSchema).min(1).max(5) })
  .strict();

@Injectable()
export class AutomationRulesService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly automation: AutomationService) {}

  private async requireAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin manages the automation rules.' });
  }

  /** The builder switch and its caps (migration 1778): off by default. While off, rules are neither saved nor run. */
  async builder(): Promise<unknown> {
    await this.requireAdmin();
    const j = (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_builder_state() AS j`))[0]!.j;
    await this.db.tx.$queryRaw(Prisma.sql`SELECT automation_log_purge() AS n`);
    return j;
  }

  async setBuilder(raw: unknown): Promise<unknown> {
    await this.requireAdmin();
    const { reason, ...cfg } = parse(builderSchema, raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_builder_set(${JSON.stringify(cfg)}::jsonb, ${reason}::text) AS j`))[0]!.j;
  }

  private async requireOn(): Promise<void> {
    const j = (await this.db.tx.$queryRaw<{ j: { enabled?: boolean } }[]>(Prisma.sql`SELECT automation_builder_state() AS j`))[0]?.j;
    if (!j?.enabled) throw new ProblemException(409, 'conflict', { detail: 'The automation rule builder is switched off.' });
  }

  async get(): Promise<unknown> {
    await this.requireAdmin();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_rules_json() AS j`))[0]!.j;
  }

  private validateActions(actions: PreviewRule['actions']): void {
    const adapters = buildAdapters({ async call() { throw new Error('validation_only'); } });
    const errors = actions.flatMap((a, i) => {
      const adapter = adapters.get(a.kind);
      return (adapter ? adapter.validate(a.params) : [{ path: '/kind', code: 'invalid' }]).map((e) => ({ ...e, path: `/actions/${i}/params${e.path}`, message: 'Invalid action parameter.' }));
    });
    if (errors.length) throw problems.validation(errors);
  }

  async save(id: string | null, raw: unknown): Promise<unknown> {
    await this.requireAdmin();
    await this.requireOn();
    if (id !== null && !uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(saveSchema, raw);
    this.validateActions(b.rule.actions);
    if (id && b.version === undefined) throw problems.validation([{ path: "/version", code: "required", message: "The version read is required." }]);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT automation_rule_save(${id}::uuid, ${JSON.stringify(b.rule)}::jsonb, ${b.reason}::text, ${b.version ?? null}::integer) AS j`))[0]!.j;
  }

  async remove(id: string, raw: unknown): Promise<unknown> {
    await this.requireAdmin();
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(deleteSchema, raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_rule_delete(${id}::uuid, ${b.reason}::text) AS j`))[0]!.j;
  }

  async log(id: string): Promise<unknown> {
    await this.requireAdmin();
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_rule_log_json(${id}::uuid) AS j`))[0]!.j;
  }

  /** The Test button: "would fire for N records" over the current records of the register, with the dry-run sentences of the first 20. */
  async preview(raw: unknown): Promise<AutomationPreview> {
    await this.requireAdmin();
    await this.requireOn();
    const b = parse(previewSchema, raw);
    this.validateActions(b.actions);
    const rule: PreviewRule = { id: b.id ?? null, register_key: b.register_key, on: b.on, when: b.when, actions: b.actions };
    return this.automation.preview(rule);
  }
}
