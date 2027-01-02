import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ESIGN_ENDPOINTS,
  ESIGN_LABELS,
  ESIGN_PROVIDERS,
  esignEnvelopeSummary,
  esignPageQuery,
  esignSigningAvailable,
  esignTerminal,
} from './esign.js';

test('esign mobile surface points at the one server connector, Adobe included', () => {
  assert.equal(ESIGN_ENDPOINTS.envelopes, '/integrations/esign/envelopes');
  assert.equal(ESIGN_ENDPOINTS.signingUrls('a b'),
    '/integrations/esign/envelopes/a%20b/signing-urls');
  assert.deepEqual([...ESIGN_PROVIDERS],
    ['docusign', 'dropbox_sign', 'adobe_sign', 'generic']);
  assert.equal(ESIGN_LABELS.ar.title, 'التوقيع الإلكتروني');
  assert.match(ESIGN_LABELS.en.off, /off/);
});

test('envelope summary keeps only display fields, never secrets or signer emails', () => {
  const env = esignEnvelopeSummary({
    id: 'e1', provider: 'adobe_sign', subject: 'Handover', status: 'sent',
    signer_count: 2, signed_count: 1, landing_status: 'pending',
    created_at: '2026-12-27T00:00:00Z',
    secret: 'must-not-leak', signers: [{ email: 'a@example.com' }],
  });
  assert.deepEqual(env, {
    id: 'e1', provider: 'adobe_sign', subject: 'Handover', status: 'sent',
    signerCount: 2, signedCount: 1, landingStatus: 'pending',
    createdAt: '2026-12-27T00:00:00Z',
  });
  assert.equal(esignSigningAvailable(env), true);
  assert.equal(esignSigningAvailable({ ...env, provider: 'generic' }), false);
  assert.equal(esignTerminal('completed'), true);
  assert.equal(esignTerminal('sent'), false);
});

test('pagination walks past 100 rows with limit/offset', () => {
  assert.equal(esignPageQuery(50, 0), '?limit=50&offset=0');
  assert.equal(esignPageQuery(50, 150), '?limit=50&offset=150');
  assert.equal(esignPageQuery(5000, -3), '?limit=1000&offset=0');
});
