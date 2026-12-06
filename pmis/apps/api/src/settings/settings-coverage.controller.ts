import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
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
 * controller adds no right of its own. Merge order: #3420 before this PR.
 */
@Controller('settings/coverage')
export class SettingsCoverageController {
  constructor(private readonly db: DbService) {}

  @Get()
  async coverage(): Promise<{ switches: unknown; settings: unknown; backend: unknown }> {
    const rows = await this.db.tx.$queryRaw<{ switches: unknown; settings: unknown; backend: unknown }[]>`
      SELECT feature_switch_status_json() AS switches,
             settings_coverage_json() AS settings,
             backend_ui_coverage_json() AS backend`;
    const row = rows[0];
    return { switches: row?.switches ?? { items: [] }, settings: row?.settings ?? { total: 0, sql_only: 0, items: [] }, backend: row?.backend ?? { total: 0, without_ui: 0, items: [] } };
  }

  @Post('backend-doors')
  @HttpCode(200)
  async registerBackendDoor(@Body() body: unknown): Promise<{ backend: unknown }> {
    const v = parseBackendDoor(body);
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>`
      SELECT admin_register_backend_door(${v.door}::text, ${v.kind}::text, ${v.ui_route}::text,
        ${v.label_en}::text, ${v.label_ar}::text, ${v.reason}::text) AS j`;
    return { backend: rows[0]?.j ?? { total: 0, without_ui: 0, items: [] } };
  }
}
