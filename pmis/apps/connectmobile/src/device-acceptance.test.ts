import assert from 'node:assert/strict';
import { describe, it, test } from 'node:test';
import { deviceAcceptanceGate, deviceRunSheetCsv, deviceTestMatrix, importDeviceRunSheet } from './device-acceptance.js';
import { parseRunSheetCsv } from './device-acceptance-cli.js';

test('gate: an empty sheet is outstanding, never accepted', () => {
  const v = deviceAcceptanceGate(parseRunSheetCsv(deviceRunSheetCsv()));
  assert.equal(v.accepted, false);
  assert.equal(v.realDeviceAcceptanceOutstanding, true);
  assert.equal(v.missingCaseIds.length, v.totalCases);
});

test('gate: unsigned or evidence-free passes do not count', () => {
  const results = deviceTestMatrix().map((c) => ({ caseId: c.caseId, outcome: 'pass' as const }));
  const v = deviceAcceptanceGate(results);
  assert.equal(v.accepted, false);
  assert.equal(v.unsignedCaseIds.length, v.totalCases);
});

test('gate: a fully signed sheet round-trips through the CSV parser and passes', () => {
  const sheet = deviceRunSheetCsv()
    .split('\n')
    .map((l, i) => (i === 0 || l === '' ? l : `${l.slice(0, -3)},pass,Operator Name,evidence-${i}`))
    .join('\n');
  const v = deviceAcceptanceGate(parseRunSheetCsv(sheet));
  assert.equal(v.accepted, true);
  assert.equal(v.passedRealDeviceCases, v.totalCases);
});

describe('device acceptance run sheet', () => {
  it('a fully signed real-device sheet accepts', () => {
    const csv = deviceRunSheetCsv()
      .split('\n')
      .map((l, i) => (i === 0 || l === '' ? l : `${l.slice(0, -2)}pass,Tester One,evidence/${i}.png`))
      .join('\n');
    const out = importDeviceRunSheet(csv);
    assert.deepEqual(out.errors, []);
    assert.equal(out.verdict.accepted, true);
    assert.equal(out.verdict.passedRealDeviceCases, deviceTestMatrix().length);
    assert.equal(out.verdict.realDeviceAcceptanceOutstanding, false);
  });

  it('unsigned, unknown, duplicate and bad-outcome rows are errors, never dropped', () => {
    const head = 'caseId,deviceId,platform,tier,dimension,outcome,signedBy,evidenceRef';
    const first = deviceTestMatrix()[0]!;
    const row = (outcome: string, signedBy = '', evidenceRef = '') =>
      `${first.caseId},${first.deviceId},${first.platform},${first.tier},${first.dimension},${outcome},${signedBy},${evidenceRef}`;
    const out = importDeviceRunSheet(
      [head, row('pass'), row('pass', 'A', 'e.png'), 'nope:x,android-low,android,low,rtl_layout,pass,A,e.png', row('maybe')].join('\n'),
    );
    assert.equal(out.errors.length, 4);
    assert.equal(out.verdict.accepted, false);
    assert.equal(out.verdict.realDeviceAcceptanceOutstanding, true);
  });

  it('an empty result set never accepts', () => {
    const v = deviceAcceptanceGate([]);
    assert.equal(v.accepted, false);
    assert.equal(v.missingCaseIds.length, v.totalCases);
  });
});
