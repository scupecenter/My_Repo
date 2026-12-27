import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { StepUpService } from '../auth/step-up.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { problems } from '../common/problem';
import { DbCallService } from '../db/db-call.service';

const settingsValueSchema = z.object({
  enabled: z.boolean().optional(),
  default_for_new_threads: z.boolean().optional(),
  allow_plain_threads: z.boolean().optional(),
  scope_direct: z.boolean().optional(),
  scope_channels: z.boolean().optional(),
  recovery_policy: z.enum(['required', 'optional', 'off']).optional(),
}).strict();
const settingsPutSchema = z.object({ reason: z.string().trim().min(3).max(1000), value: settingsValueSchema }).strict();

/**
 * Activation gate: end-to-end encryption may be switched on only while a key
 * recovery policy is in force. With recovery off, a lost device makes every
 * encrypted thread permanently unreadable, so enabling in that state is
 * refused until the admin chooses required or optional recovery.
 */
export function e2eActivationError(
  value: { enabled?: boolean; recovery_policy?: string },
  current: { recovery_policy?: string } | null,
): string | null {
  if (value.enabled !== true) return null;
  const recovery = value.recovery_policy ?? current?.recovery_policy ?? 'optional';
  return recovery === 'off'
    ? 'Choose a key recovery policy (required or optional) before enabling end-to-end encryption; with recovery off a lost device makes encrypted threads unreadable.'
    : null;
}

export interface E2eSettingsState {
  enabled: boolean;
  default_for_new_threads: boolean;
  allow_plain_threads: boolean;
  scope_direct: boolean;
  scope_channels: boolean;
  recovery_policy: 'required' | 'optional' | 'off';
  version: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  can_edit: boolean;
}

/** The connect.features.e2e guarded setting door (migration 9631), owned by settings like every settings controller. */
@Injectable()
export class E2eSettingsService {
  constructor(private readonly db: DbCallService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  /** GET /settings/connect-e2e. Any signed-in user may read the state; only the write is admin-gated. */
  async settingsGet(_auth: AuthContext): Promise<E2eSettingsState> {
    void _auth;
    const r = await this.db.rows<{ j: E2eSettingsState }>(Prisma.sql`SELECT e2e_settings_state() AS j`);
    return r[0]!.j;
  }

  /** PUT /settings/connect-e2e */
  async settingsPut(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<E2eSettingsState> {
    await this.access.requireAdmin('admin.settings', 'edit');
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(settingsPutSchema, raw);
    if (b.value.enabled === true && b.value.recovery_policy === undefined) {
      const cur = await this.settingsGet(auth);
      const gate = e2eActivationError(b.value, cur);
      if (gate) throw problems.validation([{ path: '/value/recovery_policy', code: 'invalid', message: gate }]);
    } else {
      const gate = e2eActivationError(b.value, null);
      if (gate) throw problems.validation([{ path: '/value/recovery_policy', code: 'invalid', message: gate }]);
    }
    const r = await this.db.rows<{ j: E2eSettingsState }>(Prisma.sql`
      SELECT admin_set_e2e_settings(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }
}
