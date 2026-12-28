import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deviceAcceptanceGate, deviceRunSheetCsv, deviceTestMatrix } from './device-acceptance.js';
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
