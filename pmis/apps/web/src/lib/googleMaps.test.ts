import { describe, expect, it } from 'vitest';
import { googleTileTemplate, isGoogleApiKeyShape } from './googleMaps';

describe('Google Maps helpers (0.15.9635)', () => {
  it('builds a tile address on this server, never a Google host', () => {
    expect(googleTileTemplate('roadmap')).toBe('/api/v1/maps/google/tiles/roadmap/{z}/{x}/{y}');
    expect(googleTileTemplate('satellite')).toBe('/api/v1/maps/google/tiles/satellite/{z}/{x}/{y}');
    expect(googleTileTemplate('roadmap')).not.toContain('google');
  });
  it('accepts only a Google API key shape', () => {
    expect(isGoogleApiKeyShape('TEST-FAKE-GOOGLE-KEY-00000000000000')).toBe(true);
    expect(isGoogleApiKeyShape('short')).toBe(false);
    expect(isGoogleApiKeyShape('')).toBe(false);
    expect(isGoogleApiKeyShape('AIzaSyA1234567890 abcdefghijklmnopqrstuv')).toBe(false);
    expect(isGoogleApiKeyShape('TEST-FAKE-GOOGLE-KEY-00000000000000!')).toBe(false);
  });
});
