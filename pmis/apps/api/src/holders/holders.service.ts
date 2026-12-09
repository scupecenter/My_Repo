import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';

const KINDS = ['task', 'register_record', 'daily_plan'] as const;
const uuid = z.string().uuid();

export type Holder = {
  kind: string; ref: string; holder_id: string | null; holder_name: string | null; state: 'claimed' | 'eligible' | 'open';
  available: boolean; why: 'absent' | 'inactive' | null; cover_id: string | null; cover_name: string | null; cover_why: 'delegate' | null;
};

/** U-20 (migration 4386): one answer to "who holds it now, and who acts for them", read through holder_of(). The caller's region rules are applied inside the function. */
@Injectable()
export class HoldersService {
  constructor(private readonly db: DbService) {}

  async one(kind: string, ref: string): Promise<Holder> {
    if (!(KINDS as readonly string[]).includes(kind) || !uuid.safeParse(ref).success) throw problems.notFound('There is no such thing to hold.');
    const rows = await this.db.tx.$queryRaw<Holder[]>(Prisma.sql`SELECT * FROM holder_of(${kind}::text, ${ref}::uuid)`);
    if (!rows[0]) throw problems.notFound('There is no such thing to hold, or it is not visible to you.');
    return rows[0];
  }
}
