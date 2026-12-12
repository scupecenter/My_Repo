import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { DbService } from '../db/db.service';
import type { UserState } from './auth.types';

const TTL_MS = 60_000;

interface StateRow {
  is_admin: boolean;
  has_assignment: boolean;
  must_change: boolean | null;
  guest: { expires_at: string; ended: boolean } | null;
}

/**
 * Admin membership, assignment presence and the must-change flag, re-read at most every 60 seconds (ADR 0002 section 5).
 * Anything that changes them through this API drops the entry at once.
 */
@Injectable()
export class UserStateService {
  private readonly cache = new Map<string, { at: number; state: Omit<UserState, 'pending'> }>();

  constructor(private readonly db: DbService) {}

  async get(userId: string, email: string, status: string): Promise<UserState> {
    const hit = this.cache.get(userId);
    let base = hit && Date.now() - hit.at < TTL_MS ? hit.state : undefined;
    if (!base) {
      const rows = await this.db.client.$queryRaw<StateRow[]>(Prisma.sql`
        SELECT app_user_is_system_admin(${userId}::uuid) AS is_admin,
               EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.user_id = ${userId}::uuid AND a.valid_from <= now()
                       AND (a.valid_to IS NULL OR a.valid_to > now())) AS has_assignment,
               -- 9638: an expired password (expiry_days of the password policy, counted from the day it was set) is a must-change too.
               ((SELECT l.must_change FROM auth_local_lookup(${email}) l) OR (SELECT (password_expiry_status(${userId}::uuid) ->> 'expired')::boolean)) AS must_change,
               guest_session_state(${userId}::uuid) AS guest`);
      const r = rows[0];
      base = { isAdmin: r?.is_admin ?? false, hasAssignment: r?.has_assignment ?? false, mustChange: r?.must_change ?? false,
        guest: r?.guest ? { expiresAt: new Date(r.guest.expires_at), ended: r.guest.ended } : null };
      this.cache.set(userId, { at: Date.now(), state: base });
    }
    const pending = status === 'pending_assignment' || (status === 'active' && !base.hasAssignment && !base.isAdmin);
    return { ...base, pending };
  }

  invalidate(...userIds: string[]): void {
    for (const id of userIds) this.cache.delete(id);
  }

  invalidateAll(): void {
    this.cache.clear();
  }
}
