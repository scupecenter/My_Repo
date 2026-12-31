import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canIssueForConstruction, isSuperseded, latestApprovedOnly, overdueAnswers,
  partiesHoldingOlder, qrCheckPayload,
} from '../src/documents/controlled-drawings';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312312_feat17_controlled_drawings.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312312_feat17_controlled_drawings/migration.sql'),
  'utf8');

const revA = {
  id: 'a', slotId: 's1', revisionCode: 'A', suitabilityCode: 'FOR_CONSTRUCTION',
  isCurrent: false, state: 'superseded' as const,
};
const revB = {
  id: 'b', slotId: 's1', revisionCode: 'B', suitabilityCode: 'FOR_CONSTRUCTION',
  isCurrent: true, state: 'approved' as const,
};

describe('FEAT-17 controlled drawings', () => {
  it('accept: Rev A holder gets Rev B automatically and must confirm', () => {
    const parties = partiesHoldingOlder([revA, revB],
      [{ partyId: 'contractor-1', fileId: 'a', answer: 'acknowledged' }], 'b');
    expect(parties).toEqual(['contractor-1']);
    expect(overdueAnswers([{ answer: 'pending', dueAt: '2026-12-01' }], '2026-12-31')).toBe(1);
  });

  it('accept: opening Rev A shows superseded; register is latest approved only', () => {
    expect(isSuperseded(revA)).toBe(true);
    expect(latestApprovedOnly([revA, revB]).map((f) => f.id)).toEqual(['b']);
    expect(qrCheckPayload('b', 'B')).toContain('revision=B');
  });

  it('an open RFI blocks for construction', () => {
    expect(canIssueForConstruction(1)).toBe(false);
    expect(canIssueForConstruction(0)).toBe(true);
  });

  it('migration+mirror identical; revision, suitability, transmittals, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'revision_code', 'suitability_code', 'discipline', 'originator_party_id',
      'drawing_suitability_codes', 'drawing_disciplines', 'transmittal_items',
      'transmittal_receipts', 'drawing_rfis', 'drawing_issue', 'AS_BUILT',
      'documents.control', '"enabled":false', 'DESIGN_ENG', 'QUALITY_MANAGER',
      'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
    ]) expect(sql).toContain(needle);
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
describe('FEAT-17 execution proof as sham_app', () => {
  it('RFI save when enabled, register, direct empty, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      await execDb.query(`UPDATE settings SET value = value || '{"enabled":true}'::jsonb WHERE key = 'documents.control'`);
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.drawing_rfi_save($1::jsonb, 'feat17 exec test') AS j`,
        [JSON.stringify({"code": "EXEC-RFI-1", "question": "exec question", "state": "open"})])).rows[0].j);
      expect(JSON.stringify(saved)).toContain('EXEC-RFI-1');
      const dash = await asApp(async () => (await execDb.query(`SELECT public.drawing_register_json(NULL, false) AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('EXEC-RFI-1');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.drawing_rfis WHERE id = $1`, [saved.id])).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(`SELECT public.drawing_register_json(NULL, false) AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('EXEC-RFI-1');
      await expectRefused(() => execDb.query(
        `SELECT public.drawing_rfi_save($1::jsonb, 'feat17 anon')`,
        [JSON.stringify({"code": "EXEC-RFI-1", "question": "exec question", "state": "open"})]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
