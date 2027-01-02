import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const base = { target: z.enum(['site', 'task', 'record']), register_key: z.string().regex(/^[a-z][a-z_]{1,30}$/).optional() };
const labelQuery = z.object({ ...base, id: z.string().uuid() }).strict();
const findQuery = z.object({ ...base, number_field: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/).optional(), text: z.string().trim().min(1).max(200) }).strict();

/** LNK-20 (contract 0.15.4580): the label of a link value and the lookup of a target by what a person types. Both run with the caller's row security. */
@Injectable()
export class CustomLinksService {
  constructor(private readonly db: DbService) {}

  async label(query: unknown): Promise<{ label: string; href: string } | null> {
    const q = parse(labelQuery, query);
    const rows = await this.db.tx.$queryRaw<{ j: { label: string; href: string } | null }[]>(Prisma.sql`SELECT custom_link_json(${q.target}::text, ${q.register_key ?? null}::text, ${q.id}::uuid) AS j`);
    return rows[0]?.j ?? null;
  }

  async find(query: unknown): Promise<{ id: string; label: string; href: string } | null> {
    const q = parse(findQuery, query);
    const rows = await this.db.tx.$queryRaw<{ id: string | null; j: { label: string; href: string } | null }[]>(Prisma.sql`
      SELECT r AS id, custom_link_json(${q.target}::text, ${q.register_key ?? null}::text, r) AS j FROM (SELECT custom_link_resolve(${q.target}::text, ${q.register_key ?? null}::text, ${q.number_field ?? null}::text, ${q.text}::text) AS r) x`);
    const r = rows[0];
    return r?.id && r.j ? { id: r.id, ...r.j } : null;
  }
}
