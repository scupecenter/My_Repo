import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mobileGeocodePath, mobileMapProviders, mobilePlacesPath, mobileProviderLabel, mobileRoutePath, mobileTilePath } from './maps.js';

describe('mobile maps providers', () => {
  it('lists active providers only from the server summary', () => {
    const rows = mobileMapProviders({ providers: [{ key: 'osrm', label_en: 'OSRM routing', label_ar: 'التوجيه OSRM', operations: ['route'] }] });
    assert.equal(rows.length, 1);
    assert.equal(mobileProviderLabel(rows[0]!, 'ar'), 'التوجيه OSRM');
    assert.deepEqual(mobileMapProviders(null), []);
  });
  it('builds server paths, never provider URLs', () => {
    assert.equal(mobileGeocodePath('nominatim', 'Tripoli'), '/maps/providers/geocode?provider=nominatim&q=Tripoli');
    assert.ok(mobileRoutePath('osrm', [[32.9, 13.2], [32.8, 13.1]]).startsWith('/maps/providers/route?provider=osrm'));
  });
});
describe('mobile maps tiles/places', () => {
  it('builds server tile and places paths', () => {
    assert.equal(mobileTilePath('mapbox', 3, 4, 5), '/maps/providers/tiles/mapbox/3/4/5');
    assert.ok(mobilePlacesPath('here', 'Tripoli').startsWith('/maps/providers/places?provider=here'));
  });
});
