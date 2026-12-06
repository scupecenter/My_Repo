import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { likePattern } from '../common/cursor';
import { problems } from '../common/problem';
import { oneParam, type Query } from '../common/query';
import { DbService } from '../db/db.service';
import { UsersRepo } from '../users/users.repo';

export type PartyKind = 'person' | 'company';
export interface PartyPickerItem {
  party_kind: PartyKind;
  id: string;
  display_name: string;
  /** The employee ID of a person, the company type of a company. */
  code: string | null;
}
const KINDS: readonly PartyKind[] = ['person', 'company'];
const PER_KIND = 20;

/**
 * U-21 step 1: one picker for "a person or a company". A read model over what exists, nothing stored and no right changed:
 * people come from the same reader as GET /users/picker (any signed-in user; name and employee ID only, never email), companies from
 * external_parties for a caller who holds `contractors` view (the same check the global search makes). A kind the caller may not read is
 * left out of the answer, not refused, so one control can ask for both.
 */
@Injectable()
export class PartiesService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly users: UsersRepo) {}

  async picker(auth: AuthContext, q: Query): Promise<{ items: PartyPickerItem[]; kinds: PartyKind[] }> {
    const text = oneParam(q, 'q')?.trim() ?? '';
    if (text.length < 2 || text.length > 100) throw problems.validation([{ path: '/q', code: 'invalid', message: 'Type 2 to 100 characters.' }]);
    const raw = oneParam(q, 'kinds');
    const asked = raw === undefined || raw === '' ? [...KINDS] : raw.split(',').map((k) => k.trim());
    const bad = asked.find((k) => !KINDS.includes(k as PartyKind));
    if (bad !== undefined) throw problems.validation([{ path: '/kinds', code: 'invalid', message: 'kinds is person, company or both separated by a comma.' }]);
    const like = likePattern(text);
    const items: PartyPickerItem[] = [];
    const answered: PartyKind[] = [];
    if (asked.includes('person')) {
      answered.push('person');
      const rows = await this.users.picker(like, undefined, null);
      for (const r of rows.slice(0, PER_KIND)) items.push({ party_kind: 'person', id: r.id, display_name: r.display_name, code: r.employee_id });
    }
    if (asked.includes('company') && (await this.access.hasGrant(auth, 'contractors', 'view'))) {
      answered.push('company');
      const rows = await this.db.tx.$queryRaw<{ id: string; name: string; type: string | null }[]>(Prisma.sql`
        SELECT e.id::text AS id, e.name AS name, e.type::text AS type FROM external_parties e
        WHERE e.is_active AND e.name ILIKE ${like} ORDER BY e.name, e.id::text LIMIT ${PER_KIND}`);
      for (const r of rows) items.push({ party_kind: 'company', id: r.id, display_name: r.name, code: r.type });
    }
    return { items, kinds: answered };
  }
}
