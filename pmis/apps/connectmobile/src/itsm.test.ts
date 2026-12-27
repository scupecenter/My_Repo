import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ITSM_LABELS, buildItsmDeleteConnectionRequest, buildItsmPushRequest,
  buildItsmReportRequest, buildItsmSyncRequest, evaluateItsmSync, itsmEnabled,
  type ItsmConnectionState,
} from './itsm.js';
import { dispatchItsmAction, itsmScreenFor } from './shell.js';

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

test('itsm mobile: shell screen and dispatch are the actual callers', async () => {
  const screen = itsmScreenFor(ON, ['admin.settings'], 'ar');
  assert.equal(screen.screen, 'itsm');
  assert.equal(screen.routeId, 'itsm');
  assert.equal(screen.visible, true);
  assert.equal(screen.enabled, true);
  assert.equal(screen.title, ITSM_LABELS.ar.title);
  assert.equal(itsmScreenFor(OFF, []).visible, false);
  assert.equal(itsmScreenFor(OFF, ['admin.settings']).enabled, false);

  const sent: string[] = [];
  const transport = async (r: { method: string; path: string }) => {
    sent.push(`${r.method} ${r.path}`);
    return { ok: true };
  };
  await dispatchItsmAction(transport, ON, { kind: 'sync', reason: 'sync now please' });
  await dispatchItsmAction(transport, ON, {
    kind: 'push', input: { action: 'create', title: 'Site down', reason: 'open the ticket' },
  });
  await dispatchItsmAction(transport, ON, { kind: 'test', key: 'servicenow', reason: 'test it now' });
  await dispatchItsmAction(transport, ON, { kind: 'deleteLinks', key: 'servicenow', reason: 'clear the links' });
  await dispatchItsmAction(transport, ON, { kind: 'deleteConnection', key: 'zendesk', reason: 'remove it all' });
  await dispatchItsmAction(transport, ON, { kind: 'report' });
  assert.deepEqual(sent, [
    'POST /settings/integrations/connections/servicenow/itsm/sync',
    'POST /settings/integrations/connections/servicenow/itsm/push',
    'POST /settings/integrations/connections/servicenow/test',
    'POST /settings/integrations/connections/servicenow/itsm/delete-links',
    'POST /settings/integrations/connections/zendesk/delete',
    'POST /reports/ready/itsm_tickets/run',
  ]);
  await assert.rejects(
    dispatchItsmAction(transport, OFF, { kind: 'sync', reason: 'sync now please' }),
    /itsm_off/);
});
