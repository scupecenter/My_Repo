import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { writeFile } from 'node:fs/promises';
import { Prisma } from '../generated/prisma/client';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { makeSecurityHeaders } from '../common/request-id';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbCallService } from '../db/db-call.service';
import { DbService } from '../db/db.service';
import {
  CORS_ENVIRONMENTS, CORS_METHODS, corsMiddleware, DEFAULT_HTTP_SECURITY, guardExceptionActive,
  httpSecurityFromStored, httpSecurityToStored, PERMISSION_FEATURES,
  productionGuardProblems, validateHttpSecurity, type CorsEnvironment, type HttpSecuritySettings,
} from './http-security';

const corsEnvBody = z.object({
  origins: z.array(z.string().trim().min(1).max(300)).max(50),
  methods: z.array(z.enum(CORS_METHODS)).min(1).max(7),
  allowed_headers: z.array(z.string().trim().min(1).max(64)).max(30),
  exposed_headers: z.array(z.string().trim().min(1).max(64)).max(30),
  credentials: z.boolean(),
  max_age_seconds: z.number().int().min(0).max(86400),
}).strict();
const putBody = z.object({
  cors_origins: z.array(z.string().trim().min(1).max(300)).max(50),
  permissions_policy: z.string().trim().min(1).max(1000),
  coop: z.enum(['same-origin', 'same-origin-allow-popups', 'unsafe-none', 'off']),
  coep: z.enum(['require-corp', 'credentialless', 'unsafe-none', 'off']),
  corp: z.enum(['same-origin', 'same-site', 'cross-origin', 'off']),
  cors_max_age_seconds: z.number().int().min(0).max(86400),
  cors_allow_credentials: z.boolean(),
  security_log_default_source: z.enum(['all', 'audit', 'security']),
  security_log_page_size: z.number().int().min(1).max(200),
  production_guard_enabled: z.boolean(),
  guard_require_https_cors: z.boolean(),
  guard_require_secure_cookie: z.boolean(),
  guard_require_https_base_url: z.boolean(),
  guard_forbid_weak_headers: z.boolean(),
  header_exceptions: z.array(z.object({
    id: z.string().trim().min(3).max(64).regex(/^[A-Za-z0-9._-]+$/),
    target: z.enum([...PERMISSION_FEATURES, 'coop', 'coep', 'corp'] as const),
    value: z.string().trim().min(1).max(200),
    path_prefix: z.string().trim().min(1).max(200),
    reason: z.string().trim().min(10).max(1000),
    expires_at: z.string().trim().min(10).max(64),
  }).strict()).max(20),
  cors_environments: z.object({
    production: corsEnvBody, staging: corsEnvBody, development: corsEnvBody,
  }).strict(),
  guard_exception: z.object({
    reason: z.string().trim().min(10).max(1000),
    expires_at: z.string().trim().min(10).max(64),
  }).strict().nullable(),
  security_log_alert_min_severity: z.enum(['info', 'low', 'medium', 'high', 'critical']),
  security_log_alerts_enabled: z.boolean(),
  security_log_export_requires_step_up: z.boolean(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export interface HttpSecurityDto {
  cors_origins: string[];
  permissions_policy: string;
  coop: string;
  coep: string;
  corp: string;
  cors_max_age_seconds: number;
  cors_allow_credentials: boolean;
  security_log_default_source: 'all' | 'audit' | 'security';
  security_log_page_size: number;
  production_guard_enabled: boolean;
  guard_require_https_cors: boolean;
  guard_require_secure_cookie: boolean;
  guard_require_https_base_url: boolean;
  guard_forbid_weak_headers: boolean;
  header_exceptions: HttpSecuritySettings['headerExceptions'];
  cors_environments: HttpSecuritySettings['corsEnvironments'];
  guard_exception: HttpSecuritySettings['guardException'];
  security_log_alert_min_severity: HttpSecuritySettings['securityLogAlertMinSeverity'];
  security_log_alerts_enabled: boolean;
  security_log_export_requires_step_up: boolean;
  /** Where the values in force come from: the saved screen, or the installer/environment bootstrap. */
  source: 'database' | 'environment';
  /** The process facts the production guard judges (read-only on the screen; set by the installer). */
  environment: { node_env: string; cookie_secure: boolean; app_base_url_https: boolean | null; cors_environment: CorsEnvironment; weak_secrets: string[]; debug_switches: string[] };
  /** Production-guard problems of the values in force; empty when safe (or not production). */
  guard_problems: string[];
  /** What an administrator must be told while a protection is weakened. */
  notices: ('production_guard_off' | 'weak_headers' | 'http_cors_origin' | 'cors_credentials_off' | 'production_guard_exception' | 'header_exception_active')[];
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

interface StateRow {
  stored: Record<string, unknown> | null;
  updated_at: string | null;
  updated_by: HttpSecurityDto['updated_by'];
  version: number;
  can_edit: boolean;
}

const CACHE_MS = 2000;

/**
 * Settings > Security > Headers, CORS and production guard (SEC27-05..08, migration 202701020101,
 * setting `security.http`): the one screen for the browser security headers, the exact CORS
 * origins, the unified security-log defaults and the production guard switches. It reuses the
 * settings engine's shape (guarded key, registry row, owner door `admin_set_http_security`,
 * reason + step-up + If-Match, audit `http_security_update`) exactly like `security.options`;
 * no second settings store.
 *
 * Runtime: `middleware()` resolves the stored setting over the environment bootstrap (cached
 * 2 s, like the maintenance check) and applies headers + CORS per request, so a save takes
 * effect without a restart. The web document's headers flip the same way the page policy does:
 * a header change writes the state file (HTTP_HEADERS_STATE_FILE, default
 * /etc/sham/http-headers) and the sham-pmis-http-headers.path unit rewrites the nginx include
 * and reloads; a failed write reverts the setting and answers 503. A database that is down or
 * not migrated yet, or a stored value that is weak in production while the guard is on, falls
 * back to the safe bootstrap/defaults: the screen can never silently weaken a production
 * process.
 */
@Injectable()
export class HttpSecuritySettingsService {
  private readonly log = new Logger('HttpSecuritySettings');
  private cached: { at: number; settings: HttpSecuritySettings } | null = null;

  constructor(
    private readonly dbCall: DbCallService,
    private readonly db: DbService,
    private readonly stepUp: StepUpService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private bootstrap(): HttpSecuritySettings {
    return this.config.httpSecurity ?? DEFAULT_HTTP_SECURITY;
  }

  /** Which CORS environment this process serves: production/development by NODE_ENV, test as staging. */
  get corsEnvironment(): CorsEnvironment {
    if (this.config.nodeEnv === 'production') return 'production';
    if (this.config.nodeEnv === 'development') return 'development';
    return 'staging';
  }

  private guardInput(settings: HttpSecuritySettings) {
    return {
      nodeEnv: this.config.nodeEnv, cookieSecure: this.config.cookieSecure,
      appBaseUrl: this.config.appBaseUrl, httpSecurity: settings,
      weakSecrets: this.config.guardFacts?.weakSecrets ?? [],
      debugSwitches: this.config.guardFacts?.debugSwitches ?? [],
    };
  }

  /** The values in force right now (stored over bootstrap), production-guarded. */
  async effective(): Promise<HttpSecuritySettings> {
    if (this.cached && Date.now() - this.cached.at < CACHE_MS) return this.cached.settings;
    let settings = this.bootstrap();
    try {
      const rows = await this.db.client.$queryRaw<{ r: unknown }[]>`SELECT http_security_cfg() AS r`;
      settings = httpSecurityFromStored(rows[0]?.r ?? null, this.bootstrap());
    } catch {
      // Database down or migration 202701020101 not applied yet: the bootstrap values stay in force.
    }
    const problemsFound = productionGuardProblems(this.guardInput(settings));
    if (problemsFound.length > 0 && !guardExceptionActive(settings)) {
      this.log.error(`stored http security settings are weak in production (${problemsFound.join('; ')}); safe defaults apply until they are fixed on the Settings screen`);
      settings = { ...DEFAULT_HTTP_SECURITY, securityLogDefaultSource: settings.securityLogDefaultSource, securityLogPageSize: settings.securityLogPageSize, securityLogAlertMinSeverity: settings.securityLogAlertMinSeverity, securityLogAlertsEnabled: settings.securityLogAlertsEnabled, securityLogExportRequiresStepUp: settings.securityLogExportRequiresStepUp };
    }
    this.cached = { at: Date.now(), settings };
    return settings;
  }

  /** Express middleware, before the session guard: base + SEC27-05 headers, then SEC27-06 CORS. */
  middleware() {
    return (req: Request, res: Response, next: NextFunction): void => {
      void this.effective().then((settings) => {
        makeSecurityHeaders(settings)(req, res, () => corsMiddleware(settings, this.corsEnvironment)(req, res, next));
      }, next);
    };
  }

  private dto(row: StateRow): HttpSecurityDto {
    const settings = httpSecurityFromStored(row.stored, this.bootstrap());
    const stored = httpSecurityToStored(settings);
    const notices: HttpSecurityDto['notices'] = [];
    if (!settings.productionGuard.enabled) notices.push('production_guard_off');
    if (settings.permissionsPolicy === 'off' || settings.coop === 'off' || settings.coop === 'unsafe-none'
      || settings.coep === 'off' || settings.coep === 'unsafe-none' || settings.corp === 'off' || settings.corp === 'cross-origin') {
      notices.push('weak_headers');
    }
    if (settings.corsOrigins.some((o) => o.startsWith('http://'))) notices.push('http_cors_origin');
    if (settings.corsOrigins.length > 0 && !settings.corsAllowCredentials) notices.push('cors_credentials_off');
    if (guardExceptionActive(settings)) notices.push('production_guard_exception');
    if (settings.headerExceptions.some((e) => Date.parse(e.expires_at) > Date.now())) notices.push('header_exception_active');
    return {
      ...(stored as Omit<HttpSecurityDto, 'source' | 'environment' | 'guard_problems' | 'notices' | 'updated_at' | 'updated_by' | 'version' | 'can_edit'>),
      source: row.stored === null ? 'environment' : 'database',
      environment: {
        node_env: this.config.nodeEnv,
        cookie_secure: this.config.cookieSecure,
        app_base_url_https: this.config.appBaseUrl ? this.config.appBaseUrl.startsWith('https://') : null,
        cors_environment: this.corsEnvironment,
        weak_secrets: this.config.guardFacts?.weakSecrets ?? [],
        debug_switches: this.config.guardFacts?.debugSwitches ?? [],
      },
      guard_problems: productionGuardProblems(this.guardInput(settings)),
      notices,
      updated_at: row.updated_at,
      updated_by: row.updated_by,
      version: row.version,
      can_edit: row.can_edit,
    };
  }

  async get(auth: AuthContext): Promise<HttpSecurityDto> {
    return this.dto(await this.dbCall.call<StateRow>(auth, Prisma.sql`SELECT http_security_state() AS r`));
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<HttpSecurityDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const { reason, ...value } = b;
    const settings = httpSecurityFromStored(value, DEFAULT_HTTP_SECURITY);
    const invalid = validateHttpSecurity(settings);
    // The stored read path drops non-exact origins silently; the write path must refuse them.
    if (settings.corsOrigins.length !== value.cors_origins.length) {
      invalid.push('cors_origins: every entry must be one exact origin (https://host[:port], no wildcard, no path)');
    }
    for (const env of CORS_ENVIRONMENTS) {
      if (settings.corsEnvironments[env].origins.length !== value.cors_environments[env].origins.length) {
        invalid.push(`cors_environments.${env}.origins: every entry must be one exact origin (https://host[:port], no wildcard, no path)`);
      }
    }
    if (settings.headerExceptions.length !== value.header_exceptions.length) {
      invalid.push('header_exceptions: every exception needs a unique id, a valid target/value, a plain path prefix, a documented reason and a future expiry');
    }
    if (invalid.length > 0) {
      throw problems.validation(invalid.map((message) => ({ path: `/${message.split(':')[0]}`, code: 'invalid', message })));
    }
    const guard = productionGuardProblems(this.guardInput(settings));
    if (guard.length > 0 && !guardExceptionActive(settings)) {
      throw problems.validation(guard.map((message) => ({ path: '/production_guard_enabled', code: 'invalid', message })));
    }
    const before = await this.get(auth);
    const row = await this.dbCall.call<StateRow>(auth,
      Prisma.sql`SELECT admin_set_http_security(${JSON.stringify(httpSecurityToStored(settings))}::jsonb, ${reason}::text, ${etag}::int) AS r`);
    this.cached = null;
    const headersChanged = before.permissions_policy !== settings.permissionsPolicy || before.coop !== settings.coop
      || before.coep !== settings.coep || before.corp !== settings.corp;
    if (headersChanged) await this.applyHeaders(auth, settings, before, row.version);
    return this.dto(row);
  }
  /** Flips the web document's headers on this server through the state file the sham-pmis-http-headers.path unit watches. A failed write reverts the setting and answers 503 (the page-policy mechanism, migration 1121). */
  private async applyHeaders(auth: AuthContext, settings: HttpSecuritySettings, before: HttpSecurityDto, version: number): Promise<void> {
    const file = this.config.httpHeadersStateFile ?? '/etc/sham/http-headers';
    const text = `permissions_policy=${settings.permissionsPolicy}\ncoop=${settings.coop}\ncoep=${settings.coep}\ncorp=${settings.corp}\n`;
    try {
      await writeFile(file, text, 'utf8');
    } catch (e) {
      this.log.error(`the browser header settings could not be written to ${file}: ${(e as Error).message}`);
      try {
        const revert = httpSecurityFromStored({
          cors_origins: before.cors_origins, permissions_policy: before.permissions_policy, coop: before.coop,
          coep: before.coep, corp: before.corp, cors_max_age_seconds: before.cors_max_age_seconds,
          cors_allow_credentials: before.cors_allow_credentials,
          security_log_default_source: before.security_log_default_source, security_log_page_size: before.security_log_page_size,
          production_guard_enabled: before.production_guard_enabled, guard_require_https_cors: before.guard_require_https_cors,
          guard_require_secure_cookie: before.guard_require_secure_cookie,
          guard_require_https_base_url: before.guard_require_https_base_url,
          guard_forbid_weak_headers: before.guard_forbid_weak_headers,
          header_exceptions: before.header_exceptions, cors_environments: before.cors_environments,
          guard_exception: before.guard_exception,
          security_log_alert_min_severity: before.security_log_alert_min_severity,
          security_log_alerts_enabled: before.security_log_alerts_enabled,
          security_log_export_requires_step_up: before.security_log_export_requires_step_up,
        }, DEFAULT_HTTP_SECURITY);
        await this.dbCall.call<StateRow>(auth, Prisma.sql`SELECT admin_set_http_security(${JSON.stringify(httpSecurityToStored(revert))}::jsonb, ${'revert: the browser header settings could not be applied on this server'}::text, ${version}::int) AS r`);
        this.cached = null;
      } catch (e2) {
        this.log.error(`the revert of the browser header settings failed too: ${(e2 as Error).message}`);
      }
      throw new ServiceUnavailableException('The browser header settings could not be applied on this server, so the setting was not changed. Run the installer again so the headers unit is installed, then retry.');
    }
  }
}
