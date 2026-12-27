import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PBX_ENDPOINTS,
  PBX_LABELS,
  PBX_PERMISSION_KEY,
  PBX_ROUTE_ID,
  buildPbxCallRequest,
  buildPbxDeleteRequest,
  buildPbxExtensionLinkUserRequest,
  buildPbxHangupRequest,
  buildPbxListRequest,
  buildPbxReportRequest,
  buildPbxSyncRequest,
  buildPbxTestConnectionRequest,
  evaluatePbxCall,
  pbxEnabled,
  pbxNextPageRequest,
  type PbxCall,
  type PbxCdr,
  type PbxExtension,
  type PbxLanguage,
  type PbxPage,
  type PbxRecording,
  type PbxRefusal,
  type PbxReport,
  type PbxRequest,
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

test('pbx mobile: test-connection and hangup requests reach their doors, no secret', () => {
  const testReq: PbxRequest = buildPbxTestConnectionRequest('prove native sip');
  assert.equal(testReq.path, PBX_ENDPOINTS.testConnection);
  assert.deepEqual(testReq.body, { reason: 'prove native sip' });
  assert.throws(() => buildPbxTestConnectionRequest('x'), /reason_required/);
  const hangup = buildPbxHangupRequest('call-1', 'end the call');
  assert.equal(hangup.path, '/settings/integrations/external/pbx/calls/call-1/hangup');
  assert.deepEqual(hangup.body, { reason: 'end the call' });
  assert.throws(() => buildPbxHangupRequest(' ', 'end the call'), /call_required/);
  assert.equal(PBX_ROUTE_ID, 'pbx');
  assert.equal(PBX_PERMISSION_KEY, 'admin.settings');
  const lang: PbxLanguage = 'ar';
  assert.equal(PBX_LABELS[lang].hangup, 'إنهاء المكالمة');
  const refusal: PbxRefusal = 'call_required';
  assert.equal(refusal, 'call_required');
  const call: PbxCall = {
    id: 'c1', dedup_key: 'k', provider_call_id: null, direction: 'outbound',
    status: 'answered', from_number: '100', to_number: '200', extension: '100',
    extension_id: null, duration_seconds: null, attempts: 1, error: null,
    conflict_status: 'none', created_at: '2026-12-27T00:00:00Z',
  };
  const ext: PbxExtension = {
    id: 'e1', extension: '100', provider_extension_id: null, display_name: null,
    sip_username: 'sip100', status: 'registered', user_id: null,
  };
  const rec: PbxRecording = {
    id: 'r1', call_id: 'c1', provider_recording_id: 'rec-1', format: 'wav',
    duration_seconds: 4, status: 'ready',
  };
  const cdr: PbxCdr = {
    id: 'd1', call_id: 'c1', extension_id: 'e1', provider_call_id: null,
    disposition: 'ANSWERED', bill_seconds: 4, ring_seconds: 1,
  };
  const report: PbxReport = {
    calls_total: 1, extensions_total: 1, recordings_total: 1, cdr_total: 1,
    conflicts: 0, dead_letter: 0, bill_seconds_total: 4, duration_seconds_total: 4,
  };
  assert.equal([call.id, ext.id, rec.id, cdr.id, report.calls_total].join(','), 'c1,e1,r1,d1,1');
});

test('pbx mobile: Arabic and English labels cover the same keys', () => {
  assert.deepEqual(Object.keys(PBX_LABELS.ar).sort(), Object.keys(PBX_LABELS.en).sort());
  assert.equal(PBX_LABELS.en.title, 'PBX telephony');
  assert.ok(PBX_LABELS.ar.title.includes('PBX'));
});
