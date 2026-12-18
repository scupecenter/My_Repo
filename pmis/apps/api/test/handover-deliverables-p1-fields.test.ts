import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4140 (records review P1): readiness & handover snag count, HOTO file, O&M acceptor user, acceptance detail,
 * receiving party; deliverables submitter/reviewer/acceptor users and a revision number. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('handover and deliverables P1 fields (4140)', () => {
  it('seeds the new readiness_handover fields', async () => {
    const f = await db.query(
      `SELECT code, field_type FROM register_fields WHERE register_key = 'readiness_handover' AND code IN
       ('open_snags_count','om_accepted_by_user','acceptance_conditions','acceptance_exceptions','receiving_party','hoto_package_file') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r.field_type]));
    expect(Object.keys(by).sort()).toEqual(['acceptance_conditions', 'acceptance_exceptions', 'hoto_package_file', 'om_accepted_by_user', 'open_snags_count', 'receiving_party']);
    expect(by.om_accepted_by_user).toBe('user');
    expect(by.hoto_package_file).toBe('file');
    expect(by.open_snags_count).toBe('number');
  });

  it('seeds the new deliverables fields', async () => {
    const f = await db.query(
      `SELECT code, field_type FROM register_fields WHERE register_key = 'deliverables' AND code IN ('submitter','reviewer','acceptor','revision_no') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r.field_type]));
    expect(Object.keys(by).sort()).toEqual(['acceptor', 'reviewer', 'revision_no', 'submitter']);
    expect(by.submitter).toBe('user');
    expect(by.reviewer).toBe('user');
    expect(by.acceptor).toBe('user');
  });
});
