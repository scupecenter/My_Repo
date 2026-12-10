import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';

type Query = Record<string, unknown>;
type J = Record<string, unknown>;

/**
 * M6 (migration 2210): the VoIP section. Every row operation goes through the database doors of 2210 (the doors own
 * the module switch, the owner checks and the audit); this service adds what the database must never see: the CDR
 * webhook token (generated here, stored as a SHA-256 hex; the plaintext is returned once and never stored).
 */
@Injectable()
export class VoipService {
  constructor(private readonly db: DbService) {}

  private async call<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const r = await this.db.tx.$queryRaw<{ j: T }[]>(sql);
      return r[0]?.j as T;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  module() {
    return this.call<J>(Prisma.sql`SELECT public.voip_module_json() AS j`);
  }

  setModule(ifMatch: string | undefined, raw: unknown) {
    const b = body(raw);
    if (typeof b.enabled !== 'boolean') throw problems.validation([{ path: '/enabled', code: 'invalid', message: 'true or false.' }]);
    const reason = str(b.reason, '/reason', true);
    return this.call<J>(
      Prisma.sql`SELECT public.admin_set_voip_module(${b.enabled}::boolean, ${reason}::text, ${parseIfMatch(ifMatch)}::integer) AS j`,
    );
  }

  cdr() {
    return this.call<J>(Prisma.sql`SELECT public.voip_cdr_json() AS j`);
  }

  setCdr(ifMatch: string | undefined, raw: unknown) {
    const b = body(raw);
    if (typeof b.enabled !== 'boolean') throw problems.validation([{ path: '/enabled', code: 'invalid', message: 'true or false.' }]);
    const reason = str(b.reason, '/reason', true);
    return this.call<J>(
      Prisma.sql`SELECT public.admin_set_cdr(${b.enabled}::boolean, ${reason}::text, ${parseIfMatch(ifMatch)}::integer) AS j`,
    );
  }

  /** New webhook token: the plaintext is returned once; the database keeps only the SHA-256 hex. */
  async regenToken(raw: unknown) {
    const b = body(raw);
    const reason = str(b.reason, '/reason', true);
    const token = `cdr_${randomBytes(24).toString('base64url')}`;
    const hash = createHash('sha256').update(token, 'utf8').digest('hex');
    const state = await this.call<J>(Prisma.sql`SELECT public.admin_regen_cdr_token(${hash}::text, ${reason}::text) AS j`);
    return { ...state, token };
  }

  calls(q: Query) {
    const register = qStr(q, 'register_key');
    const record = qStr(q, 'record_id');
    const limit = qInt(q, 'limit');
    const site = qUuid(q, 'site_id');
    return this.call<J[]>(
      Prisma.sql`SELECT public.call_logs_json(${site}::uuid, ${register ?? null}::text, ${record ?? null}::text, ${limit}::integer) AS j`,
    );
  }

  addCall(raw: unknown) {
    const b = body(raw);
    const direction = str(b.direction, '/direction', true);
    const number = str(b.number, '/number', true);
    const at = str(b.at, '/at', false);
    if (at !== null && Number.isNaN(Date.parse(at))) throw problems.validation([{ path: '/at', code: 'invalid', message: 'A date-time.' }]);
    const outcome = str(b.outcome, '/outcome', false);
    const note = str(b.note, '/note', false) ?? '';
    const siteId = uuidOrNull(b.site_id, '/site_id');
    const duration = num(b.duration_sec, '/duration_sec', false);
    const registerKey = str(b.register_key, '/register_key', false);
    const recordId = str(b.record_id, '/record_id', false);
    return this.call<J>(
      Prisma.sql`SELECT public.call_log_save(${direction}::text, ${number}::text, ${at}::timestamptz, ${duration}::integer, ${outcome}::text,
        ${siteId}::uuid, ${registerKey}::text, ${recordId}::text, ${note}::text) AS j`,
    );
  }

  /** The PBX webhook: the bearer token is hashed here; the door compares the hash and stays inert while off. */
  cdrImport(raw: unknown) {
    const b = body(raw);
    const token = str(b.token, '/token', true);
    if (!Array.isArray(b.rows)) throw problems.validation([{ path: '/rows', code: 'invalid', message: 'A JSON array of rows.' }]);
    const hash = createHash('sha256').update(token, 'utf8').digest('hex');
    return this.call<J>(Prisma.sql`SELECT public.cdr_import(${hash}::text, ${JSON.stringify(b.rows)}::jsonb) AS j`);
  }
}

function body(raw: unknown): J {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw problems.validation([{ path: '/', code: 'invalid', message: 'The body is a JSON object.' }]);
  return raw as J;
}
function str(v: unknown, path: string, required: true): string;
function str(v: unknown, path: string, required: false): string | null;
function str(v: unknown, path: string, required: boolean): string | null {
  if (v === undefined || v === null) {
    if (required) throw problems.validation([{ path, code: 'required', message: 'Required.' }]);
    return null;
  }
  if (typeof v !== 'string') throw problems.validation([{ path, code: 'invalid', message: 'Text.' }]);
  if (required && v.trim() === '') throw problems.validation([{ path, code: 'required', message: 'Required.' }]);
  return v;
}
function num(v: unknown, path: string, required: boolean): number | null {
  if (v === undefined || v === null) {
    if (required) throw problems.validation([{ path, code: 'required', message: 'Required.' }]);
    return null;
  }
  if (typeof v !== 'number' || !Number.isInteger(v)) throw problems.validation([{ path, code: 'invalid', message: 'A whole number.' }]);
  return v;
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function uuidOrNull(v: unknown, path: string): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw problems.validation([{ path, code: 'invalid', message: 'An id.' }]);
  return v;
}
function qUuid(q: Query, key: string): string | null {
  const v = q[key];
  if (v === undefined) return null;
  return uuidOrNull(v, `/${key}`);
}
function qStr(q: Query, key: string): string | undefined {
  const v = q[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.length > 200) throw problems.validation([{ path: `/${key}`, code: 'invalid', message: `${key} is text.` }]);
  return v;
}
function qInt(q: Query, key: string): number | null {
  const v = q[key];
  if (v === undefined) return null;
  const n = Number(v);
  if (typeof v !== 'string' || !/^[0-9]{1,6}$/.test(v) || !Number.isInteger(n)) throw problems.validation([{ path: `/${key}`, code: 'invalid', message: `${key} is a whole number.` }]);
  return n;
}
