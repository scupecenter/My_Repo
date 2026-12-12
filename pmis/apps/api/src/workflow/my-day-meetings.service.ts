import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { DbService } from '../db/db.service';

export interface MyDayMeetingDto {
  id: string;
  title: string;
  /** The start time when the meeting carries one; null for a date-only meeting. */
  start_at: string | null;
  site_code: string;
  /** The register record page of the meeting. */
  link: string;
  /** True while the meeting is happening (start .. start + 1 hour). */
  now: boolean;
}

export interface MyDayMeetingsDto {
  /** False when the meetings register is not defined; the box is then hidden, never an error. */
  available: boolean;
  source: string | null;
  timezone: string;
  today: string;
  items: MyDayMeetingDto[];
  total: number;
  /** Meetings today beyond the shown limit. */
  more: number;
}

/**
 * C5-13 (migration 10560, contract 0.15.10560): GET /me/day/meetings — the seventh My Day box.
 * The meetings come from the meetings register (the same source and the same organiser/attendee rule the
 * calendar feed uses, migration 1444); the day window is the caller's timezone. Read-only, own rows only.
 */
@Injectable()
export class MyDayMeetingsService {
  constructor(private readonly db: DbService) {}

  async meetings(auth: AuthContext): Promise<MyDayMeetingsDto> {
    const rows = await this.db.tx.$queryRaw<{ j: MyDayMeetingsDto }[]>(Prisma.sql`SELECT my_day_meetings_json(${auth.user.id}::uuid) AS j`);
    return rows[0]?.j ?? { available: false, source: null, timezone: 'Africa/Tripoli', today: '', items: [], total: 0, more: 0 };
  }
}
