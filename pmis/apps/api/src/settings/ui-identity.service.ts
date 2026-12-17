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
import { fileLimit, FILE_LIMIT_RANGES } from '../file-limits/file-limits';
import { uiPrefsSchema, UiPrefs } from './ui-prefs';
import { sniff } from '../documents/sniff';

/** The visible UI designs (owner decision 2026-11-19, migration 0130; design list in migration 9731). `current` is today's look and the default. The design is independent of the internal code identifier and of the display name. */
export const UI_BRANDS = ['current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'primer'] as const;
export type UiBrand = (typeof UI_BRANDS)[number];

/** A design value an upgraded client may still send; it reads as the same design and is stored under the listed name. */
export const normalizeUiBrand = (b: unknown): UiBrand | null =>
  b === 'sham' ? 'sapphire' : typeof b === 'string' && (UI_BRANDS as readonly string[]).includes(b) ? (b as UiBrand) : null;
export const uiBrandInput = z.preprocess((b) => normalizeUiBrand(b) ?? b, z.enum(UI_BRANDS));

const putBody = z.object({
  default_brand: uiBrandInput,
  allow_user_choice: z.boolean(),
  /** 0241: the organization appearance defaults; omitted keeps the current ones. */
  defaults: uiPrefsSchema.optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

/** 0243: an identity image (ui_assets). The bytes are served by GET /ui/assets/:key; this is the metadata. */
export interface UiAssetDto {
  key: string;
  mime: 'image/png' | 'image/jpeg' | 'image/svg+xml' | 'image/webp';
  enabled: boolean;
  /** Shown on the sign-in page (off by default; the public read needs it with `enabled`). */
  show_on_login: boolean;
  /** Used as the browser tab icon (off by default). */
  use_as_favicon: boolean;
  version: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
}

const logoEnabledBody = z.object({
  enabled: z.boolean(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

const logoDisplayBody = z.object({
  show_on_login: z.boolean(),
  use_as_favicon: z.boolean(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

/** The public read (no session): which purposes show the logo, with the version for cache busting. */
export interface UiPublicIdentityDto {
  login: { version: number; mime: UiAssetDto['mime'] } | null;
  favicon: { version: number; mime: UiAssetDto['mime'] } | null;
}
const UI_PUBLIC_PURPOSES = ['login', 'favicon'] as const;
const PUBLIC_LIMIT_PER_IP = 120;
const PUBLIC_WINDOW_MS = 60_000;

/** The hard multipart ceiling of the logo upload route: the top of the branding_image_max_kb range plus the form overhead. The effective cap is the setting. */
export const UI_LOGO_MAX_BYTES = FILE_LIMIT_RANGES.branding_image_max_kb[1] * 1024;

/** 0920: the product name of the browser tab and the app manifest (setting ui.product_name). Public read: an organization label only. */
export interface UiProductNameDto { name: string; is_default: boolean; version: number }
const productNameBody = z.object({
  name: z.string().trim().min(2).max(60),
  reason: z.string().trim().min(3).max(1000),
}).strict();

/** The short name of the installed app: the name itself when it fits 12 characters, else the initials of its words (at most 6), else its first 12 characters. */
function manifestShortName(name: string): string {
  if (name.length <= 12) return name;
  const initials = name.split(/\s+/).filter(Boolean).map((w) => Array.from(w)[0]!.toUpperCase()).join('');
  return initials.length >= 2 && initials.length <= 6 ? initials : name.slice(0, 12).trim();
}

/** 0920: the web app manifest with the product name from Settings > Identity; the rest is the fixed field-mode manifest of the web app. */
export function manifestOf(name: string): Record<string, unknown> {
  return {
    name,
    short_name: manifestShortName(name),
    description: 'Field mode: read your tasks, take snag photos and submit the fix, even without a connection.',
    start_url: '/field',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#12545c',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  };
}

export interface UiIdentityDto {
  default_brand: UiBrand;
  allow_user_choice: boolean;
  /** 0241: the organization appearance defaults (users without a personal choice see these). */
  defaults: UiPrefs;
  /** 0241: the dimensions and their allowed values (ui_pref_options), so the client builds the pickers from the database. */
  pref_options: Record<string, string[]>;
  brands: UiBrand[];
  /** 0243: the workspace logo (ui_asset_state); null when none was uploaded. */
  logo: UiAssetDto | null;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * Settings, Identity & themes (migration 0130, contract 0.15.41): the organization default design and whether users may choose their own (setting `ui.identity`).
 * Every signed-in user reads it (it drives the UI). Changing it needs a System Admin or a delegate of `settings` edit for all regions, a reason, a step-up and
 * If-Match; the database checks the right again, the version, and writes the audit row (ui_identity_update, before and after).
 */
@Injectable()
export class UiIdentityService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService, private readonly limiter: RateLimiter) {}

  private async one(sql: Prisma.Sql): Promise<UiIdentityDto> {
    const rows = await this.db.tx.$queryRaw<{ r: UiIdentityDto }[]>(sql);
    return rows[0]!.r;
  }

  /** GET /settings/identity */
  get(): Promise<UiIdentityDto> {
    return this.one(Prisma.sql`SELECT ui_identity_state() AS r`);
  }

  /** PUT /settings/identity */
  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<UiIdentityDto> {
    const b = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    // Omitted defaults keep the current ones (read through the same state door the GET uses).
    const defaults = b.defaults ?? (await this.get()).defaults;
    return this.one(Prisma.sql`SELECT admin_set_ui_identity(${b.default_brand}::text, ${b.allow_user_choice}::boolean, ${JSON.stringify(defaults)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
  }

  private async asset(sql: Prisma.Sql): Promise<UiAssetDto> {
    const rows = await this.db.tx.$queryRaw<{ r: UiAssetDto | null }[]>(sql);
    return rows[0]!.r!;
  }

  /** PUT /settings/identity/logo (0243): upload the workspace logo; an upload always enables it. */
  async putLogo(auth: AuthContext, ifMatch: string | undefined, file: { mimetype: string; buffer: Buffer } | undefined, reason: unknown): Promise<UiAssetDto> {
    if (!file || !file.buffer?.length) throw problems.validation([{ path: '/file', code: 'required', message: 'Choose an image file.' }]);
    const maxKb = fileLimit('branding_image_max_kb');
    if (file.buffer.length > maxKb * 1024) throw problems.validation([{ path: '/file', code: 'invalid', message: `The image must be ${maxKb} KiB at most.` }]);
    if (file.buffer.length > UI_LOGO_MAX_BYTES) throw problems.validation([{ path: '/file', code: 'file_too_large', message: 'The logo image is too large.' }]);
    // The client-sent MIME type is never trusted: the stored type is decided from the bytes (an SVG with
    // scripts, including entity-encoded ones, is refused by the same check documents use).
    const sniffed = sniff(file.buffer);
    if (!sniffed.ok || !['png', 'jpg', 'svg', 'webp'].includes(sniffed.ext)) throw problems.validation([{ path: '/file', code: 'format_not_allowed', message: 'Choose a PNG, JPEG, SVG or WebP image.' }]);
    const r = z.string().trim().min(3).max(1000).safeParse(reason);
    if (!r.success) throw problems.validation([{ path: '/reason', code: 'invalid', message: 'A reason of 3+ characters is required.' }]);
    await this.access.requireAdmin('settings', 'edit');
    // The very first upload has no version to send; once a logo exists, If-Match is required like everywhere else.
    const first = (ifMatch === undefined || ifMatch.trim() === '') && !(await this.get()).logo;
    const etag = first ? null : parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.asset(Prisma.sql`SELECT admin_put_ui_asset('logo', ${sniffed.mime}::text, ${file.buffer}::bytea, ${r.data}::text, ${etag}::int) AS r`);
  }

  /** PATCH /settings/identity/logo (0243): show or hide the logo (hide never delete). */
  async setLogoEnabled(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<UiAssetDto> {
    const b = parse(logoEnabledBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.asset(Prisma.sql`SELECT admin_set_ui_asset_enabled('logo', ${b.enabled}::boolean, ${b.reason}::text, ${etag}::int) AS r`);
  }

  /** PATCH /settings/identity/logo/display (0243): where the logo shows outside the app (sign-in page, browser tab icon). */
  async setLogoDisplay(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<UiAssetDto> {
    const b = parse(logoDisplayBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.asset(Prisma.sql`SELECT admin_set_ui_asset_display('logo', ${b.show_on_login}::boolean, ${b.use_as_favicon}::boolean, ${b.reason}::text, ${etag}::int) AS r`);
  }

  /** GET /ui/public/product-name (no session, 0920): the product name for the sign-in tab title and the manifest. */
  async publicProductName(ip: string | null): Promise<UiProductNameDto> {
    await this.hitPublic(ip);
    const rows = await this.db.tx.$queryRaw<{ r: UiProductNameDto }[]>(Prisma.sql`SELECT ui_product_name_public() AS r`);
    return rows[0]!.r;
  }

  /** PUT /settings/identity/product-name (0920): change the product name; System Admin or an all-regions delegate of settings edit, a reason, a step-up and If-Match. */
  async setProductName(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<UiProductNameDto> {
    const b = parse(productNameBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: UiProductNameDto }[]>(Prisma.sql`SELECT admin_set_ui_product_name(${b.name}::text, ${b.reason}::text, ${etag}::int) AS r`);
    return rows[0]!.r;
  }

  private async hitPublic(ip: string | null): Promise<void> {
    const wait = await this.limiter.hit(`ui-public:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT_PER_IP, PUBLIC_WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
  }

  /** GET /ui/public/identity (no session): only which public places show the logo. */
  async publicIdentity(ip: string | null): Promise<UiPublicIdentityDto> {
    await this.hitPublic(ip);
    const rows = await this.db.tx.$queryRaw<{ r: UiPublicIdentityDto }[]>(Prisma.sql`SELECT ui_asset_public_state() AS r`);
    return rows[0]!.r;
  }

  /** GET /ui/public/logo/:purpose (no session): the logo bytes for the sign-in page or the tab icon, only while switched on. */
  async publicLogo(purpose: string, ip: string | null): Promise<{ mime: string; bytes: Buffer; version: number }> {
    await this.hitPublic(ip);
    if (!(UI_PUBLIC_PURPOSES as readonly string[]).includes(purpose)) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ mime: string; bytes: Buffer; version: number }[]>`SELECT mime, bytes, version FROM ui_asset_public(${purpose}::text)`;
    if (!rows[0]) throw problems.notFound();
    return rows[0];
  }

  /** GET /ui/assets/:key (0243): the bytes of an enabled identity image. */
  async getAsset(key: string): Promise<{ mime: string; bytes: Buffer; version: number }> {
    const rows = await this.db.tx.$queryRaw<{ mime: string; bytes: Buffer; version: number }[]>`SELECT mime, bytes, version FROM ui_asset_get(${key}::text)`;
    if (!rows[0]) throw problems.notFound();
    return rows[0];
  }
}
