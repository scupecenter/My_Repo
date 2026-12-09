import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const reason = z.string().trim().min(3).max(900);
const putBody = z.object({ enabled: z.boolean(), visible_to_roles: z.array(z.string().trim().min(1).max(100)).max(200), reason }).strict();
const shareBody = z.object({ share: z.boolean() }).strict();

export interface PresenceSettingsDto {
  enabled: boolean; visible_to_roles: string[]; known_roles: { code: string; name_en: string; name_ar: string }[];
  updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

/**
 * Shared online presence (migration 0903, N-103): a person opts in (users.presence_share, their own choice, audited) to show
 * their online/idle status — nothing else, no location, no IP, no screen — to colleagues whose role a System Admin listed in
 * the guarded setting security.presence (off by default). The list reads live sessions only (the 5-minute activity threshold
 * of Online now); it changes no permission and reveals nothing about anyone who did not opt in.
 */
@Injectable()
export class PresenceSharingService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  /** GET /me/presence-share: the person's own opt-in (and whether the door is on at all). */
  async me() {
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT me_presence() AS r`);
    return rows[0]!.r;
  }

  /** PUT /me/presence-share: the person opts in or out (audited presence_share_update; only the person, never an admin). */
  async setMe(raw: unknown) {
    const b = parse(shareBody, raw);
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT me_set_presence(${b.share}::boolean) AS r`);
    return rows[0]!.r;
  }

  async getSettings(): Promise<PresenceSettingsDto> {
    const rows = await this.db.tx.$queryRaw<{ r: PresenceSettingsDto }[]>(Prisma.sql`SELECT presence_settings_state() AS r`);
    return rows[0]!.r;
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<PresenceSettingsDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: PresenceSettingsDto }[]>(
      Prisma.sql`SELECT admin_set_presence(${b.enabled}::boolean, ${b.visible_to_roles}::text[], ${b.reason}::text, ${etag}::int) AS r`,
    );
    return rows[0]!.r;
  }

  /** GET /presence/online: the opted-in users with a live session, for a listed role or a System Admin (the database checks). */
  async online() {
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT presence_online() AS r`);
    return rows[0]!.r;
  }
}
