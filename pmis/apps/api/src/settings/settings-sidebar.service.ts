import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { checkIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
<<<<<<< branch
import { DbService } from '../db/db.service';
=======
import { DbCallService } from '../db/db-call.service';
>>>>>>> main
import { putSettingsSidebarSchema } from './settings-sidebar.schema';
import type { SettingsSidebarPrefs } from './ui-prefs';

const SECTION_KEY = /^[a-z0-9_]+\/[a-z0-9_]+$/;
const GROUP_KEY = /^[a-z0-9_]+(\/[a-z0-9_]+)?$/;
const cleanList = (v: unknown, max: number, key: RegExp): string[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of v) {
    if (typeof x === 'string' && key.test(x) && !seen.has(x)) { seen.add(x); out.push(x); }
  }
  return out.slice(0, max);
};

/** Keeps only the known keys with allowed values (stored data is already checked; this guards older copies). */
export function sanitizeSettingsSidebar(raw: unknown): SettingsSidebarPrefs {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const out: SettingsSidebarPrefs = {};
  const collapsed = cleanList(r.collapsed, 50, GROUP_KEY); if (collapsed) out.collapsed = collapsed;
  const read = cleanList(r.read, 500, SECTION_KEY); if (read) out.read = read;
  if (typeof r.last_section === 'string' && SECTION_KEY.test(r.last_section)) out.last_section = r.last_section;
  else if (r.last_section === null) out.last_section = null;
  if (r.home === 'default' || r.home === 'last_section') out.home = r.home;
  if (typeof r.mobile_collapsed === 'boolean') out.mobile_collapsed = r.mobile_collapsed;
  return out;
}

/**
 * C2-9: the settings sidebar state (collapse, reading position, last section) in users.ui_prefs, so it follows
 * the user across devices. No new migration. Writes go through the same database door as the profile
 * (idm_update_own_profile), so they are audited once with before and after (profile_updated); the merged
 * ui_prefs object is written, so the personal sidebar and appearance dimensions are never wiped by this call.
 */
@Injectable()
export class SettingsSidebarService {
<<<<<<< branch
  constructor(private readonly db: DbService) {}

  private async current(auth: AuthContext): Promise<{ version: number; ui_prefs: Record<string, unknown> }> {
    const rows = await this.db.tx.$queryRaw<{ version: number; ui_prefs: Record<string, unknown> }[]>(
=======
  constructor(private readonly db: DbCallService) {}

  private async current(auth: AuthContext): Promise<{ version: number; ui_prefs: Record<string, unknown> }> {
    const rows = await this.db.rows<{ version: number; ui_prefs: Record<string, unknown> }>(
>>>>>>> main
      Prisma.sql`SELECT version, ui_prefs FROM users WHERE id = ${auth.user.id}::uuid`,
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
<<<<<<< branch
    await this.db.tx.$queryRaw`SELECT idm_update_own_profile(${JSON.stringify({ ui_prefs: merged })}::jsonb) AS n`;
=======
    await this.db.rows(Prisma.sql`SELECT idm_update_own_profile(${JSON.stringify({ ui_prefs: merged })}::jsonb) AS n`);
>>>>>>> main
    return this.get(auth);
  }
}
