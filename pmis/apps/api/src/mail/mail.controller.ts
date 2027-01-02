import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { Response } from 'express';
import type { AuthContext } from '../common/auth.types';
import { Auth, Public } from '../common/decorators';
import { DbService } from '../db/db.service';
import { HealthChecks } from '../health/health-checks';
import { MailService } from './mail.service';

/** Mail delivery for the admins (contract 0.12.3, tag `system`). */
@Controller('admin/mail')
export class MailController {
  constructor(private readonly mail: MailService) {}

  @Get('status')
  status() {
    return this.mail.status();
  }

  @Get('transport')
  transport() {
    return this.mail.transport();
  }

  @Put('transport')
  saveTransport(@Body() body: unknown) {
    return this.mail.saveTransport(body);
  }

  @Post('test')
  @HttpCode(200)
  test(@Auth() auth: AuthContext) {
    return this.mail.test(auth);
  }

  @Get('outbox')
  outbox(@Query() q: Record<string, unknown>) {
    return this.mail.outbox(q);
  }

  @Post('outbox/:id/retry')
  @HttpCode(200)
  retry(@Param('id') id: string, @Body() body: unknown) {
    return this.mail.retry(id, body);
  }

  @Put('provider/webhook-secret')
  saveWebhookSecret(@Body() body: unknown) {
    return this.mail.saveWebhookSecret(body);
  }

  @Post('provider/test')
  @HttpCode(200)
  testProvider(@Body() body: unknown) {
    return this.mail.testProvider(body);
  }

  @Delete('provider')
  deleteProvider(@Body() body: unknown) {
    return this.mail.deleteProvider(body);
  }

  @Put('provider/field-mapping')
  saveFieldMapping(@Body() body: unknown) {
    return this.mail.saveFieldMapping(body);
  }

  @Get('provider/delivery-events')
  deliveryEvents(@Query() q: Record<string, unknown>) {
    return this.mail.deliveryEvents(q);
  }

  @Get('provider/resources')
  providerResources(@Query() q: Record<string, unknown>) {
    return this.mail.providerResources(q);
  }
}

/** Signed Resend/SendGrid/Mailgun delivery webhooks (package 7, no session). */
@Controller('integrations/mail')
export class MailDeliveryController {
  constructor(private readonly mail: MailService) {}

  @Public()
  @Post(':provider/webhook')
  @HttpCode(200)
  webhook(@Param('provider') provider: string, @Req() req: { headers: Record<string, string | string[] | undefined>; rawBody?: Buffer; body?: unknown }) {
    const headers: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v[0] : v;
    return this.mail.handleDeliveryWebhook(provider, headers, req.rawBody, req.body);
  }
}

/**
 * The external monitoring path (owner answer Q167): `GET /health`, no session, words only (no counts, no names, no addresses), so a monitor outside the
 * Monitoring (Zabbix, Uptime Kuma, a cron with curl) can raise its own alarm when Workspace or its mail is down. 200 when the database answers, 503 otherwise.
 */
@Controller('health')
export class HealthController {
  constructor(private readonly db: DbService, private readonly mail: MailService, private readonly checks: HealthChecks) {}

  @Public()
  @Get()
  async health(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const h = (await this.db.client.$queryRaw<{ j: { jobs_failed_24h: number; integrity: Record<string, { status: string | null }>; alerts_ran_at: string | null } }[]>(
        Prisma.sql`SELECT log_health() AS j`))[0]!.j;
      // Health settings (9373): switches, thresholds and the storage timeout.
      // Defaults equal the old constants; a disabled check answers 'disabled'
      // and never degrades. The database word is always real.
      const cfg = await this.db.client.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT health_check_cfg() AS j`)
        .then((r) => r[0]?.j ?? {}).catch(() => ({} as Record<string, unknown>));
      const on = (k: string) => cfg[k] !== false;
      const mail = on('check_mail') ? await this.mail.healthWord().catch(() => 'failing' as const) : 'disabled' as const;
      const integ = Object.values(h.integrity ?? {}).map((x) => x?.status ?? null);
      const integrityWord = integ.includes('broken') ? 'broken' : integ.length > 0 && integ.every((x) => x === 'ok') ? 'ok' : 'unknown';
      const integrity = on('check_integrity') ? integrityWord : 'disabled';
      let jobsFailed = Number(h.jobs_failed_24h ?? 0);
      if (typeof cfg.jobs_failed_window_hours === 'number' && cfg.jobs_failed_window_hours !== 24) {
        jobsFailed = await this.db.client.$queryRaw<{ n: number }[]>(
          Prisma.sql`SELECT health_jobs_failed_count(${cfg.jobs_failed_window_hours}::int) AS n`)
          .then((r) => Number(r[0]?.n ?? jobsFailed)).catch(() => jobsFailed);
      }
      const threshold = typeof cfg.jobs_failed_threshold === 'number' ? cfg.jobs_failed_threshold : 1;
      const jobs = on('check_jobs') ? (jobsFailed >= threshold ? 'failing' : 'ok') : 'disabled';
      const timeoutMs = typeof cfg.storage_timeout_ms === 'number' ? cfg.storage_timeout_ms : undefined;
      const [storage, migrations] = await Promise.all([
        on('check_storage') ? this.checks.storage(timeoutMs) : Promise.resolve('disabled' as const),
        on('check_migrations') ? this.checks.migrations().catch(() => 'unmanaged' as const) : Promise.resolve('disabled' as const),
      ]);
      const pdf = on('check_pdf') ? await this.checks.pdf() : 'disabled' as const;
      // ARC-06: seal vault word (ok/locked), never detail; a locked vault degrades.
      const seal = this.checks.seal();
      const trust = this.checks.trust();
      const degraded = mail === 'failing' || integrity === 'broken'
        || (integrity === 'unknown' && cfg.integrity_unknown_degraded === true)
        || jobs === 'failing' || storage === 'failing' || migrations === 'behind' || seal === 'locked' || trust === 'missing';
      return { status: degraded ? 'degraded' : 'ok', checks: { database: 'ok', migrations, storage, mail, integrity, jobs, pdf, seal, trust } };
    } catch {
      res.status(503);
      return { status: 'down', checks: { database: 'down', migrations: 'unknown', storage: 'unknown', mail: 'unknown', integrity: 'unknown', jobs: 'unknown', pdf: 'unknown', seal: 'unknown', trust: 'unknown' } };
    }
  }
}
