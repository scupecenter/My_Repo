import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { DbCallService } from '../db/db-call.service';

/** A body of a settings save: an object; the reason is sent to the database apart from the closed rest. One owner for every settings save door. */
export function splitSettingsBody(raw: unknown): { reason: string | null; rest: Record<string, unknown> } {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw problems.validation([{ path: '/', code: 'invalid', message: 'The body is a JSON object.' }]);
  }
  const { reason, ...rest } = raw as Record<string, unknown>;
  if (reason !== undefined && typeof reason !== 'string') {
    throw problems.validation([{ path: '/reason', code: 'invalid', message: 'The reason is text.' }]);
  }
  return { reason: typeof reason === 'string' ? reason : null, rest };
}

/** The sensitive-change notification setting (migration 10182, contract 0.15.10182). */
type SettingsSystemChannel = 'in_app' | 'email';
type SettingsSystemSensitive = 'security' | 'identity' | 'mail-policy' | 'retention' | 'pmo';

interface SettingsSystemNotify {
  enabled: boolean;
  channel: SettingsSystemChannel;
  sensitive: SettingsSystemSensitive[];
}

export interface SettingsSystem {
  notify: SettingsSystemNotify;
  version: number;
  updated_at?: string;
  updated_by?: { id: string; display_name: string | null } | null;
}

/**
 * Migration 10182 (contract 0.15.10182): the settings-of-settings system setting. The database owns the rule
 * (who may read or write: admin.settings; the closed schema with field errors; the version; the audit row); the
 * service only shapes the call. The notification itself is a database trigger on audit_log, so every writer of a
 * sensitive setting notifies — not only this endpoint.
 */
@Injectable()
export class SettingsSystemService {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
  ) {}

  /** GET /settings/system (view on admin.settings) */
  async system(): Promise<SettingsSystem> {
    await this.access.requireAdmin('admin.settings', 'view');
    return this.db.doorJson<SettingsSystem>(Prisma.sql`SELECT settings_system_json() AS j`);
  }

  /** PUT /settings/system (edit on admin.settings, reason, If-Match) */
  async setSystem(ifMatch: string | undefined, raw: unknown): Promise<SettingsSystem> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, rest } = splitSettingsBody(raw);
return this.db.doorJson<SettingsSystem>(Prisma.sql`SELECT admin_set_settings_system(${JSON.stringify(rest)}::jsonb, ${reason}::text, ${version}::int) AS j`);
  }
}
