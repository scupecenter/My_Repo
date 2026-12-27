import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { connectorMobileStatus } from './connector-status.js';
describe('connector mobile status (packages 2/3/4/51)', () => {
  it('all packages OFF by default, ar/en labels, no secret fields', () => {
    assert.equal(connectorMobileStatus({}, 'en').length, 4);
    assert.ok(connectorMobileStatus({}, 'en').every((c) => !c.enabled));
    const ar = connectorMobileStatus({ zoom: { enabled: true } }, 'ar');
    assert.deepEqual(ar.find((c) => c.key === 'zoom'), { key: 'zoom', label: 'زووم', enabled: true, tab: 2, reportKey: 'connector_zoom' });
    assert.doesNotMatch(JSON.stringify(ar), /secret|token|proof/i);
  });
});
