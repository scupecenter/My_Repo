import { expect } from 'vitest';
import { parseContextKey, setContextKey } from '../src/common/session-context';

/**
 * Fakes for service-level unit tests: the database doors are replaced by a
 * recording fake that answers by SQL text, so a service's transport logic
 * (admin gates, zod at the edge, door choice, parameter shaping, result
 * mapping) runs for real with no database and no network. The signed job
 * context still runs: txid_current()/app_begin() are answered here and the
 * context key is a fixed test key (DbService re-sets it from config in the
 * suites that build the app).
 */

export interface SqlCall {
  text: string;
  values: unknown[];
}

export type SqlHandler = (call: SqlCall) => unknown;

export const UNIT_UUID = '11111111-1111-4111-8111-111111111111';
export const UNIT_UUID2 = '22222222-2222-4222-8222-222222222222';
export const UNIT_ENC_KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';
export const UNIT_CONTEXT_KEY = 'aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899';

export function sqlCallOf(args: unknown[]): SqlCall {
  const [first, ...rest] = args;
  if (Array.isArray(first)) return flattenSql(first as string[], rest);
  if (first && typeof first === 'object') {
    const sql = first as { strings?: string[]; values?: unknown[]; text?: string };
    if (Array.isArray(sql.strings)) return flattenSql(sql.strings, sql.values ?? []);
    if (typeof sql.text === 'string') return { text: sql.text, values: sql.values ?? [] };
  }
  return { text: String(first ?? ''), values: rest };
}

/** Prisma.sql inlines a nested Sql (Prisma.raw) into the statement text; mirror that. */
function flattenSql(strings: string[], values: unknown[]): SqlCall {
  let text = '';
  const flat: unknown[] = [];
  strings.forEach((part, i) => {
    text += part;
    if (i >= values.length) return;
    const v = values[i] as { strings?: string[]; values?: unknown[] } | null;
    if (v && typeof v === 'object' && Array.isArray(v.strings)) {
      const inner = flattenSql(v.strings, v.values ?? []);
      text += inner.text;
      flat.push(...inner.values);
    } else {
      text += '?';
      flat.push(values[i]);
    }
  });
  return { text, values: flat };
}

export class FakeDb {
  readonly calls: SqlCall[] = [];
  readonly tx: {
    $queryRaw: (...args: unknown[]) => Promise<unknown>;
    $executeRaw: (...args: unknown[]) => Promise<number>;
  };
  readonly client: { $transaction: <T>(fn: (tx: unknown) => Promise<T>) => Promise<T> };

  constructor(private readonly handler?: SqlHandler) {
    this.tx = {
      $queryRaw: async (...args: unknown[]) => this.run(args),
      $executeRaw: async (...args: unknown[]) => {
        this.run(args);
        return 1;
      },
    };
    this.client = { $transaction: async (fn) => fn(this.tx) };
  }

  private run(args: unknown[]): unknown {
    const call = sqlCallOf(args);
    this.calls.push(call);
    if (call.text.includes('txid_current')) return [{ txid: '42' }];
    if (call.text.includes('app_begin')) return [{ ctx: { user_id: null, admin: false, regions: '' } }];
    if (this.handler) return this.handler(call);
    return [{ j: { ok: true }, r: { ok: true } }];
  }

  /** Every door/function name the service called, in order (context calls excluded). */
  doorNames(): string[] {
    return this.calls
      .filter((c) => !c.text.includes('txid_current') && !c.text.includes('app_begin'))
      .map((c) => /([a-z_][a-z0-9_]*)\s*\(/.exec(c.text)?.[1] ?? c.text.trim().slice(0, 40));
  }

  callsTo(name: string): SqlCall[] {
    return this.calls.filter((c) => c.text.includes(name));
  }
}

/** DbDoorService-shaped fake over a FakeDb. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function fakeDoor(db: FakeDb): any {
  const rows = async (...args: unknown[]) => db.tx.$queryRaw(...args);
  const doorJ = async (sql: unknown) => {
    const r = (await rows(sql)) as { j: unknown }[];
    return r[0]?.j;
  };
  return {
    queryRows: rows,
    execute: async (...args: unknown[]) => db.tx.$executeRaw(...args),
    doorJ,
    doorRows: rows,
    rawDoorJ: doorJ,
    clientRows: rows,
    jobDoorJ: async (_code: string, sql: unknown) => doorJ(sql),
    doorJInOwnTransaction: async (before: (tx: unknown) => Promise<void>, sql: unknown) => {
      await before(db.tx);
      return doorJ(sql);
    },
    database: () => db,
  };
}

/** DbCallService-shaped fake over a FakeDb. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function fakeCallDoor(db: FakeDb): any {
  const rows = async (sql: unknown) => db.tx.$queryRaw(sql);
  return {
    json: async (sql: unknown) => ((await rows(sql)) as { j: unknown }[])[0]?.j,
    rows,
    guardedRows: rows,
    result: async (sql: unknown) => ((await rows(sql)) as { r: unknown }[])[0]?.r,
    clientTransaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db.tx),
    rowsIn: async (_tx: unknown, sql: unknown) => rows(sql),
    runIn: async (_tx: unknown, fn: () => Promise<unknown>) => fn(),
  };
}

/** Minimal AppConfig-shaped fake; also installs the test context key. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function fakeConfig(over: Record<string, unknown> = {}): any {
  setContextKey(parseContextKey(UNIT_CONTEXT_KEY)!);
  return {
    nodeEnv: 'test',
    databaseUrl: 'postgresql://unused.invalid/db',
    totpEncKey: UNIT_ENC_KEY,
    contextKey: UNIT_CONTEXT_KEY,
    jobsEnabled: false,
    appBaseUrl: 'https://app.example.test',
    fileEnc: { keys: new Map([['k1', Buffer.alloc(32, 7)]]), activeId: 'k1' },
    ...over,
  };
}

/** AccessService-shaped fake that records the gates it was asked for. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function fakeAccess(over: Record<string, unknown> = {}): any {
  const gates: unknown[][] = [];
  return {
    gates,
    requireAdmin: async (...args: unknown[]) => {
      gates.push(args);
    },
    requireRegions: async (...args: unknown[]) => {
      gates.push(args);
    },
    hasGrant: async () => true,
    isSystemAdmin: async () => true,
    ...over,
  };
}

/** A signed-in System Admin auth context, shaped like the real one. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const adminAuth: any = {
  user: { id: UNIT_UUID, email: 'admin@example.test' },
  state: { isAdmin: true, guest: false, externalGuest: false },
};

/** Assert a refusal whose detail lives in ProblemException.opts, not Error.message. */
export async function refusal(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (e) {
    caught = e;
  }
  expect(caught, `expected a refusal matching ${pattern}`).toBeDefined();
  const err = caught as { message?: string; opts?: unknown };
  expect(`${err.message ?? ''} ${JSON.stringify(err.opts ?? '')}`).toMatch(pattern);
}
