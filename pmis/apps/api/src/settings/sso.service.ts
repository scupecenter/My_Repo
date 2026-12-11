import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';
import { StepUpService } from '../auth/step-up.service';
import { encryptSecret, parseEncKey } from '../auth/totp';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { inSsoDoor } from '../auth/sso-door';

/** AAD of the client-secret envelope: binds it to this setting (encryptSecret, auth/totp.ts). */
export const SSO_SECRET_AAD = 'security.sso';

const putBody = z.object({
  enabled: z.boolean(),
  issuer_url: z.string().trim().max(300),
  client_id: z.string().trim().max(200),
  /** Empty keeps the stored secret. A new value is encrypted here (AES-256-GCM, TOTP_ENC_KEY) before it reaches the setting. */
  client_secret: z.string().max(500).default(''),
  scopes: z.string().trim().max(200).default('openid profile email'),
  button_en: z.string().trim().max(80).default(''),
  button_ar: z.string().trim().max(80).default(''),
  reason: z.string().trim().min(3).max(1000),
}).strict();

const allowLinkBody = z.object({ allowed: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict();

interface SsoStateJson {
  enabled: boolean;
  issuer_url: string;
  client_id: string;
  has_secret: boolean;
  scopes: string;
  button_en: string;
  button_ar: string;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

export interface SsoPublicDto { enabled: boolean; button_en: string; button_ar: string }

const PUBLIC_LIMIT_PER_IP = 30;
const PUBLIC_WINDOW_MS = 60_000;

/**
 * SSO sign-in with OpenID Connect (N-065, migration 0906, contract `settings`): the guarded setting security.sso.
 * System Admin only; the write needs a reason, step-up and If-Match and is audited (admin_set_sso). The client secret
 * never leaves the API process in clear: the setting holds the envelope, reads show only has_secret.
 */
@Injectable()
export class SsoService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin changes the SSO settings.' });
  }

  /** GET /settings/sso */
  async get(): Promise<SsoStateJson> {
    await this.requireSystemAdmin();
    const r = await this.db.tx.$queryRaw<{ j: SsoStateJson }[]>(Prisma.sql`SELECT sso_state() AS j`);
    return r[0]!.j;
  }

  /** GET /settings/sso/public: the little the sign-in page shows before anyone signs in. */
  async publicConfig(ip: string | null): Promise<SsoPublicDto> {
    const wait = await this.limiter.hit(`sso-public:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT_PER_IP, PUBLIC_WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
    const r = await inSsoDoor(this.db, 'sso_login', (tx) => tx.$queryRaw<{ j: SsoPublicDto }[]>(Prisma.sql`SELECT sso_public() AS j`));
    return r[0]!.j;
  }

  /** PUT /settings/sso */
  async put(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<SsoStateJson> {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putBody, raw);
    let secretEnc = '';
    if (b.client_secret) {
      const key = parseEncKey(this.config.totpEncKey);
      if (!key) throw new ProblemException(500, 'internal_error', { detail: 'The secret key is not configured.' });
      secretEnc = encryptSecret(key, SSO_SECRET_AAD, Buffer.from(b.client_secret, 'utf8'));
    }
    const r = await this.db.tx.$queryRaw<{ j: SsoStateJson }[]>(Prisma.sql`
      SELECT admin_set_sso(${b.enabled}::boolean, ${b.issuer_url}::text, ${b.client_id}::text, ${secretEnc}::text,
        ${b.scopes}::text, ${b.button_en}::text, ${b.button_ar}::text, ${b.reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }

  /** PUT /settings/sso/users/:user_id/link: the admin's explicit consent that this existing account links to the OIDC identity at its next SSO sign-in (or takes it back). System Admin + step-up; a System Admin account is never a target. */
  async allowLink(auth: AuthContext, userId: string, raw: unknown): Promise<Record<string, unknown>> {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const b = parse(allowLinkBody, raw);
    if (!/^[0-9a-f-]{36}$/i.test(userId)) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT admin_allow_oidc_link(${userId}::uuid, ${b.allowed}::boolean, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }
}
