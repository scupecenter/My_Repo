import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFORMANCE_ITEMS, validateConformance, clampPageLimit, licenseFingerprintDecision, externalMonitorPayload, singleOperationKey } from './architecture-conformance.mjs';

test('12-21 registry is complete, PMO-owned, one register two perspectives', () => {
  assert.deepEqual(CONFORMANCE_ITEMS.map(i=>i.id), [12,13,14,15,16,17,18,19,20,21]);
  assert.deepEqual(validateConformance(CONFORMANCE_ITEMS), []);
  const reg = CONFORMANCE_ITEMS.find(i=>i.id===14);
  assert.equal(reg.ownerLayer, 'PMO'); assert.equal(reg.perspectives, 2); assert.equal(reg.registers, 1);
});
test('duplicate engine/settings/register/automation owners are rejected', () => {
  const bad = structuredClone(CONFORMANCE_ITEMS);
  bad.find(i=>i.id===13).owners = ['engines','engines-copy'];
  bad.find(i=>i.id===16).owners = ['settings-registry','local-settings'];
  assert.ok(validateConformance(bad).length >= 2);
});
test('20 page limit is bounded at thousands scale', () => {
  assert.equal(clampPageLimit(undefined), 50);
  assert.equal(clampPageLimit(100000), 200);
  assert.equal(clampPageLimit(0), 1);
  assert.equal(clampPageLimit('x'), 50);
});
test('19 fingerprint-bound license only matches its installation', () => {
  assert.equal(licenseFingerprintDecision({bound:'a'.repeat(64), actual:'a'.repeat(64)}), 'allow');
  assert.equal(licenseFingerprintDecision({bound:'a'.repeat(64), actual:'b'.repeat(64)}), 'refuse-new-use');
  assert.equal(licenseFingerprintDecision({bound:null, actual:'b'.repeat(64)}), 'allow-unbound');
});
test('21 external monitor payload carries no secrets or record data', () => {
  const p = externalMonitorPayload({status:'ok', version:'1', uptimeSeconds:9, secret:'x', projectName:'y'});
  assert.deepEqual(Object.keys(p).sort(), ['status','uptimeSeconds','version']);
});
test('18 single-operation key is stable and scoped', () => {
  assert.equal(singleOperationKey('daily'), singleOperationKey('daily'));
  assert.notEqual(singleOperationKey('daily'), singleOperationKey('mail_send'));
});
