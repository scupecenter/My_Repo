import { Logger } from '@nestjs/common';
import { json, raw, urlencoded } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { createPreLimiter, inboundFilePrecheck } from './integrations/inbound.signing';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { appModuleFor } from './app.module';
import { redactPathForLog } from './common/redact';
import { methodNotAllowedMiddleware } from './common/method-not-allowed';
import { heavyPayloadBudget, heavyReservationBytes, limit, OPS_LIMIT_DEFAULTS, parserLimitBytes } from './common/ops-limits';
import { requestIdMiddleware, securityHeaders } from './common/request-id';
import { MaintenanceService } from './settings/maintenance.service';
import type { AppConfig } from './config/config';
import { configureExcelSigningSecret } from './imports/excel-identity';
import { configureProcessGates } from './common/process-gates';
import { configureTrustAnchors } from './common/trust-anchors';
import { assertTrustBundleForBoot } from './common/release-trust';
import { configureScanConfig } from './common/scan-config';
import { configureAiOperatorEnvLock } from './common/operator-lock';
import { configureOcrLangPath } from './documents/ocr-extract';
import { configureDashboardCacheTtl } from './dashboard/dashboard-cache.service';
import { fileLimit } from './file-limits/file-limits';
import { aiBodyGate } from './common/upload-gate';

const API_PREFIX = 'api/v1';

/** Builds the HTTP app. main.ts listens on it; the tests call it with a test configuration. */
export async function createApp(config: AppConfig, opts: { logger?: boolean } = {}): Promise<NestExpressApplication> {
  // Template identity signing derives its key from the configured context key (see excel-identity).
  configureExcelSigningSecret(config.contextKey, {
    key: config.excelSigningKey,
    oldKeys: config.excelSigningOldKeys,
  });
  // Infrastructure state parsed by loadConfig, installed once for the pure
  // modules: process gates, trust anchors, scanner connection, the
  // narrowing-only AI operator override and the OCR data directory.
  configureProcessGates(config);
  configureTrustAnchors(config.trustAnchors ?? {});
  // ARC-21: production boot refuses an empty/REPLACE trust bundle.
  assertTrustBundleForBoot(config.trustAnchors?.trustBundle ?? null,
    { production: config.nodeEnv === 'production', allowReplaceDev: config.nodeEnv !== 'production' || config.trustAnchors?.allowReplaceTrustDev === true });
  configureScanConfig(config.scan);
  configureAiOperatorEnvLock(config.aiOperatorEnvLock ?? {});
  configureOcrLangPath(config.ocrLangPath);
  configureDashboardCacheTtl(config.dashboardCacheTtlMs);
  const app = await NestFactory.create<NestExpressApplication>(appModuleFor(config), {
    logger: opts.logger === false ? false : ['error', 'warn', 'log'],
    bodyParser: true,
    // 4084: the inbound receiver verifies an HMAC over the exact bytes of the body, so the raw body is kept next to the parsed one
    rawBody: true,
  });
  app.disable('x-powered-by');
  // nginx sits in front on this host: believe X-Forwarded-For from the loopback address only.
  app.set('trust proxy', 'loopback');
  // Request id + security headers (CSP included) run before every parser
  // and rejection below, so even a refused body answers with them.
  app.use(requestIdMiddleware);
  app.use(securityHeaders);
  // The bare root is not a route: answer the same problem+json 404 as any
  // unknown route instead of the framework's default page, which names it.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path !== '/' && req.path !== '') return next();
    res.status(404).type('application/problem+json').json({
      type: 'https://pmis.aljeel.internal/problems/not_found',
      title: 'Not found', status: 404, code: 'not_found',
      request_id: (req as Request & { id?: string }).id ?? '',
    });
  });
  // ARCH46-24: heavy-payload budget, enforced before any parser reads a body.
  // Uploads (multer memoryStorage) and AI image JSON allocate in proportion to
  // the declared size, so in-flight heavy bytes/concurrency are capped from
  // Settings > Security > Limits (upload.heavy_*; 0 falls back to the shipped cap, never removes it). A refusal
  // is 429 memory_budget_exceeded + Retry-After, before allocation, no writes.
  app.use(`/${API_PREFIX}`, (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    const ceiling = req.path.startsWith('/ai/visual-inspection')
      ? parserLimitBytes(limit('upload.ai_visual_json_max_mb'), 1024 * 1024, OPS_LIMIT_DEFAULTS['upload.ai_visual_json_max_mb'])
      : req.path.startsWith('/ai/doc-reading')
        ? parserLimitBytes(limit('upload.ai_doc_json_max_mb'), 1024 * 1024, OPS_LIMIT_DEFAULTS['upload.ai_doc_json_max_mb'])
        : Math.max(limit('upload.heavy_memory_budget_mb'), 64) * 1024 * 1024;
    const reserve = heavyReservationBytes(req.headers['content-length'], req.headers['content-type'], ceiling);
    if (reserve === null) return next();
    const release = heavyPayloadBudget.tryAcquire(reserve);
    if (release === null) {
      new Logger('http').warn(`memory_budget_exceeded reserve=${reserve} path=${redactPathForLog(req.originalUrl)}`);
      res.setHeader('Retry-After', '5');
      res.status(429).json({ code: 'memory_budget_exceeded', detail: 'Too much upload/AI payload is already in flight; retry shortly.' });
      return;
    }
    res.once('finish', release);
    res.once('close', release);
    return next();
  });
  // The document-reading AI feature carries one image as base64 JSON (10 MB decoded, ~14 MB on the wire); that one path gets a bigger parser, everything else stays small. Registered first: body-parser skips a request a parser already read.
  // ARCH46-24: the ceilings are Settings > Security > Limits values read per
  // request (upload.ai_doc_json_max_mb / upload.ai_visual_json_max_mb /
  // upload.json_max_kb / upload.inbound_file_max_mb; 0 falls back to the shipped ceiling, never removes it), so
  // a saved change applies to the next request without a restart.
  // TEST2-20261218-01: the two large parsers below run before the session guard, so a cheap
  // credential-presence + per-address pre-limit check runs first (same pattern as inbound files):
  // a request with no cookie and no bearer token never makes the server buffer megabytes.
  const largeBodyPreLimit = createPreLimiter(30);
  // ARCH46-24 (12624): the AI JSON caps and how many large AI bodies run at once are settings
  // (ai_doc_json_max_mb / ai_visual_json_max_mb / ai_concurrent_max, Settings > Data > Files and exports limits),
  // read per request from the refreshed cache. A declared oversize and a full gate are refused before the body
  // is read; the parser ceiling is the top of the setting range, so an undeclared (chunked) body is still
  // bounded while it streams, and the gate slot is held until the response closes.
  const largeBodyPrecheck = (capMb: () => number) => (req: Request, res: Response, next: NextFunction): void => {
    const hasCredential = Boolean(req.headers.cookie) || /^Bearer \S+$/.test(req.headers.authorization ?? '');
    if (!hasCredential) { res.status(401).json({ code: 'unauthenticated', detail: 'Not accepted.' }); return; }
    if (!largeBodyPreLimit(req.ip ?? 'unknown')) { res.status(429).json({ code: 'rate_limited', detail: 'Not accepted.' }); return; }
    const cap = capMb() * 1024 * 1024;
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > cap) {
      res.status(413).json({ code: 'payload_too_large', detail: `The request is larger than the ${capMb()} MB limit for this AI feature. An admin can raise it in Settings > Data > Files and exports limits.` });
      return;
    }
    const slot = aiBodyGate.tryAcquire(declared > 0 ? declared : cap, {
      maxConcurrent: fileLimit('ai_concurrent_max'),
      maxInflightBytes: fileLimit('upload_inflight_max_mb') * 1024 * 1024,
    });
    if ('refusal' in slot) {
      res.status(429).json({ code: 'rate_limited', detail: 'Too many large AI requests are in progress right now: wait a moment and try again. An admin can raise the limit in Settings > Data > Files and exports limits.' });
      return;
    }
    res.once('close', slot.release);
    next();
  };
  app.use(`/${API_PREFIX}/ai/doc-reading`, largeBodyPrecheck, (req: Request, res: Response, next: NextFunction) =>
    json({ limit: parserLimitBytes(limit('upload.ai_doc_json_max_mb'), 1024 * 1024, OPS_LIMIT_DEFAULTS['upload.ai_doc_json_max_mb']) })(req, res, next));
  // The verify hook counts streamed bytes, so even a chunked body with no declared length is stopped at the
  // saved cap while it arrives, not at the parser ceiling. Both cap systems apply together: the parser
  // ceiling is the upload.* setting (Settings > Security > Limits, 0 removes it) and the verify hook stops
  // at the files.limits cap (Settings > Data > Files and exports limits), so the stricter saved value wins.
  const aiJson = (capMb: () => number, ceiling: number) => json({
    limit: ceiling,
    verify: (req: Request & { aiBodyBytes?: number }, _res: Response, buf: Buffer) => {
      req.aiBodyBytes = (req.aiBodyBytes ?? 0) + buf.length;
      if (req.aiBodyBytes > capMb() * 1024 * 1024) {
        const e = new Error(`The request is larger than the ${capMb()} MB limit for this AI feature.`) as Error & { status?: number; type?: string };
        e.status = 413;
        e.type = 'entity.too.large';
        throw e;
      }
    },
  });
  app.use(`/${API_PREFIX}/ai/doc-reading`, largeBodyPrecheck(() => fileLimit('ai_doc_json_max_mb')),
    aiJson(() => fileLimit('ai_doc_json_max_mb'), parserLimitBytes(limit('upload.ai_doc_json_max_mb'), 1024 * 1024)));
  // 12234 (ISDP-09): visual inspection carries up to 4 images as base64 JSON (10 MB each decoded); that path only.
  app.use(`/${API_PREFIX}/ai/visual-inspection`, largeBodyPrecheck, (req: Request, res: Response, next: NextFunction) =>
    json({ limit: parserLimitBytes(limit('upload.ai_visual_json_max_mb'), 1024 * 1024, OPS_LIMIT_DEFAULTS['upload.ai_visual_json_max_mb']) })(req, res, next));
  app.use(`/${API_PREFIX}/ai/visual-inspection`, largeBodyPrecheck(() => fileLimit('ai_visual_json_max_mb')),
    aiJson(() => fileLimit('ai_visual_json_max_mb'), parserLimitBytes(limit('upload.ai_visual_json_max_mb'), 1024 * 1024)));
  // ARCH46-24 (12624): the general JSON cap is the json_body_max_kb setting, checked on the declared length
  // before the parser reads; the upload.json_max_kb parser ceiling below bounds a chunked body too.
  app.use(`/${API_PREFIX}`, (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    if (/^\/(ai\/(doc-reading|visual-inspection)|inbound|csp-report)(\/|$)/.test(req.path)) return next();
    const declared = Number(req.headers['content-length'] ?? 0);
    const capKb = fileLimit('json_body_max_kb');
    if (declared > capKb * 1024 && (req.headers['content-type'] ?? '').includes('application/json')) {
      res.status(413).json({ code: 'payload_too_large', detail: `The request is larger than the ${capKb} KB JSON limit. An admin can raise it in Settings > Data > Files and exports limits.` });
      return;
    }
    next();
  });
  // 4296 + FT-14 (4263): rawBody (above) keeps the exact bytes next to the parsed body, so the HMAC-signed
  // integration webhooks (inbound sync, e-sign callback, GitHub, team/channel chat) verify over the bytes the provider sent.
  // Nest 12 owns the parser's verify hook when rawBody is on, so useBodyParser no longer accepts one.
  app.useBodyParser('json', { limit: '100kb' });
  // 99959: channel-chat interactions and slash commands arrive form-encoded; those paths only,
  // keeping the exact bytes for the v0 signature check.
  app.use([`/${API_PREFIX}/integrations/slack/interactions`, `/${API_PREFIX}/integrations/slack/commands`], urlencoded({
    extended: false, limit: '100kb',
    verify: (req, _res, buf) => { (req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf); },
  }));
  // SEC-3: browsers send CSP reports as application/csp-report or application/reports+json. Parsed on that one path only; every other route keeps JSON only.
  // 999686: the public share-link passcode form posts url-encoded to that one path only.
  app.use(`/${API_PREFIX}/public/share`, urlencoded({ extended: false, limit: '16kb' }));
  app.use(`/${API_PREFIX}/csp-report`, json({ type: ['application/csp-report', 'application/reports+json'], limit: '16kb' }));
  // ARCH46-24: the general JSON ceiling is the upload.json_max_kb setting read
  // per request (0 falls back to the shipped ceiling). The verify hook keeps the exact bytes as
  // rawBody, exactly what Nest's rawBody parser kept for HMAC webhooks; the
  // Nest parser below then skips the already-read body and stays a backstop.
  app.use(`/${API_PREFIX}`, (req: Request, res: Response, next: NextFunction) =>
    json({
      limit: parserLimitBytes(limit('upload.json_max_kb'), 1024, OPS_LIMIT_DEFAULTS['upload.json_max_kb']),
      verify: (r, _res, buf) => { (r as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf); },
    })(req, res, next));
  app.useBodyParser('json', { limit: parserLimitBytes(limit('upload.json_max_kb'), 1024, OPS_LIMIT_DEFAULTS['upload.json_max_kb']) });
  // 4086: one file of an inbound push is sent as raw bytes to /inbound/:code/files only (8 MB); every other route keeps JSON only
  // The cheap checks (declared size, headers, per-address count) run before the body is read; the parser limit still stops an undeclared oversize while streaming (413).
  const filePreLimit = createPreLimiter(60);
  app.use(`/${API_PREFIX}/inbound`, (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST' || !/^\/[^/]+\/files\/?$/.test(req.path)) return next();
    const bad = inboundFilePrecheck(req.headers, Date.now()) ?? (filePreLimit(req.ip ?? 'unknown') ? null : 429);
    if (bad === null) return next();
    res.status(bad).json({ code: bad === 413 ? 'payload_too_large' : bad === 429 ? 'rate_limited' : 'unauthenticated', detail: 'Not accepted.' });
  });
  app.use(`/${API_PREFIX}/inbound`, raw({ type: 'application/octet-stream', limit: '8mb' }));
  // 9632 SAML: the IdP posts the assertion as a form to the ACS and the LogoutRequest to the SLO
  // endpoint; those two routes only, every other route keeps JSON only.
  app.use(`/${API_PREFIX}/auth/sso/saml/acs`, urlencoded({ extended: false, limit: '512kb' }));
  app.use(`/${API_PREFIX}/auth/sso/saml/slo`, urlencoded({ extended: false, limit: '512kb' }));
  app.use(`/${API_PREFIX}/inbound`, (req: Request, res: Response, next: NextFunction) =>
    raw({ type: 'application/octet-stream', limit: parserLimitBytes(limit('upload.inbound_file_max_mb'), 1024 * 1024, OPS_LIMIT_DEFAULTS['upload.inbound_file_max_mb']) })(req, res, next));
  // Prev51: the finished Connect Mobile build uploads its package file (APK/AAB/IPA) as raw
  // bytes to register itself in the App Marketplace; that one path only, OIDC-proved in the door.
  app.use(`/${API_PREFIX}/connect-mobile/build-release`, raw({ type: 'application/octet-stream', limit: '512mb' }));  // 0146: while a project data reset runs, every route but the progress reads answers 503 (before the session guard and the request transaction)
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
  // SKILLS-FIX-20261218-05: registered last among the factory middleware, so
  // request-id, security headers, maintenance and the access log have run,
  // but before the router Nest mounts at init(): a known route with a wrong
  // method answers 405 method_not_allowed with Allow (RFC 9110), an unknown
  // route passes on to the problem filter's 404 not_found.
  app.use(methodNotAllowedMiddleware(app.getHttpAdapter().getInstance(), `/${API_PREFIX}`));
  return app;
}

