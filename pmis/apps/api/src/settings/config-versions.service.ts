import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

type Json = Record<string, unknown>;
const kindSchema = z.string().regex(/^[a-z][a-z0-9_.]{1,60}$/);
const keySchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/);
const versionSchema = z.coerce.number().int().min(1).max(2147483647);
const catalogueQuery = z.object({ kind: kindSchema.optional() }).strict();
const diffQuery = z.object({ from: versionSchema, to: versionSchema }).strict();
const reasonBody = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const draftBody = z.object({ payload: z.record(z.string(), z.unknown()), reason: z.string().trim().min(3).max(1000) }).strict();
const restoreBody = z.object({ version: versionSchema, reason: z.string().trim().min(3).max(1000) }).strict();

export interface DiffEntry { path: string; change: 'added' | 'removed' | 'changed'; before?: unknown; after?: unknown }

/** A path-level diff of two JSON values (objects by key, arrays by index); a changed leaf lists before and after. Paths use `/` and the key, like JSON Pointer. */
export function jsonDiff(a: unknown, b: unknown, path = ''): DiffEntry[] {
  const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (isObj(a) && isObj(b)) {
    const out: DiffEntry[] = [];
    for (const k of Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).sort()) {
      const p = `${path}/${k.replace(/~/g, '~0').replace(/\//g, '~1')}`;
      if (!(k in a)) out.push({ path: p, change: 'added', after: b[k] });
      else if (!(k in b)) out.push({ path: p, change: 'removed', before: a[k] });
      else out.push(...jsonDiff(a[k], b[k], p));
    }
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const out: DiffEntry[] = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const p = `${path}/${i}`;
      if (i >= a.length) out.push({ path: p, change: 'added', after: b[i] });
      else if (i >= b.length) out.push({ path: p, change: 'removed', before: a[i] });
      else out.push(...jsonDiff(a[i], b[i], p));
    }
    return out;
  }
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [{ path: path || '/', change: 'changed', before: a, after: b }];
}

interface CatRow { kind: string; key: string; head_version: number; published_version: number | null; draft_version: number | null; changed_at: Date | null }

/** U-11 (migration 3952). The doors own validation, the lock per (kind, key), the If-Match check on the head version and the audit. */
@Injectable()
export class ConfigVersionsService {
  constructor(private readonly db: DbService) {}

  private async guard<T>(run: () => Promise<T>): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT cfgver_door`;
    try {
      const r = await run();
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT cfgver_door`;
      return r;
    } catch (e) {
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT cfgver_door`;
      throw p;
    }
  }

  private async one(sql: () => Promise<{ r: Json }[]>): Promise<Json> {
    const rows = await this.guard(sql);
    return rows[0]?.r ?? {};
  }

  async catalogue(raw: unknown) {
    const q = parse(catalogueQuery, raw);
    const rows = await this.guard(() => this.db.tx.$queryRaw<CatRow[]>`SELECT * FROM config_version_catalogue(${q.kind ?? null}::text)`);
    return { items: rows.map((r) => ({ kind: r.kind, key: r.key, head_version: r.head_version, published_version: r.published_version, draft_version: r.draft_version, changed_at: r.changed_at ? r.changed_at.toISOString() : null })) };
  }

  list(kind: string, key: string) {
    const k = parse(kindSchema, kind); const n = parse(keySchema, key);
    return this.one(() => this.db.tx.$queryRaw<{ r: Json }[]>`SELECT config_version_list(${k}::text, ${n}::text) AS r`);
  }

  get(kind: string, key: string, version: string) {
    const k = parse(kindSchema, kind); const n = parse(keySchema, key); const v = parse(versionSchema, version);
    return this.one(() => this.db.tx.$queryRaw<{ r: Json }[]>`SELECT config_version_get(${k}::text, ${n}::text, ${v}::int) AS r`);
  }

  async diff(kind: string, key: string, raw: unknown) {
    const q = parse(diffQuery, raw);
    const a = await this.get(kind, key, String(q.from));
    const b = await this.get(kind, key, String(q.to));
    return { kind, key, from: q.from, to: q.to, changes: jsonDiff(a.payload, b.payload) };
  }

  draft(kind: string, key: string, raw: unknown, ifMatch: string | undefined) {
    const k = parse(kindSchema, kind); const n = parse(keySchema, key); const b = parse(draftBody, raw); const m = parseIfMatch(ifMatch);
    return this.one(() => this.db.tx.$queryRaw<{ r: Json }[]>`SELECT admin_config_version_draft(${k}::text, ${n}::text, ${JSON.stringify(b.payload)}::jsonb, ${b.reason}::text, ${m}::int) AS r`);
  }

  publish(kind: string, key: string, raw: unknown, ifMatch: string | undefined) {
    const k = parse(kindSchema, kind); const n = parse(keySchema, key); const b = parse(reasonBody, raw); const m = parseIfMatch(ifMatch);
    return this.one(() => this.db.tx.$queryRaw<{ r: Json }[]>`SELECT admin_config_version_publish(${k}::text, ${n}::text, ${b.reason}::text, ${m}::int) AS r`);
  }

  discard(kind: string, key: string, raw: unknown, ifMatch: string | undefined) {
    const k = parse(kindSchema, kind); const n = parse(keySchema, key); const b = parse(reasonBody, raw); const m = parseIfMatch(ifMatch);
    return this.one(() => this.db.tx.$queryRaw<{ r: Json }[]>`SELECT admin_config_version_discard(${k}::text, ${n}::text, ${b.reason}::text, ${m}::int) AS r`);
  }

  restore(kind: string, key: string, raw: unknown, ifMatch: string | undefined) {
    const k = parse(kindSchema, kind); const n = parse(keySchema, key); const b = parse(restoreBody, raw); const m = parseIfMatch(ifMatch);
    return this.one(() => this.db.tx.$queryRaw<{ r: Json }[]>`SELECT admin_config_version_restore(${k}::text, ${n}::text, ${b.version}::int, ${b.reason}::text, ${m}::int) AS r`);
  }
}
