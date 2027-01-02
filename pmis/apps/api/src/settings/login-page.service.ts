import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { SigninSettingService } from './signin-setting.service';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { sniff } from '../documents/sniff';
import { QuarantineError, openBytes, prepareIdentityAsset, quarantineKey, quarantineSettings, scannerFromConfig } from '../documents/quarantine';

/** The system version shown to signed-in users (the post-login splash and the settings screen). Keep in sync with contracts/openapi.yaml info.version. */
export const SYSTEM_VERSION = '0.15.12230';

/** A support link under the sign-in form (0197). http(s) or mailto only; the label shows in both languages. */
const supportLink = z.object({
  label_en: z.string().trim().min(1).max(60),
  label_ar: z.string().trim().max(60).default(''),
  url: z.string().trim().min(1).max(300).regex(/^(https?:\/\/|mailto:)/i, 'http(s) or mailto only'),
}).strict();

const putBody = z.object({
  announcement_en: z.string().trim().max(280),
  announcement_ar: z.string().trim().max(280),
  announcement_kind: z.enum(['info', 'maintenance']),
  animation: z.boolean(),
  default_locale: z.enum(['en', 'ar']).nullable(),
  support_links: z.array(supportLink).max(5),
  // 0658: render-only card fields; absent keys keep their stored value
  show_remember: z.boolean().optional(),
  show_language_switch: z.boolean().optional(),
  show_theme_switch: z.boolean().optional(),
  show_help: z.boolean().optional(),
  welcome_title_en: z.string().trim().max(80).optional(),
  welcome_title_ar: z.string().trim().max(80).optional(),
  welcome_subtitle_en: z.string().trim().max(160).optional(),
  welcome_subtitle_ar: z.string().trim().max(160).optional(),
  // 0828: layout, info panel, background, overlay and the frozen notice (render only; absent keys keep their stored value)
  layout: z.enum(['single', 'split']).optional(),
  panel_side: z.enum(['start', 'end']).optional(),
  panel_title_en: z.string().trim().max(80).optional(),
  panel_title_ar: z.string().trim().max(80).optional(),
  panel_text_en: z.string().trim().max(400).optional(),
  panel_text_ar: z.string().trim().max(400).optional(),
  panel_bullets_en: z.array(z.string().trim().min(1).max(100)).max(4).optional(),
  panel_bullets_ar: z.array(z.string().trim().min(1).max(100)).max(4).optional(),
  bg_mode: z.enum(['graphic', 'images']).optional(),
  bg_transition: z.enum(['fade', 'slide', 'zoom']).optional(),
  bg_interval_s: z.number().int().min(3).max(60).optional(),
  overlay_color: z.enum(['default', 'teal', 'blue', 'violet', 'green', 'orange', 'red', 'amber']).optional(),
  overlay_opacity: z.number().int().min(0).max(80).optional(),
  frozen: z.boolean().optional(),
  frozen_until: z.string().datetime({ offset: true }).nullable().optional(),
  frozen_contact_url: z.string().trim().max(300).regex(/^(https?:\/\/|mailto:)/i, 'http(s) or mailto only').or(z.literal('')).optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

type SupportLink = z.infer<typeof supportLink>;

/** A background image slot (1 to 6) of the sign-in page, kept in the identity image store as login_bg_N. */
interface LoginBgSlot { slot: number; version: number; mime: string; enabled: boolean }
const BG_MAX_BYTES = 262144;

/** Fields both the signed-in state and the public door render; one owner (jscpd TOOLS4-FIND-20261215-02). */
interface LoginPageRenderFields {
  animation: boolean;
  default_locale: 'en' | 'ar' | null;
  support_links: SupportLink[];
  show_remember: boolean;
  show_language_switch: boolean;
  show_theme_switch: boolean;
  show_help: boolean;
  welcome_title_en: string;
  welcome_title_ar: string;
  welcome_subtitle_en: string;
  welcome_subtitle_ar: string;
  layout: 'single' | 'split';
  panel_side: 'start' | 'end';
  panel_title_en: string;
  panel_title_ar: string;
  panel_text_en: string;
  panel_text_ar: string;
  panel_bullets_en: string[];
  panel_bullets_ar: string[];
  bg_mode: 'graphic' | 'images';
  bg_transition: 'fade' | 'slide' | 'zoom';
  bg_interval_s: number;
  overlay_color: 'default' | 'teal' | 'blue' | 'violet' | 'green' | 'orange' | 'red' | 'amber';
  overlay_opacity: number;
  frozen: boolean;
  frozen_until: string | null;
  frozen_contact_url: string;
}

export interface LoginPageDto extends LoginPageRenderFields {
  announcement_en: string;
  announcement_ar: string;
  announcement_kind: 'info' | 'maintenance';
  bg_slots: LoginBgSlot[];
  server_version: string;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/** The public door (0197): ONLY what the signed-out pages render. No version, no audit data, nothing about users. */
export interface LoginPagePublicDto extends LoginPageRenderFields {
  announcement: { en: string; ar: string; kind: 'info' | 'maintenance' } | null;
  bg_images: Omit<LoginBgSlot, 'enabled'>[];
}

const PUBLIC_LIMIT_PER_IP = 120;

/**
 * Settings, Screens, Login page (owner request 2026-11-26, migration 0197, contract 0.15.97): the sign-in page announcement,
 * background animation, default language and support links (setting ui.login_page). Every signed-in user reads the state
 * (the post-login splash shows the version from it); changing it needs a System Admin or a delegate of `settings` edit for
 * all regions, a reason, a step-up and If-Match; the database checks the right again, the version, and writes the audit row
 * (login_page_update, before and after). The public read answers only what the sign-in page shows, rate limited per address.
 */
@Injectable()
export class LoginPageService extends SigninSettingService {
  constructor(db: DbService, access: AccessService, stepUp: StepUpService, limiter: RateLimiter) {
    super(db, access, stepUp, limiter);
  }
  constructor(db: DbService, access: AccessService, stepUp: StepUpService, limiter: RateLimiter, @Inject(APP_CONFIG) private readonly config: AppConfig) {

  private async one(sql: Prisma.Sql): Promise<LoginPageDto> {
    const r = await this.oneRaw<Omit<LoginPageDto, 'server_version'>>(sql);
    return { ...r, server_version: SYSTEM_VERSION };
  }

  /** GET /settings/login-page */
  get(): Promise<LoginPageDto> {
    return this.one(Prisma.sql`SELECT login_page_state() AS r`);
  }

  /** PUT /settings/login-page */
  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<LoginPageDto> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_set_login_page(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  /** GET /settings/login-page/public (no session): only what the sign-in page renders. */
  async publicConfig(ip: string | null): Promise<LoginPagePublicDto> {
    await this.publicLimit('login-page', ip, PUBLIC_LIMIT_PER_IP);
    return this.oneRaw(Prisma.sql`SELECT login_page_public() AS r`);
  }

  /** PUT /settings/login-page/background/:slot (0828): upload a background image (multipart `file` + `reason`) into slot 1 to 6; same types and size as the logo; an upload enables it. */
  async putBackground(auth: AuthContext, ifMatch: string | undefined, slot: number, file: { mimetype: string; buffer: Buffer } | undefined, reason: unknown): Promise<LoginPageDto> {
    this.checkSlot(slot);
    if (!file || !file.buffer?.length) throw problems.validation([{ path: '/file', code: 'required', message: 'Choose an image file.' }]);
    if (file.buffer.length > BG_MAX_BYTES) throw problems.validation([{ path: '/file', code: 'invalid', message: 'The image must be 256 KiB at most.' }]);
    const r = z.string().trim().min(3).max(1000).safeParse(reason);
    if (!r.success) throw problems.validation([{ path: '/reason', code: 'invalid', message: 'A reason of 3+ characters is required.' }]);
    await this.access.requireAdmin('settings', 'edit');
    const key = `login_bg_${slot}`;
    const cur = await this.db.tx.$queryRaw<{ v: number | null }[]>(Prisma.sql`SELECT (ui_asset_state(${key}::text) ->> 'version')::int AS v`);
    const first = cur[0]?.v == null && (ifMatch === undefined || ifMatch.trim() === '');
    const etag = first ? null : parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    // Item 7: the type is decided from the bytes (never the client MIME), metadata is stripped, the image is
    // really scanned and the bytea is sealed before storage, exactly like the logo.
    const sniffed = sniff(file.buffer);
    if (!sniffed.ok || !['png', 'jpg', 'svg', 'webp'].includes(sniffed.ext)) {
      throw problems.validation([{ path: '/file', code: 'format_not_allowed', message: 'Choose a PNG, JPEG, SVG or WebP image.' }]);
    }
    const cfgRows = await this.db.tx.$queryRaw<{ j: { quarantine?: unknown } }[]>(Prisma.sql`SELECT public.file_protection_settings_json() AS j`).catch((err: unknown) => { console.warn('[p1] login-page.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return []; });
    let stored: Buffer;
    try {
      stored = (await prepareIdentityAsset(quarantineKey(this.config.totpEncKey), `ui_asset:${key}`, file.buffer, sniffed.ext,
        scannerFromConfig(this.config.scan), quarantineSettings(cfgRows[0]?.j?.quarantine ?? null))).stored;
    } catch (e) {
      if (e instanceof QuarantineError) throw problems.validation([{ path: '/file', code: e.code, message: e.message }]);
      throw e;
    }
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_put_ui_asset(${key}::text, ${sniffed.mime}::text, ${stored}::bytea, ${r.data}::text, ${etag}::int)`);
    return this.get();
  }

  /** PATCH /settings/login-page/background/:slot (0828): show or hide a background image (hide never delete). */
  async setBackgroundEnabled(auth: AuthContext, ifMatch: string | undefined, slot: number, raw: unknown): Promise<LoginPageDto> {
    this.checkSlot(slot);
    const b = parse(z.object({ enabled: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_set_ui_asset_enabled(${`login_bg_${slot}`}::text, ${b.enabled}::boolean, ${b.reason}::text, ${etag}::int)`);
    return this.get();
  }

  private checkSlot(slot: number): void {
    if (!Number.isInteger(slot) || slot < 1 || slot > 6) throw problems.notFound();
  }

  /** GET /settings/login-page/background/:slot (no session): the bytes of an enabled background image, only while the images are the chosen background. */
  async publicBackground(slot: number, ip: string | null): Promise<{ mime: string; bytes: Buffer; version: number }> {
    await this.publicLimit('login-page', ip, PUBLIC_LIMIT_PER_IP);
    this.checkSlot(slot);
    const rows = await this.db.tx.$queryRaw<{ mime: string; bytes: Buffer; version: number }[]>(Prisma.sql`SELECT mime, bytes, version FROM login_page_bg(${slot}::int)`);
    if (!rows[0]) throw problems.notFound();
    return { ...rows[0], bytes: openBytes(quarantineKey(this.config.totpEncKey), `ui_asset:login_bg_${slot}`, Buffer.from(rows[0].bytes)) };
  }
}
