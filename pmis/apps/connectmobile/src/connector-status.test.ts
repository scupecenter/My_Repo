import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  connectorMobileStatus, CONNECTOR_MOBILE_DEFAULTS,
} from './connector-status.js';
import { connectScreenModel } from './shell.js';
import { DEFAULT_CONNECT_MOBILE_SETTINGS } from './settings.js';
describe('connector mobile status (packages 2/3/4/51)', () => {
  it('all packages OFF by default, ar/en labels, no secret fields', () => {
    assert.equal(CONNECTOR_MOBILE_DEFAULTS.length, 4);
    assert.ok(CONNECTOR_MOBILE_DEFAULTS.every((c) => !c.enabled));
    const ar = connectorMobileStatus({ zoom: { enabled: true } }, 'ar');
    assert.deepEqual(ar.find((c) => c.key === 'zoom'), { key: 'zoom', label: 'زووم', enabled: true, tab: 2, reportKey: 'connector_zoom' });
    assert.doesNotMatch(JSON.stringify(ar), /secret|token|proof/i);
  });
  it('shell connect screen is the caller: gated by settings, fail-closed', () => {
    const states = { zoom: { enabled: true }, teams: { enabled: true } };
    // Default settings: Connect Mobile off -> killed screen, nothing enabled.
    const off = connectScreenModel(DEFAULT_CONNECT_MOBILE_SETTINGS, states, 'en');
    assert.equal(off.screen, 'killed');
    assert.equal(off.available, false);
    assert.ok(off.connectors.every((c) => !c.enabled));
    // Enabled with connect features on -> server state passes through.
    const on = connectScreenModel(
      { ...DEFAULT_CONNECT_MOBILE_SETTINGS, enabled: true }, states, 'ar');
    assert.equal(on.screen, 'connect');
    assert.equal(on.available, true);
    assert.deepEqual(on.connectors.find((c) => c.key === 'zoom'),
      { key: 'zoom', label: 'زووم', enabled: true, tab: 2, reportKey: 'connector_zoom' });
    assert.equal(on.connectors.find((c) => c.key === 'google_meet')?.enabled, false);
    // Kill switch and all-connect-features-off both force every row off.
    const killed = connectScreenModel(
      { ...DEFAULT_CONNECT_MOBILE_SETTINGS, enabled: true, killSwitch: true }, states, 'en');
    assert.equal(killed.screen, 'killed');
    assert.ok(killed.connectors.every((c) => !c.enabled));
    const noConnect = connectScreenModel({
      ...DEFAULT_CONNECT_MOBILE_SETTINGS, enabled: true,
      connect: {
        ...DEFAULT_CONNECT_MOBILE_SETTINGS.connect,
        chatEnabled: false, meetingsEnabled: false, videoCallsEnabled: false,
      },
    }, states, 'en');
    assert.equal(noConnect.available, false);
    assert.ok(noConnect.connectors.every((c) => !c.enabled));
    assert.doesNotMatch(JSON.stringify(on), /secret|token|proof/i);
  });
});
