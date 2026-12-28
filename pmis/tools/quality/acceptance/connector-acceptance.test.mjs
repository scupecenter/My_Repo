import test from 'node:test';
import assert from 'node:assert/strict';
import { CONNECTORS, validateEvidence, liveProbe } from './connector-acceptance.mjs';

const corpus = CONNECTORS.map((c) => `${c.settings.join(' ')} ${c.testDoor}`).join(' ').toLowerCase();
const full = {
  coldStart: 'Clean server, tenant and key entered from Settings UI only, no .env edit, connector enabled.',
  liveTest: 'Sandbox protocol test: wrong key rejected 401 clearly, correct key accepted 200 and recorded.',
  roundTrip: 'Webhook event processed by SKIP LOCKED job, result in register and notifications, audit trail complete, health Healthy.',
  diffReview: 'Diff reviewed line by line, provider protocol client, no mock or generic response, live smoke passed.',
  heartbeat: 'External heartbeat monitor received pings and alerted on a stopped ping in the drill.',
  restoreDrill: 'Weekly restore drill restored the backup to a clean server and the connector reconnected.',
};
const evidence = (patch) => ({ connectors: CONNECTORS.map((c) => ({ id: c.id, status: 'not_ready', ...patch(c) })) });

test('all 20 available catalog connectors listed, none ready without evidence, none dropped', () => {
  const r = validateEvidence(evidence(() => ({})), corpus);
  assert.equal(CONNECTORS.length, 20); assert.equal(r.ready.length, 0); assert.equal(r.notReady.length, 20); assert.deepEqual(r.problems, []);
});
test('ready requires every proof field', () => {
  const r = validateEvidence(evidence((c) => c.id === 'teams' ? { status: 'ready', ...full, roundTrip: '' } : {}), corpus);
  assert.ok(r.problems.some((p) => p.includes('teams') && p.includes('roundTrip'))); assert.equal(r.ready.length, 0);
});
test('complete evidence passes; secret or generic path fails', () => {
  assert.deepEqual(validateEvidence(evidence((c) => c.id === 'zoom' ? { status: 'ready', ...full } : {}), corpus).ready, ['zoom']);
  const bad = validateEvidence(evidence((c) => c.id === 'zoom' ? { status: 'ready', ...full, liveTest: 'POST /sync generic sync returned ok with api_key=' + 'x'.repeat(12) + '' } : {}), corpus);
  assert.ok(bad.problems.length >= 2);
});
test('missing connector or settings key fails closed', () => {
  const e = evidence(() => ({})); e.connectors.pop();
  assert.ok(validateEvidence(e, corpus).problems.some((p) => p.includes('missing')));
  assert.ok(validateEvidence(evidence(() => ({})), 'empty').gaps.length > 0);
  assert.ok(validateEvidence(evidence((c) => c.id === 'teams' ? { status: 'ready', ...full } : {}), 'empty').problems.length > 0);
});
test('live probe: wrong key rejected, correct key accepted, key never printed', async () => {
  const fetchFn = async (url, init) => ({ status: init.headers.Authorization === 'Bearer good' ? 200 : 401 });
  assert.equal((await liveProbe({ url: 'https://provider.example/me', key: 'wrong', fetchFn })).status, 'auth_failed');
  const ok = await liveProbe({ url: 'https://provider.example/me', key: 'good', fetchFn });
  assert.equal(ok.status, 'ok'); assert.ok(!JSON.stringify(ok).includes('good'));
  assert.equal((await liveProbe({ url: 'http://provider.example/me', key: 'good', fetchFn })).status, 'not_configured');
});
