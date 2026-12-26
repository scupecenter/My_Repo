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
  external_guest: boolean;
  external: { kind: string; role_code: string; status: string; party_id: string; enabled: boolean } | null;
  portal_member: boolean;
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
               auth_user_has_assignment(${userId}::uuid) AS has_assignment,
               (SELECT l.must_change FROM auth_local_lookup(${email}) l) AS must_change,
               guest_session_state(${userId}::uuid) AS guest,
               msg_external_guest_active(${userId}::uuid) AS external_guest,
               external_session_state(${userId}::uuid) AS external,
               portal_member_of(${userId}::uuid) AS portal_member`);
      const r = rows[0];
      base = { isAdmin: r?.is_admin ?? false, hasAssignment: r?.has_assignment ?? false, mustChange: r?.must_change ?? false,
        guest: r?.guest ? { expiresAt: new Date(r.guest.expires_at), ended: r.guest.ended } : null,
        externalGuest: r?.external_guest ?? false,
        external: r?.external ? { kind: r.external.kind, roleCode: r.external.role_code, status: r.external.status,
          partyId: r.external.party_id, enabled: r.external.enabled } : null,
        portalMember: r?.portal_member ?? false };
      this.cache.set(userId, { at: Date.now(), state: base });
    }
    // 8078: an external guest holds no assignment by design; their live guest participant row is the pass instead
    // (it ends when they leave, are removed or the guest_session_days sweep parts them - the account locks again).
    const pending = status === 'pending_assignment' || (status === 'active' && !base.hasAssignment && !base.isAdmin && !base.externalGuest && !base.portalMember);
    return { ...base, pending };
  }

  invalidate(...userIds: string[]): void {
    for (const id of userIds) this.cache.delete(id);
  }

  invalidateAll(): void {
    this.cache.clear();
  }
}
