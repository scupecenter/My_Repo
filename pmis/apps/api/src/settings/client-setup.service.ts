import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { TrialGateService } from '../auth/trial-gate.service';
import { RateLimiter } from '../auth/rate-limiter';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { problems } from '../common/problem';
import { DbDoorService } from '../platform/db-door';
import type { UiAssetDto } from '../platform/ui-identity.service';
import { SYSTEM_VERSION } from './login-page.service';
import { SYSTEM_IDENTIFIER, type SystemIdentifier } from '../common/system-identifier';

/**
 * Settings, Client Setup (migration 10860, contract 0.15.10860; client font + default theme migration 12612,
 * contract 0.15.12612; system footer migration 12230, contract 0.15.12230):
 * the one section for everything client-related at installation.
 * Client branding (white-label) and the trial period are admin settings, off by default; nothing activates by itself. Branding is the
 * display layer only (client name, colours, surfaces); the logo stays the workspace logo of the identity (0243) and the design themes
 * stay ui.identity (0130). Writes need a System Admin or an all-regions delegate of `settings` edit, a reason, a step-up and If-Match;
 * the database checks the right again, validates, and writes the audit row.
 */
interface ClientBrandingDto {
  enabled: boolean;
  client_name: string;
  short_name: string;
  primary_color: string;
  accent_color: string;
  font_family: 'default' | 'arabic_first' | 'system' | 'serif';
  default_theme: 'user' | 'light' | 'dark' | 'system';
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

type TrialDemoData = 'none' | 'sample' | 'full';
type TrialExpiryBehaviour = 'notify_only' | 'read_only' | 'block_signin';
type TrialStatus = 'disabled' | 'not_started' | 'active' | 'expiring' | 'expired';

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
  font_family?: 'default' | 'arabic_first' | 'system' | 'serif';
  default_theme?: 'user' | 'light' | 'dark' | 'system';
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

type SystemFooterLinkKey =
  | 'terms'
  | 'privacy'
  | 'security'
  | 'support'
  | 'documentation'
  | 'status'
  | 'cookies'
  | 'do_not_share';

interface SystemFooterLinkDto {
  visible: boolean;
  url: string;
  title_en: string;
  title_ar: string;
  body_en: string;
  body_ar: string;
}

export interface SystemFooterDto {
  /** Internal code identifier from its one source; never read from settings or the database, never changeable. */
  identifier: SystemIdentifier;
  /** Derived at read time; never stored or accepted as input. */
  year: number;
  system_version: string;
  responsible_entity_en: string;
  responsible_entity_ar: string;
  contact_email: string;
  contact_url: string;
  jurisdiction_en: string;
  jurisdiction_ar: string;
  effective_date: string;
  show_on_login: boolean;
  show_in_settings: boolean;
  show_in_reports: boolean;
  links: Partial<Record<SystemFooterLinkKey, SystemFooterLinkDto>>;
  updated_at?: string | null;
  updated_by?: { id: string; display_name: string; employee_id: string | null } | null;
  can_edit?: boolean;
  version: number;
}

const color = z.string().trim().regex(/^(#[0-9a-fA-F]{6})?$/, 'Use a colour like #12545c.');
const brandingBody = z.object({
  enabled: z.boolean(),
  client_name: z.string().trim().max(60),
  short_name: z.string().trim().max(24),
  primary_color: color,
  accent_color: color,
  // 12612: optional so a client built before the font/theme fields still saves; the database stores the defaults.
  font_family: z.enum(['default', 'arabic_first', 'system', 'serif']).optional().default('default'),
  default_theme: z.enum(['user', 'light', 'dark', 'system']).optional().default('user'),
  show_on_login: z.boolean(),
  show_in_app: z.boolean(),
  show_in_reports: z.boolean(),
  show_in_emails: z.boolean(),
  footer_text: z.string().trim().max(200),
  support_email: z.union([z.literal(''), z.string().trim().email().max(120)]),
  website: z.union([z.literal(''), z.string().trim().url().max(200).refine((v) => /^https?:\/\//.test(v), 'Use a website address starting with http:// or https://.')]),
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

const httpsUrl = z.union([z.literal(''), z.string().trim().url().max(500).refine((v) => v.startsWith('https://'), 'Use an https address.')]);
const footerLinkBody = z.object({
  visible: z.boolean(),
  url: httpsUrl,
  title_en: z.string().trim().max(120),
  title_ar: z.string().trim().max(120),
  body_en: z.string().trim().max(20000),
  body_ar: z.string().trim().max(20000),
}).strict();
// Strict on purpose: identifier/year (or any other field) in the body is refused, so the identifier and
// the current year can never become settings through this door.
const footerBody = z.object({
  responsible_entity_en: z.string().trim().max(120),
  responsible_entity_ar: z.string().trim().max(120),
  contact_email: z.union([z.literal(''), z.string().trim().email().max(120)]),
  contact_url: httpsUrl,
  jurisdiction_en: z.string().trim().max(120),
  jurisdiction_ar: z.string().trim().max(120),
  effective_date: z.union([z.literal(''), z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && d.getUTCFullYear() >= 2000 && d.getUTCFullYear() <= 2100;
  }, 'Use a real date like 2026-12-15.')]),
  show_on_login: z.boolean(),
  show_in_settings: z.boolean(),
  show_in_reports: z.boolean(),
  links: z.object({
    terms: footerLinkBody, privacy: footerLinkBody, security: footerLinkBody, support: footerLinkBody,
    documentation: footerLinkBody, status: footerLinkBody, cookies: footerLinkBody, do_not_share: footerLinkBody,
  }).strict(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

const PUBLIC_LIMIT_PER_IP = 120;
const PUBLIC_WINDOW_MS = 60_000;

@Injectable()
export class ClientSetupService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService, private readonly stepUp: StepUpService, private readonly limiter: RateLimiter, private readonly trialGate: TrialGateService) {}

  private one(sql: Prisma.Sql): Promise<ClientSetupDto> {
    return this.door.rawDoorR<ClientSetupDto>(sql);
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
    const r = await this.one(Prisma.sql`SELECT admin_set_client_trial(${JSON.stringify(value)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
    this.trialGate.invalidate(); // 10860: the new expiry behaviour applies at once, not after the cache window
    return r;
  }

  /** GET /settings/client-setup/trial/status: the light read behind the trial banner. */
  async trialStatus(): Promise<ClientTrialDto> {
    return this.door.rawDoorR<ClientTrialDto>(Prisma.sql`SELECT client_trial_status() AS r`);
  }

  /** GET /ui/public/client-branding (no session): the client fingerprint for the sign-in page. */
  async publicBranding(ip: string | null): Promise<ClientBrandingPublicDto> {
    const wait = await this.limiter.hit(`ui-public:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT_PER_IP, PUBLIC_WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
    return this.door.rawDoorR<ClientBrandingPublicDto>(Prisma.sql`SELECT client_branding_public() AS r`);
  }
  private footerDto(r: SystemFooterDto): SystemFooterDto {
    // Defence in depth: the fixed notice is rebuilt here, never trusted from stored settings.
    return { ...r, identifier: SYSTEM_IDENTIFIER, year: new Date().getFullYear(), system_version: SYSTEM_VERSION };
  }

  /** GET /settings/client-setup/footer: the full settings read, including hidden links, is for footer editors only. */
  async footer(): Promise<SystemFooterDto> {
    await this.access.requireAdmin('settings', 'edit');
    return this.footerDto(await this.door.rawDoorR<SystemFooterDto>(Prisma.sql`SELECT system_footer_state() AS r`));
  }

  /** PUT /settings/client-setup/footer */
  async setFooter(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<SystemFooterDto> {
    const b = parse(footerBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const { reason, ...value } = b;
    return this.footerDto(await this.door.rawDoorR<SystemFooterDto>(
      Prisma.sql`SELECT admin_set_system_footer(${JSON.stringify(value)}::jsonb, ${reason}::text, ${etag}::int) AS r`));
  }

  /** GET /ui/public/system-footer (no session): visible links and built-in page content only. */
  async publicFooter(ip: string | null): Promise<SystemFooterDto> {
    const wait = await this.limiter.hit(`ui-public-footer:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT_PER_IP, PUBLIC_WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
    return this.footerDto(await this.door.rawDoorR<SystemFooterDto>(Prisma.sql`SELECT system_footer_public() AS r`));
  }
}
