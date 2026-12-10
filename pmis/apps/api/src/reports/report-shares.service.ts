import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { escapeHtml } from '../pdf/pdf.service';
import { reportHtml } from './report-html';
import { ReportsService, type ReportRun } from './reports.service';

/** R2-12 (migration 1872): the switch and its default life of a link. */
export interface PublicShareSwitch { enabled: boolean; days: number; updated_at: string | null; updated_by: string | null; version: number; can_edit: boolean }
const switchBody = z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean(), days: z.number().int().min(1).max(14) }).strict();
const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Report links with no sign-in (R2-12). A link opens the saved figures of one run, read-only, until it expires (1 to 14 days, 3 by default), is revoked or the switch in
 * Settings > Data > Reports goes OFF (the default). The secret is random, shown once, and only its hash is stored. The link never reads live data and has no other
 * route into the system. Making a link is a file-out action (the export lock applies) and needs the e-mail format of Settings > Reports for the caller's role.
 */
@Injectable()
export class ReportSharesService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly reports: ReportsService) {}

  async getSwitch(): Promise<PublicShareSwitch> {
    const r = await this.db.tx.$queryRaw<{ j: PublicShareSwitch }[]>(Prisma.sql`SELECT reports_public_share_json() AS j`);
    return r[0]!.j;
  }

  async putSwitch(ifMatch: string | undefined, raw: unknown): Promise<PublicShareSwitch> {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(switchBody, raw);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_set_reports_public_share(${b.enabled}::boolean, ${b.days}::int, ${b.reason}::text, ${version}::int)`);
    return this.getSwitch();
  }

  /** Runs the report as the caller (their grants, regions and row rules), saves the figures and returns the secret once. */
  async create(auth: AuthContext, key: string, raw: unknown) {
    const sw = await this.getSwitch();
    if (!sw.enabled) throw problems.forbidden('action_forbidden', 'Public report links are switched OFF in Settings > Data > Reports.');
    await this.reports.requireFormat('email');
    const run = await this.reports.run(auth, key, raw ?? {});
    const token = randomBytes(32).toString('base64url');
    const r = await this.db.tx.$queryRaw<{ r: { id: string; expires_at: string; as_of: string } }[]>(Prisma.sql`
      SELECT report_share_create(${key}::text, ${JSON.stringify(run.params)}::jsonb, ${JSON.stringify(run)}::jsonb, ${run.as_of}::timestamptz, ${run.totals.count}::int, ${hashOf(token)}::text) AS r`);
    const row = r[0]!.r;
    return { id: row.id, expires_at: row.expires_at, as_of: row.as_of, path: `/public/reports/${token}` };
  }

  async list() {
    const r = await this.db.tx.$queryRaw<{ r: unknown[] }[]>(Prisma.sql`SELECT report_share_list() AS r`);
    return { items: r[0]!.r };
  }

  async revoke(id: string): Promise<void> {
    if (!z.string().uuid().safeParse(id).success) throw problems.notFound();
    await this.db.tx.$queryRaw(Prisma.sql`SELECT report_share_revoke(${id}::uuid)::text`);
  }

  /** No session. The same 404 for a wrong secret, a revoked or expired link and a switch that is OFF. */
  async open(token: string): Promise<string> {
    if (!TOKEN.test(token)) throw problems.notFound();
    const r = await this.db.client.$queryRaw<{ r: { snapshot: ReportRun; expires_at: string } | null }[]>(Prisma.sql`SELECT report_share_open(${hashOf(token)}::text) AS r`);
    const got = r[0]?.r;
    if (!got) throw problems.notFound();
    const exp = escapeHtml(String(got.expires_at).slice(0, 16).replace('T', ' '));
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">`
      + `<title>${escapeHtml(got.snapshot.title_en)}</title><style>body { font: 14px/1.5 "Noto Sans Arabic", "Noto Sans", "DejaVu Sans", sans-serif; color: #111; margin: 16px; } `
      + `table { border-collapse: collapse; } th, td { border-bottom: 1px solid #ccc; padding: 4px 8px; text-align: start; } th { background: #f1f1f1; } h1 { font-size: 20px; margin: 0 0 4px; } .wrap { overflow-x: auto; }</style></head>`
      + `<body><p style="color:#555">Read-only copy, saved as of the time below. It expires ${exp} UTC. / نسخة للقراءة فقط، محفوظة كما في الوقت أدناه. تنتهي ${exp} بالتوقيت العالمي.</p><div class="wrap">${reportHtml(got.snapshot, null)}</div></body></html>`;
  }
}
