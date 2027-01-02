import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { checkIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import { putSettingsSidebarSchema } from './settings-sidebar.schema';
import { sanitizeSettingsSidebar, type SettingsSidebarPrefs } from '../platform/ui-pref-options';

export { sanitizeSettingsSidebar } from '../platform/ui-pref-options';

/**
 * C2-9: the settings sidebar state (collapse, reading position, last section) in users.ui_prefs, so it follows
 * the user across devices. No new migration. Writes go through the same database door as the profile
 * (idm_update_own_profile), so they are audited once with before and after (profile_updated); the merged
 * ui_prefs object is written, so the personal sidebar and appearance dimensions are never wiped by this call.
 */
@Injectable()
export class SettingsSidebarService {
  constructor(private readonly db: DbCallService) {}

  private async current(auth: AuthContext): Promise<{ version: number; ui_prefs: Record<string, unknown> }> {
    const rows = await this.db.rows<{ version: number; ui_prefs: Record<string, unknown> }>(
      Prisma.sql`SELECT coalesce((ui_prefs ->> '_version')::int, 1) AS version, ui_prefs FROM users WHERE id = ${auth.user.id}::uuid`,
    );
    const row = rows[0];
    if (!row) throw problems.unauthenticated();
    return { version: row.version, ui_prefs: row.ui_prefs ?? {} };
  }

  /** GET /settings/ui-prefs: the current settings sidebar prefs, with the profile version for If-Match. */
  async get(auth: AuthContext): Promise<{ settings_sidebar: SettingsSidebarPrefs; version: number }> {
    const { version, ui_prefs } = await this.current(auth);
    return { settings_sidebar: sanitizeSettingsSidebar(ui_prefs.settings_sidebar), version };
  }

  /** PUT /settings/ui-prefs: replaces the settings sidebar prefs (If-Match on the profile version). */
  async put(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<{ settings_sidebar: SettingsSidebarPrefs; version: number }> {
    const body = parse(putSettingsSidebarSchema, raw);
    const { version, ui_prefs } = await this.current(auth);
    checkIfMatch(ifMatch, version);
    const merged = { ...ui_prefs, settings_sidebar: body.settings_sidebar };
    await this.db.rows(Prisma.sql`SELECT idm_update_own_profile(${JSON.stringify({ ui_prefs: merged })}::jsonb) AS n`);
    return this.get(auth);
  }
}
