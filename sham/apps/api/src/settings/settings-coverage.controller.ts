import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { Auth } from '../auth/decorators';
import { RateLimiter } from '../auth/rate-limiter';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';

export interface BackendDoorInput {
  door: string;
  kind: 'api' | 'sql' | 'job';
  ui_route: string | null;
  label_en: string;
  label_ar: string;
  reason: string;
}

const KINDS = new Set(['api', 'sql', 'job']);

/** Read cap per signed-in user for the coverage view (three definer aggregations per call). */
const COVERAGE_PER_USER_PER_MINUTE = 60;
/** Write cap per signed-in user for the registry (one audited row per call). */
const BACKEND_DOORS_PER_USER_PER_MINUTE = 10;

/**
 * Report2 F5/F6/F7 input door: one registry row, fully checked before the SQL
 * door sees it. A UI route, when given, is an in-app path only (no scheme, no
 * query/fragment), so the registry can never point an admin off-site.
 */
export function parseBackendDoor(body: unknown): BackendDoorInput {
  const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const door = text(b.door);
  const kind = text(b.kind);
  const uiRoute = text(b.ui_route);
  const labelEn = text(b.label_en);
  const labelAr = text(b.label_ar);
  const reason = text(b.reason);
  const errors: { path: string; code: string; message: string }[] = [];
  if (!/^[A-Za-z0-9_./:-]{1,160}$/.test(door)) errors.push({ path: '/door', code: 'invalid', message: 'door is required (letters, digits, _ . / : -).' });
  if (!KINDS.has(kind)) errors.push({ path: '/kind', code: 'invalid', message: 'kind must be api, sql or job.' });
  if (uiRoute && (!uiRoute.startsWith('/') || uiRoute.startsWith('//') || /[\s?#\\]/.test(uiRoute) || uiRoute.length > 300))
    errors.push({ path: '/ui_route', code: 'invalid', message: 'ui_route must be an in-app path starting with /.' });
  if (!labelEn || labelEn.length > 200) errors.push({ path: '/label_en', code: 'required', message: 'label_en is required.' });
  if (!labelAr || labelAr.length > 200) errors.push({ path: '/label_ar', code: 'required', message: 'label_ar is required.' });
  if (reason.length < 3 || reason.length > 500) errors.push({ path: '/reason', code: 'required', message: 'a reason of at least 3 characters is required.' });
  if (errors.length) throw problems.validation(errors);
  return { door, kind: kind as BackendDoorInput['kind'], ui_route: uiRoute || null, label_en: labelEn, label_ar: labelAr, reason };
}

/**
 * Report2 F5/F6/F7 (SQL doors in #3420, migration 9112): feature-switch status
 * badges, settings-page coverage (including SQL-only keys) and the
 * backend-doors-without-UI registry, for Settings > Data > Coverage. The
 * database checks settings view/edit rights inside each definer door; this
 * controller adds no right of its own. Auth is required explicitly on both
 * routes (the global guard already refuses unauthenticated calls, this is the
 * second lock, and it keeps personal API tokens and guest accounts out: tokens
 * are read-only and guests are read-only). Both routes are rate limited per
 * signed-in user. Merge order: #3420 before this PR.
 */
@Controller('settings/coverage')
export class SettingsCoverageController {
  constructor(
    private readonly db: DbService,
    private readonly limiter: RateLimiter,
    private readonly access: AccessService,
  ) {}

  @Get()
  async coverage(@Auth() auth: AuthContext): Promise<{ switches: unknown; settings: unknown; backend: unknown }> {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    // System Admin or a delegate of admin.settings view (the same test the SQL doors repeat): a signed-in non-admin is refused before any aggregation runs.
    await this.access.requireAdmin('admin.settings', 'view');
    const wait = await this.limiter.hit(`settings-coverage:user:${auth.user.id}`, COVERAGE_PER_USER_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    const rows = await this.db.tx.$queryRaw<{ switches: unknown; settings: unknown; backend: unknown }[]>`
      SELECT feature_switch_status_json() AS switches,
             settings_coverage_json() AS settings,
             backend_ui_coverage_json() AS backend`;
    const row = rows[0];
    return { switches: row?.switches ?? { items: [] }, settings: row?.settings ?? { total: 0, sql_only: 0, items: [] }, backend: row?.backend ?? { total: 0, without_ui: 0, items: [] } };
  }

  @Post('backend-doors')
  @HttpCode(200)
  async registerBackendDoor(@Auth() auth: AuthContext, @Body() body: unknown): Promise<{ backend: unknown }> {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    await this.access.requireAdmin('admin.settings', 'edit');
    const v = parseBackendDoor(body);
    const wait = await this.limiter.hit(`settings-coverage:backend-doors:user:${auth.user.id}`, BACKEND_DOORS_PER_USER_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>`
      SELECT admin_register_backend_door(${v.door}::text, ${v.kind}::text, ${v.ui_route}::text,
        ${v.label_en}::text, ${v.label_ar}::text, ${v.reason}::text) AS j`;
    return { backend: rows[0]?.j ?? { total: 0, without_ui: 0, items: [] } };
  }
}
