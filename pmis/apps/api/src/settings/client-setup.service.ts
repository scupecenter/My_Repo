import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { RateLimiter } from '../auth/rate-limiter';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';
import type { UiAssetDto } from './ui-identity.service';

/**
 * Settings, Client Setup (migration 10860, contract 0.15.10860): the one section for everything client-related at installation.
 * Client branding (white-label) and the trial period are admin settings, off by default; nothing activates by itself. Branding is the
 * display layer only (client name, colours, surfaces); the logo stays the workspace logo of the identity (0243) and the design themes
 * stay ui.identity (0130). Writes need a System Admin or an all-regions delegate of `settings` edit, a reason, a step-up and If-Match;
 * the database checks the right again, validates, and writes the audit row.
 */
export interface ClientBrandingDto {
  enabled: boolean;
  client_name: string;
  short_name: string;
  primary_color: string;
  accent_color: string;
  show_on_login: boolean;
  show_in_app: boolean;
  show_in_reports: boolean;
  show_in_emails: boolean;
  footer_text: string;
  support_email: string;
  website: string;
  logo: UiAssetDto | null;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
}

export type TrialDemoData = 'none' | 'sample' | 'full';
export type TrialExpiryBehaviour = 'notify_only' | 'read_only' | 'block_signin';
export type TrialStatus = 'disabled' | 'not_started' | 'active' | 'expiring' | 'expired';

export interface ClientTrialDto {
  enabled: boolean;
  duration_days: number;
  started_at: string | null;
  ends_at: string | null;
  days_remaining: number | null;
  status: TrialStatus;
  demo_data: TrialDemoData;
  demo_seeded_at: string | null;
  show_banner: boolean;
  banner_text: string;
  warn_days: number;
  expiry_behaviour: TrialExpiryBehaviour;
  visible_to: 'all' | 'admins';
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
}

export interface ClientSetupDto {
  branding: ClientBrandingDto;
  trial: ClientTrialDto;
  can_edit: boolean;
}

/** The public read (no session) for the sign-in page: the client fingerprint only while branding is on. */
export interface ClientBrandingPublicDto {
  enabled: boolean;
  client_name?: string;
  short_name?: string;
  primary_color?: string;
  accent_color?: string;
  show_on_login?: boolean;
  show_in_app?: boolean;
  show_in_reports?: boolean;
  show_in_emails?: boolean;
  footer_text?: string;
  support_email?: string;
  website?: string;
  logo?: { version: number; mime: UiAssetDto['mime'] } | null;
  version: number;
}

const color = z.string().trim().regex(/^(#[0-9a-fA-F]{6})?$/, 'Use a colour like #12545c.');
const brandingBody = z.object({
  enabled: z.boolean(),
  client_name: z.string().trim().max(60),
  short_name: z.string().trim().max(24),
  primary_color: color,
  accent_color: color,
  show_on_login: z.boolean(),
  show_in_app: z.boolean(),
  show_in_reports: z.boolean(),
  show_in_emails: z.boolean(),
  footer_text: z.string().trim().max(200),
  support_email: z.union([z.literal(''), z.string().trim().email().max(120)]),
  website: z.union([z.literal(''), z.string().trim().url().max(200)]),
  reason: z.string().trim().min(3).max(1000),
}).strict();

const trialBody = z.object({
  enabled: z.boolean(),
  duration_days: z.number().int().min(1).max(365),
  started_at: z.string().datetime({ offset: true }).nullable(),
  demo_data: z.enum(['none', 'sample', 'full']),
  demo_seeded_at: z.string().datetime({ offset: true }).nullable(),
  show_banner: z.boolean(),
  banner_text: z.string().trim().max(200),
  warn_days: z.number().int().min(0).max(90),
  expiry_behaviour: z.enum(['notify_only', 'read_only', 'block_signin']),
  visible_to: z.enum(['all', 'admins']),
  reason: z.string().trim().min(3).max(1000),
}).strict();

const PUBLIC_LIMIT_PER_IP = 120;
const PUBLIC_WINDOW_MS = 60_000;

@Injectable()
export class ClientSetupService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService, private readonly limiter: RateLimiter) {}

  private async one(sql: Prisma.Sql): Promise<ClientSetupDto> {
    const rows = await this.db.tx.$queryRaw<{ r: ClientSetupDto }[]>(sql);
    return rows[0]!.r;
  }

  /** GET /settings/client-setup */
  get(): Promise<ClientSetupDto> {
    return this.one(Prisma.sql`SELECT client_setup_state() AS r`);
  }

  /** PUT /settings/client-setup/branding */
  async setBranding(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<ClientSetupDto> {
    const b = parse(brandingBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const { reason, ...value } = b;
    return this.one(Prisma.sql`SELECT admin_set_client_branding(${JSON.stringify(value)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  /** PUT /settings/client-setup/trial */
  async setTrial(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<ClientSetupDto> {
    const b = parse(trialBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const { reason, ...value } = b;
    return this.one(Prisma.sql`SELECT admin_set_client_trial(${JSON.stringify(value)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  /** GET /settings/client-setup/trial/status: the light read behind the trial banner. */
  async trialStatus(): Promise<ClientTrialDto> {
    const rows = await this.db.tx.$queryRaw<{ r: ClientTrialDto }[]>(Prisma.sql`SELECT client_trial_status() AS r`);
    return rows[0]!.r;
  }

  /** GET /ui/public/client-branding (no session): the client fingerprint for the sign-in page. */
  async publicBranding(ip: string | null): Promise<ClientBrandingPublicDto> {
    const wait = await this.limiter.hit(`ui-public:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT_PER_IP, PUBLIC_WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
    const rows = await this.db.tx.$queryRaw<{ r: ClientBrandingPublicDto }[]>(Prisma.sql`SELECT client_branding_public() AS r`);
    return rows[0]!.r;
  }
}
