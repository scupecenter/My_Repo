import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { JobRunsService } from '../logs/job-runs.service';
import { formData, renderForm } from './render';
import { sanitizeHtml } from './sanitize';

const ruleSchema = z.object({
  template_code: z.string().trim().min(2).max(41),
  on: z.enum(['task_close', 'movement_posted']),
  streams: z.array(z.enum(['CW', 'TE'])).min(1).max(2),
  kinds: z.array(z.enum(['issue', 'receipt', 'return'])).min(1).max(3).optional(),
}).strict();
const settingSchema = z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean(), rules: z.array(ruleSchema).max(20) }).strict();
const editSchema = z.object({ html: z.string().min(1).max(8_000_000), reason: z.string().trim().min(3).max(1000) }).strict();

/** Most items one run generates; the rest wait for the next hourly run. */
const RUN_LIMIT = 50;

/**
 * G-14 (migration 3621, contract 0.15.3621): handover package auto-generation. The Library forms engine stays the only engine: this service renders the
 * template of an item the database listed as due (handover_autogen_one), attaches the file in the same transaction, and keeps a manual edit of a
 * generated copy. All rules (who, which template, guards, numbering, audit) live in the database functions.
 */
@Injectable()
export class HandoverService {
  private readonly log = new Logger('Handover');
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly runs: JobRunsService) {}

  private async view() {
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> & { updated_by: string | null; version: number } }[]>(Prisma.sql`SELECT handover_autogen_json() AS j`);
    const j = r[0]!.j;
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { ...j, updated_by };
  }

  /** GET /settings/handover-autogen */
  async getSetting() {
    await this.access.requireRegions('settings', 'view');
    return this.view();
  }

  /** PUT /settings/handover-autogen */
  async putSetting(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(settingSchema, raw);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_set_handover_autogen(${b.enabled}::boolean, ${JSON.stringify(b.rules)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.view();
  }

  /** GET /library/handover/:siteId: the generated documents of a site, with origin and edit state. */
  async packageOf(siteId: string) {
    if (!uuidSchema.safeParse(siteId).success) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT handover_package_json(${siteId}::uuid) AS j`);
    return r[0]!.j;
  }

  /** PUT /library/generated/:id/edit: a manual edit of the generated copy; the automatic run never rewrites it. */
  async edit(docId: string, raw: unknown) {
    if (!uuidSchema.safeParse(docId).success) throw problems.notFound();
    const b = parse(editSchema, raw);
    const clean = sanitizeHtml(b.html).html;
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT handover_doc_edit(${docId}::uuid, ${clean}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /**
   * The runner (the hourly policy tick). Lists the due items, then generates each one under a savepoint, so one failing item leaves the others alone.
   * Idempotent: an item that has a document is never listed again. Returns the number of documents generated; null when the run itself failed.
   */
  async runAutogen(): Promise<number | null> {
    // Check the feature switch before opening a run-history row. The candidate query still checks it in the job transaction.
    try {
      const [cfg] = await this.db.client.$queryRaw<{ enabled: boolean }[]>`SELECT (handover_autogen_cfg()->'enabled') = 'true'::jsonb AS enabled`;
      if (cfg?.enabled !== true) return 0;
    } catch {
      this.log.warn('handover auto-generation switch check failed');
      return null;
    }
    return this.runs.run('handover_autogen', async (tx) => {
      const due = await tx.$queryRaw<{ template_id: string; site_id: string; task_id: string }[]>(Prisma.sql`SELECT template_id, site_id, task_id FROM handover_autogen_candidates() LIMIT ${RUN_LIMIT}`);
      let made = 0;
      for (const d of due) {
        await tx.$executeRaw(Prisma.sql`SAVEPOINT handover_item`);
        try {
          const r = await tx.$queryRaw<{ j: { id?: string; skipped?: string; data?: Record<string, unknown>; html?: string; bindings?: Record<string, string> } }[]>(
            Prisma.sql`SELECT handover_autogen_one(${d.template_id}::uuid, ${d.site_id}::uuid, ${d.task_id}::uuid) AS j`);
          const g = r[0]!.j;
          if (g.skipped || !g.id) { await tx.$executeRaw(Prisma.sql`RELEASE SAVEPOINT handover_item`); continue; }
          const out = renderForm(g.html ?? '', formData(g.data ?? {}, g.bindings));
          await tx.$queryRaw(Prisma.sql`SELECT handover_autogen_attach(${g.id}::uuid, ${sanitizeHtml(out.html).html}::text) AS j`);
          await tx.$executeRaw(Prisma.sql`RELEASE SAVEPOINT handover_item`);
          made += 1;
        } catch (e) {
          await tx.$executeRaw(Prisma.sql`ROLLBACK TO SAVEPOINT handover_item`);
          this.log.warn(`handover item failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
        }
      }
      return made;
    });
  }
}
