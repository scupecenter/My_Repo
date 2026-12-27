import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ITSM_LABELS, buildItsmDeleteConnectionRequest, buildItsmPushRequest,
  buildItsmReportRequest, buildItsmSyncRequest, evaluateItsmSync, itsmEnabled,
  type ItsmConnectionState,
} from './itsm.js';

const ON: ItsmConnectionState = {
  key: 'servicenow', provider: 'servicenow', enabled: true, has_secret: true,
  config: { direction: 'two_way', conflict_policy: 'manual' },
};
const OFF: ItsmConnectionState = { ...ON, enabled: false };

test('itsm mobile: OFF by default and unknown state fail closed', () => {
  assert.equal(itsmEnabled(null), false);
  assert.equal(itsmEnabled(OFF), false);
  assert.equal(itsmEnabled(ON), true);
  assert.equal(evaluateItsmSync(OFF, 'sync now please').refusal, 'itsm_off');
  assert.throws(() => buildItsmSyncRequest(OFF, 'sync now please'), /itsm_off/);
});

test('itsm mobile: sync/push builders enforce direction and carry no secret', () => {
  assert.equal(buildItsmSyncRequest(ON, 'sync now please').path,
    '/settings/integrations/connections/servicenow/itsm/sync');
  const push = buildItsmPushRequest(ON, {
    action: 'create', title: 'Site down', custom: { u_site: 'S1' }, reason: 'open the ticket',
  });
  assert.equal(push.body?.title, 'Site down');
  assert.throws(() => buildItsmPushRequest(ON, { action: 'close', reason: 'close it now' }),
    /external_id_required/);
  const inboundOnly: ItsmConnectionState = { ...ON, config: { direction: 'inbound' } };
  assert.throws(() => buildItsmPushRequest(inboundOnly, {
    action: 'create', title: 'x ticket', reason: 'open the ticket',
  }), /direction_inbound/);
  assert.equal(buildItsmReportRequest().path, '/reports/ready/itsm_tickets/run');
  assert.equal(buildItsmDeleteConnectionRequest('zendesk', 'remove it all').method, 'POST');
  assert.equal(JSON.stringify(push).includes('secret'), false);
  assert.ok(ITSM_LABELS.ar.title.length > 0);
});
