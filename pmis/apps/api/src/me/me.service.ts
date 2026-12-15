import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { buildFeedIcs, type FeedEvent } from '../workflow/ics';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import { AssignmentDto, GroupRef, UserDto, UsersRepo } from '../users/users.repo';
import { EffectiveAccessService, type EffectiveDto } from '../users/effective-access.service';
export interface MeDto {
  user: UserDto;
  assignments: AssignmentDto[];
  groups: GroupRef[];
  is_system_admin: boolean;
  effective: EffectiveDto;
}

@Injectable()
export class MeService {
  constructor(
    private readonly db: DbService,
    private readonly repo: UsersRepo,
    private readonly access: AccessService,
    private readonly effectiveAccess: EffectiveAccessService,
  ) {}

  async me(auth: AuthContext): Promise<MeDto> {
    const user = await this.repo.find(auth.user.id);
    if (!user) throw new ProblemException(401, 'unauthenticated', {});
    const [assignments, groups] = await Promise.all([this.repo.assignmentsOf(auth.user.id), this.repo.groupsOf(auth.user.id)]);
    return {
      user,
      assignments,
      groups,
      is_system_admin: auth.state.isAdmin,
      effective: await this.effectiveAccess.effective(auth, assignments),
    };
  }

  /** D4 (0.15.460, migration 0600): the caller's own calendar feed. The secret is shown once, when it is made; only its SHA-256 hash is stored. */
  async feedStatus(auth: AuthContext): Promise<Record<string, unknown>> {
    void auth;
    const r = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(Prisma.sql`SELECT calendar_feed_status() AS r`);
    return r[0]?.r ?? { enabled: false };
  }

  async feedSet(auth: AuthContext): Promise<Record<string, unknown>> {
    void auth;
    const token = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(token).digest('hex');
    const r = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(Prisma.sql`SELECT calendar_feed_set(${hash}::text) AS r`);
    return { ...(r[0]?.r ?? {}), path: `/me/calendar-feed/${token}.ics` };
  }

  async feedRevoke(auth: AuthContext): Promise<Record<string, unknown>> {
    void auth;
    const r = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(Prisma.sql`SELECT calendar_feed_revoke() AS r`);
    return r[0]?.r ?? { enabled: false };
  }

  /** The public read of a feed link (no session): the body, or null when the link is wrong, turned off or rotated. */
  async feedIcs(token: string): Promise<string | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const hash = createHash('sha256').update(token).digest('hex');
    const r = await this.db.tx.$queryRaw<{ r: FeedEvent[] | null }[]>(Prisma.sql`SELECT calendar_feed_events(${hash}::text) AS r`);
    const events = r[0]?.r;
    return events ? buildFeedIcs(events, new Date()) : null;
  }
}
