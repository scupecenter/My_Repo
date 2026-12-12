import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { mapDbError } from '../common/db-errors';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

export const RULE_KINDS = [
  'alert_rule', 'automation_flow', 'link_trigger', 'link_fill', 'task_source', 'scenario_rule', 'template_task_rule', 'contractor_rules',
  'need_rule', 'scope_flag', 'phase_gate', 'notification_policy', 'company_score',
] as const;
const listQuery = z.object({
  kind: z.enum(RULE_KINDS).optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
}).strict();
const writeBody = z.object({
  kind: z.enum(RULE_KINDS), ref: z.string().trim().min(1).max(300),
  action: z.enum(['enable', 'disable']), reason: z.string().trim().min(3).max(1000),
  dry_run: z.boolean().default(true),
}).strict();
const firesQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }).strict();

interface RuleRow { kind: string; ref: string; rule_key: string; title_en: string; title_ar: string | null; scope: string | null; enabled: boolean; last_fired_at: Date | null; last_edited_at: Date | null; edited_by: string | null; editor_path: string | null; has_fire_log: boolean; total: bigint }
interface KindRow { kind: string; total: bigint; enabled_count: bigint; last_fired_at: Date | null; last_edited_at: Date | null; editor_path: string | null; has_fire_log: boolean }
interface FireRow { fired_at: Date; detail: string }
const iso = (d: Date | null) => (d ? d.toISOString() : null);

/**
 * U-12 step 1 (migration 3950). Reads the three catalogue functions; nothing is written. Each function checks admin.settings itself, so a caller
 * without it gets the same 403 the Settings screens give. A rule is edited on its own page: editor_path names it (null when no page exists yet).
 */
@Injectable()
export class RulesCatalogueService {
  constructor(private readonly db: DbService) {}

  private async guard<T>(run: () => Promise<T>): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT rules_cat`;
    try {
      const r = await run();
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT rules_cat`;
      return r;
    } catch (e) {
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT rules_cat`;
      throw p;
    }
  }

  async list(raw: unknown) {
    const q = parse(listQuery, raw);
    const rows = await this.guard(() => this.db.tx.$queryRaw<RuleRow[]>`SELECT * FROM rules_catalogue(${q.kind ?? null}::text, ${q.q ?? null}::text, ${q.limit}::int, ${q.offset}::int)`);
    return {
      total: rows.length ? Number(rows[0].total) : 0,
      items: rows.map((r) => ({
        kind: r.kind, ref: r.ref, rule_key: r.rule_key, title_en: r.title_en, title_ar: r.title_ar, scope: r.scope, enabled: r.enabled,
        last_fired_at: iso(r.last_fired_at), last_edited_at: iso(r.last_edited_at), edited_by: r.edited_by, editor_path: r.editor_path, has_fire_log: r.has_fire_log,
      })),
    };
  }

  async kinds() {
    const rows = await this.guard(() => this.db.tx.$queryRaw<KindRow[]>`SELECT * FROM rules_catalogue_kinds()`);
    return {
      items: rows.map((r) => ({ kind: r.kind, total: Number(r.total), enabled_count: Number(r.enabled_count), last_fired_at: iso(r.last_fired_at), last_edited_at: iso(r.last_edited_at), editor_path: r.editor_path, has_fire_log: r.has_fire_log })),
    };
  }

  async fires(kind: string, id: string, raw: unknown) {
    const k = parse(z.enum(['alert_rule', 'automation_flow', 'link_trigger']), kind);
    const ref = parse(uuidSchema, id);
    const q = parse(firesQuery, raw);
    const rows = await this.guard(() => this.db.tx.$queryRaw<FireRow[]>`SELECT * FROM rules_fire_log(${k}::text, ${ref}::uuid, ${q.limit}::int)`);
    return { kind: k, ref, items: rows.map((r) => ({ fired_at: r.fired_at.toISOString(), detail: r.detail })) };
  }

  /** Step 2 (10950): enable/disable through the one door; dry-run by default, write off in Settings by default. */
  async write(raw: unknown) {
    const b = parse(writeBody, raw);
    const rows = await this.guard(() => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT rules_write(${b.kind}::text, ${b.ref}::text, ${b.action}::text, ${b.reason}::text, ${b.dry_run}::boolean) AS j`);
    return rows[0]!.j;
  }
}
