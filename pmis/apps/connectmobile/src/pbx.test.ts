import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PBX_ENDPOINTS,
  PBX_LABELS,
  buildPbxCallRequest,
  buildPbxDeleteRequest,
  buildPbxExtensionLinkUserRequest,
  buildPbxListRequest,
  buildPbxReportRequest,
  buildPbxSyncRequest,
  evaluatePbxCall,
  pbxEnabled,
  pbxNextPageRequest,
  type PbxPage,
  type PbxSettingState,
} from './pbx.js';

const ON: PbxSettingState = {
  kind: 'pbx', enabled: true, has_secret: true,
  config: { direction: 'two_way', extension: '100' },
};
const OFF: PbxSettingState = { ...ON, enabled: false };

test('pbx mobile: OFF by default and unknown state fail closed', () => {
  assert.equal(pbxEnabled(null), false);
  assert.equal(pbxEnabled(OFF), false);
  assert.equal(pbxEnabled(ON), true);
  assert.equal(evaluatePbxCall(OFF, '+218910000000', 'dedup-key-1', 'call the site').refusal, 'pbx_off');
  assert.throws(() => buildPbxSyncRequest(OFF, 'sync now'), /pbx_off/);
});

test('pbx mobile: originate request carries dedup and no secret field', () => {
  const req = buildPbxCallRequest(ON, ' +218910000000 ', 'dedup-key-1', 'call the site', '100');
  assert.equal(req.method, 'POST');
  assert.equal(req.path, PBX_ENDPOINTS.calls);
  assert.deepEqual(req.body, {
    destination: '+218910000000', dedup_key: 'dedup-key-1',
    reason: 'call the site', from_extension: '100',
  });
  assert.equal(JSON.stringify(req).includes('api_token'), false);
  assert.equal(JSON.stringify(req).includes('webhook_secret'), false);
  const inbound: PbxSettingState = { ...ON, config: { direction: 'inbound' } };
  assert.equal(evaluatePbxCall(inbound, '+218910000000', 'dedup-key-1', 'x'.repeat(3)).refusal,
    'direction_inbound');
  assert.equal(evaluatePbxCall(ON, 'abc', 'dedup-key-1', 'call').refusal, 'invalid_destination');
});

test('pbx mobile: sync/delete/report and uncapped pagination walk', () => {
  assert.equal(buildPbxSyncRequest(ON, 'pull extensions').path, PBX_ENDPOINTS.sync);
  const outbound: PbxSettingState = { ...ON, config: { direction: 'outbound' } };
  assert.throws(() => buildPbxSyncRequest(outbound, 'pull'), /direction_outbound/);
  assert.equal(buildPbxDeleteRequest('remove pbx').path, PBX_ENDPOINTS.delete);
  assert.equal(buildPbxReportRequest().path, PBX_ENDPOINTS.report);
  assert.equal(buildPbxExtensionLinkUserRequest('ext-1', 'user-1', 'owner is Sara').path,
    '/settings/integrations/external/pbx/extensions/ext-1/link-user');
  assert.deepEqual(buildPbxExtensionLinkUserRequest('ext-1', null, 'unlink owner').body,
    { user_id: null, reason: 'unlink owner' });
  assert.equal(buildPbxListRequest('extensions', 100, 0).path,
    '/settings/integrations/external/pbx/extensions?limit=100&offset=0');
  const page: PbxPage<unknown> = { items: [], total: 2500, limit: 100, offset: 2000, next_offset: 2100 };
  assert.equal(pbxNextPageRequest('cdr', page)?.path,
    '/settings/integrations/external/pbx/cdr?limit=100&offset=2100');
  assert.equal(pbxNextPageRequest('cdr', { ...page, next_offset: null }), null);
});

test('pbx mobile: Arabic and English labels cover the same keys', () => {
  assert.deepEqual(Object.keys(PBX_LABELS.ar).sort(), Object.keys(PBX_LABELS.en).sort());
  assert.equal(PBX_LABELS.en.title, 'PBX telephony');
  assert.ok(PBX_LABELS.ar.title.includes('PBX'));
});
