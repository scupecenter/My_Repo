import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  evidenceComplete, missingEvidenceKeys,
} from '../src/pmo/gate-evidence.rules';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(
  join(root, 'db/sql/202612312604_dom07_gate_evidence_key.sql'), 'utf8');
const mirror = readFileSync(join(root,
  'apps/api/prisma/migrations/202612312604_dom07_gate_evidence_key/migration.sql'),
  'utf8');

describe('DOM-07 one evidence document cannot satisfy the wrong key', () => {
  it('two files on one key leave the other keys reported as missing', () => {
    const required = ['survey', 'permit', 'design', 'budget'];
    const rows = [
      { evidence_key: 'survey', document_file_id: 'doc-1' },
      { evidence_key: 'survey', document_file_id: 'doc-2' },
    ];
    expect(missingEvidenceKeys(required, rows)).toEqual(
      ['budget', 'design', 'permit']);
    expect(evidenceComplete(required, rows)).toBe(false);
    expect(evidenceComplete(required, [
      ...rows,
      { evidence_key: 'permit', document_file_id: 'doc-3' },
      { evidence_key: 'design', document_file_id: 'doc-4' },
      { evidence_key: 'budget', document_file_id: 'doc-5' },
    ])).toBe(true);
    expect(missingEvidenceKeys(required, [
      { evidence_key: null, document_file_id: 'doc-x' },
    ])).toEqual(['budget', 'design', 'permit', 'survey']);
  });

  it('migration+mirror identical; per-key column, unique, guard, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const s of [
      'evidence_key', 'pmo_gate_evidence_gate_subject_key_doc',
      'pmo_gate_evidence_missing', 'pmo_gate_decision_guard_12860',
      'pmo_gate_evidence_save', 'pmo_gate_evidence_state_json',
      '"enabled":false',
    ]) {
      expect(sql).toContain(s);
    }
    expect(sql).not.toContain('docs <');
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('DOM-07 execution proof as sham_app', () => {
  it('gate evidence save/state execute as sham_app; direct empty; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.pmo_gate_evidence_save($1::jsonb, 'dom07 exec test') AS j`,
        [JSON.stringify({ gate_code: 'exec-gate', subject_kind: 'project', evidence_key: 'exec-evidence-key' })])).rows[0].j);
      expect(saved.evidence_key).toBe('exec-evidence-key');
      const state = await asApp(async () => (await execDb.query(
        `SELECT public.pmo_gate_evidence_state_json('exec-gate', NULL::uuid) AS j`)).rows[0].j);
      expect(state.gate_key).toBe('exec-gate');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.pmo_gate_evidence WHERE evidence_key = 'exec-evidence-key'`)).rows[0].n);
      expect(direct).toBe(0);
      await expectRefused(() => execDb.query(
        `SELECT public.pmo_gate_evidence_save($1::jsonb, 'dom07 no key')`,
        [JSON.stringify({ gate_code: 'exec-gate' })]), /evidence_key is required/i);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.pmo_gate_evidence_save($1::jsonb, 'dom07 anon')`,
        [JSON.stringify({ gate_code: 'exec-gate', evidence_key: 'x' })]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
