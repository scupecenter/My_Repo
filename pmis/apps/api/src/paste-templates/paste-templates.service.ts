import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { RegistersService } from '../registers/registers.service';

const saveSchema = z
  .object({
    kind: z.enum(['site', 'contractor', 'user', 'stakeholder', 'risk']),
    name: z.string().trim().min(1).max(100),
    names: z.array(z.string().trim().min(1).max(200)).min(1).max(500),
  })
  .strict();

const idSchema = z.string().uuid();

export interface PasteTemplate {
  id: string;
  kind: 'site' | 'contractor' | 'user' | 'stakeholder' | 'risk';
  name: string;
  names: string[];
  version: number;
  updated_at: string | null;
}

/**
 * C5-16 (migration 10563, contract 0.15.10563): save pasted name lists as templates, per person.
 * The store is independent of the record templates (#3201/M5-3): a paste list is names, not field
 * values. At most 20 templates per person, at most 500 names per template.
 */
@Injectable()
export class PasteTemplatesService {
  constructor(private readonly registers: RegistersService) {}

  /** GET /paste-templates */
  async list(auth: AuthContext): Promise<PasteTemplate[]> {
    return this.registers.call<PasteTemplate[]>(auth, Prisma.sql`SELECT paste_templates_list() AS r`);
  }

  /** POST /paste-templates */
  async save(auth: AuthContext, raw: unknown): Promise<PasteTemplate> {
    const b = parse(saveSchema, raw);
    try {
      return await this.registers.call<PasteTemplate>(auth, Prisma.sql`SELECT paste_template_save(${b.kind}::text, ${b.name}::text, ${JSON.stringify(b.names)}::jsonb) AS r`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (/paste_template_limit/.test(msg)) throw new ProblemException(422, 'validation', { detail: 'At most 20 paste templates per person.' });
      const p = e instanceof ProblemException ? e : mapDbError(e);
      if (!p) throw e;
      throw p;
    }
  }

  /** DELETE /paste-templates/{id} */
  async remove(auth: AuthContext, rawId: unknown): Promise<{ removed: number }> {
    const id = parse(idSchema, rawId);
    const n = await this.registers.call<number>(auth, Prisma.sql`SELECT paste_template_delete(${id}::uuid) AS r`);
    if (n === 0) throw new ProblemException(404, 'not_found', { detail: 'No such paste template.' });
    return { removed: n };
  }
}
