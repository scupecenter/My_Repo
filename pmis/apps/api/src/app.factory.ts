import { Logger } from '@nestjs/common';
import { json, urlencoded } from 'express';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { appModuleFor } from './app.module';
import { redactPathForLog } from './common/redact';
import { requestIdMiddleware, securityHeaders } from './common/request-id';
import { MaintenanceService } from './settings/maintenance.service';
import type { AppConfig } from './config/config';

export const API_PREFIX = 'api/v1';

/** Builds the HTTP app. main.ts listens on it; the tests call it with a test configuration. */
export async function createApp(config: AppConfig, opts: { logger?: boolean } = {}): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(appModuleFor(config), {
    logger: opts.logger === false ? false : ['error', 'warn', 'log'],
    bodyParser: true,
    // 4084: the inbound receiver verifies an HMAC over the exact bytes of the body, so the raw body is kept next to the parsed one
    rawBody: true,
  });
  app.disable('x-powered-by');
  // nginx sits in front on this host: believe X-Forwarded-For from the loopback address only.
  app.set('trust proxy', 'loopback');
  // 4296 + FT-14 (4263): the raw body is kept only for the HMAC-signed integration webhooks (inbound sync, e-sign
  // callback, GitHub), so the signature is verified over the exact bytes the provider sent.
  app.useBodyParser('json', {
    limit: '100kb',
    verify: (req: { originalUrl?: string; rawBody?: Buffer }, _res: unknown, buf: Buffer) => {
      if (/\/integrations\/(github\/webhook|sync\/(erp|jira)\/webhook|esign\/callback)(\?|$)/.test(req.originalUrl ?? '')) {
        req.rawBody = Buffer.from(buf);
      }
    },
  });
  // SEC-3: browsers send CSP reports as application/csp-report or application/reports+json. Parsed on that one path only; every other route keeps JSON only.
  app.use(`/${API_PREFIX}/csp-report`, json({ type: ['application/csp-report', 'application/reports+json'], limit: '16kb' }));
  // FT-03 (4264): the SAML IdP POSTs the Response to the ACS as application/x-www-form-urlencoded (SAMLResponse + RelayState). Parsed on that one path only.
  app.use(`/${API_PREFIX}/auth/saml/acs`, urlencoded({ extended: false, limit: '512kb' }));
  app.use(requestIdMiddleware);
  app.use(securityHeaders);
  // 0146: while a project data reset runs, every route but the progress reads answers 503 (before the session guard and the request transaction)
  app.use(app.get(MaintenanceService).middleware());
  app.setGlobalPrefix(API_PREFIX);
  if (opts.logger !== false) {
    const log = new Logger('http');
    app.use((req: { method: string; originalUrl: string; id?: string }, res: { statusCode: number; on(e: string, f: () => void): void }, next: () => void) => {
      const t0 = Date.now();
      res.on('finish', () => log.log(`${req.method} ${redactPathForLog(req.originalUrl)} ${res.statusCode} ${Date.now() - t0}ms request_id=${req.id ?? ''}`));
      next();
    });
  }
  return app;
}
