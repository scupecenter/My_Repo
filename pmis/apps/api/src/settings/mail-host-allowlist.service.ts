import { Body, Controller, Get, Headers, Injectable, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { etagHeader, parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { applyMailHostAllowlist, effectiveMailHosts } from '../mailbox/host-allowlist';
import { RefreshingSettingService } from '../platform/refreshing-setting.service';

const hostSchema = z.string().trim().toLowerCase().max(253)
  .regex(/^([a-z0-9]([a-z0-9-]*[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$|^[0-9]{1,3}(\.[0-9]{1,3}){3}$/,
    'Exact host names or IPv4 addresses only, no wildcards.');
const putSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  hosts: z.array(hostSchema).max(50),
}).strict();

interface AllowlistJson {
  hosts: string[];
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Settings > Mail > On-prem mail hosts (TEST2-35, migration 12321): the exact
 * hosts allowed to resolve to private addresses for mailbox connections.
 * Read needs admin.settings view; saving needs admin.settings edit, a reason
 * and If-Match, and is audited in the database door. The environment list
 * (MAIL_HOST_ALLOWLIST) is shown read-only beside it and keeps working.
 * The runtime cache (mailbox/host-allowlist.ts) refreshes every 30 seconds
 * and at once after a save, so no restart is needed for a settings change.
 */
@Injectable()
export class MailHostAllowlistSettingsService extends RefreshingSettingService {
  constructor(db: DbService, private readonly access: AccessService) {
    super(db, 'MailHostAllowlistSettings');
  }

  async refresh(): Promise<void> {
    try {
      const rows = await this.db.client.$queryRaw<{ j: AllowlistJson }[]>`SELECT mail_host_allowlist_json() AS j`;
      if (rows[0]) applyMailHostAllowlist(rows[0].j.hosts);
    } catch (e) {
      this.warnKeep(e, 'the mail host allowlist');
    }
  }

  private async dto(c: AllowlistJson) {
    applyMailHostAllowlist(c.hosts);
    return {
      hosts: c.hosts,
      effective: effectiveMailHosts(),
      version: c.version,
      updated_at: c.updated_at,
      updated_by: await this.updatedBy(c.updated_by),
    };
  }

  /** GET /settings/mail-host-allowlist */
  async get() {
    await this.access.requireAdmin('admin.settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: AllowlistJson }[]>`SELECT mail_host_allowlist_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/mail-host-allowlist */
  async put(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const hosts = [...new Set(b.hosts)];
    const r = await this.db.tx.$queryRaw<{ j: AllowlistJson }[]>(Prisma.sql`
      SELECT admin_save_mail_host_allowlist(${JSON.stringify(hosts)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}

@Controller('settings/mail-host-allowlist')
export class MailHostAllowlistSettingsController {
  constructor(private readonly svc: MailHostAllowlistSettingsService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async put(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
