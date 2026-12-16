import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_CONNECT_MOBILE_SETTINGS, resolveConnectMobileSettings } from './settings.js';
import {
  BEARER_AUDIT,
  BEARER_WRITE_ENDPOINTS,
  BEARER_WRITE_SCOPE,
  bearerSatisfiesStepUp,
  bearerWriteAllowed,
  endpointAllowed,
} from './bearer.js';

const ON = resolveConnectMobileSettings({ enabled: true, bearer: { writeScopeEnabled: true } });

test('bearer: the write scope is OFF by default, even for an allowlisted endpoint', () => {
  const appOn = resolveConnectMobileSettings({ enabled: true });
  assert.equal(appOn.bearer.writeScopeEnabled, false);
  assert.equal(DEFAULT_CONNECT_MOBILE_SETTINGS.bearer.writeScopeEnabled, false);
  assert.deepEqual(bearerWriteAllowed(appOn, 'POST', '/connect-mobile/sync/actions'), {
    ok: false,
    audit: BEARER_AUDIT.refused,
    reason: 'scope_off',
  });
});

test('bearer: least privilege - only the briefcase and push writes pass when the scope is on', () => {
  for (const e of BEARER_WRITE_ENDPOINTS) {
    assert.deepEqual(bearerWriteAllowed(ON, e.method, e.path), { ok: true, audit: BEARER_AUDIT.write });
  }
  // every other endpoint is refused: settings, approvals, admin, other modules, reads of other routes
  for (const [method, path] of [
    ['PUT', '/settings/log-retention'],
    ['POST', '/approvals/decide'],
    ['DELETE', '/admin/users/1'],
    ['POST', '/connect-mobile/settings'],
    ['POST', '/connect-mobile/sync/actions/extra'],
    ['GET', '/connect-mobile/sync/actions'],
  ] as const) {
    const v = bearerWriteAllowed(ON, method, path);
    assert.equal(v.ok, false, `${method} ${path}`);
    assert.equal(v.ok === false && v.reason, 'not_allowed');
    assert.equal(v.audit, BEARER_AUDIT.refused);
  }
});

test('bearer: the allowlist matches exactly; the scope name is the ADR 0002 item 8 scope', () => {
  assert.equal(BEARER_WRITE_SCOPE, 'connect-mobile.write');
  assert.equal(endpointAllowed('POST', '/connect-mobile/push/register'), true);
  assert.equal(endpointAllowed('POST', '/connect-mobile/push/register/ '), false);
  assert.equal(endpointAllowed('PUT', '/connect-mobile/push/register'), false);
  assert.equal(endpointAllowed('POST', '/connect-mobile/push'), false);
});

test('bearer: a disabled app and the kill switch refuse before the scope flag, and name the cause', () => {
  assert.deepEqual(bearerWriteAllowed(resolveConnectMobileSettings({ bearer: { writeScopeEnabled: true } }), 'POST', '/connect-mobile/sync/actions'), {
    ok: false,
    audit: BEARER_AUDIT.refused,
    reason: 'disabled',
  });
  assert.deepEqual(bearerWriteAllowed({ ...ON, killSwitch: true }, 'POST', '/connect-mobile/push/register'), {
    ok: false,
    audit: BEARER_AUDIT.refused,
    reason: 'kill_switch',
  });
});

test('bearer: a bearer token never satisfies a step-up; issue/revoke/write/refused are all audited', () => {
  assert.equal(bearerSatisfiesStepUp(), false);
  assert.deepEqual(Object.keys(BEARER_AUDIT).sort(), ['issue', 'refused', 'revoke', 'write']);
});
