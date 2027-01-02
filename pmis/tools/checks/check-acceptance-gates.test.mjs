import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deviceSheetVerdict, signedRestoreEntry } from './check-acceptance-gates.mjs';

const LOCAL_DEMO = `## Entries\n\n### 2026-11-27, logical drill on the local demo instance\n\n- Result: pass\n`;
const SIGNED = `## Entries\n\n### 2026-12-30, server drill\n\n- Signed: Operator Name 2026-12-30\n- Snapshot id: abc123\n- Scratch database: drill_20261230\n- RTO: 42 minutes, within 4 hours\n- Result: pass\n`;

test('restore gate: local demo entry never satisfies it, signed server entry does', () => {
  assert.equal(signedRestoreEntry(LOCAL_DEMO), null);
  assert.equal(signedRestoreEntry(SIGNED), '2026-12-30, server drill');
  assert.equal(signedRestoreEntry(SIGNED.replace('- Result: pass', '- Result: fail')), null);
});

test('device gate: every case must pass signed with evidence', () => {
  const head = 'caseId,deviceId,platform,tier,dimension,outcome,signedBy,evidenceRef';
  assert.equal(deviceSheetVerdict(`${head}\na:x,a,android,low,x,pass,Op,ev1`).ok, true);
  assert.equal(deviceSheetVerdict(`${head}\na:x,a,android,low,x,pass,,ev1`).ok, false);
  assert.equal(deviceSheetVerdict(`${head}\na:x,a,android,low,x,,,`).ok, false);
  assert.equal(deviceSheetVerdict(head).ok, false);
});
