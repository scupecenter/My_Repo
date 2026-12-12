import { describe, expect, it } from 'vitest';
import {
  getLocation,
  openExternalLink,
  getPlatform,
  isNative,
  readValue,
  registerPush,
  storeValue,
  takePhoto,
} from './mobile';

/**
 * Web fallback paths (jsdom). On the web every native-only capability
 * reports `supported: false`, so the existing web/PWA flow keeps working
 * unchanged. Native behaviour is verified on a real device / emulator
 * (see `mobile/README.md`).
 */
describe('mobile (Capacitor wrapper)', () => {
  it('reports the web platform in jsdom', () => {
    expect(isNative()).toBe(false);
    expect(getPlatform()).toBe('web');
  });

  it('takePhoto is not supported on the web', async () => {
    const r = await takePhoto();
    expect(r.supported).toBe(false);
    if (!r.supported) expect(r.reason).toBe('web');
  });

  it('registerPush is not supported on the web', async () => {
    const r = await registerPush();
    expect(r.supported).toBe(false);
    if (!r.supported) expect(r.reason).toBe('web');
  });

  it('getLocation is not supported when the browser has no geolocation', async () => {
    const r = await getLocation();
    expect(r.supported).toBe(false);
  });

  it('openExternalLink refuses non-http and invalid URLs', () => {
    expect(openExternalLink('not a url')).toBe(false);
    expect(openExternalLink('javascript:alert(1)')).toBe(false);
  });

  it('storeValue/readValue round-trip on the web', async () => {
    await storeValue('mobile.test.key', 'hello');
    expect(await readValue('mobile.test.key')).toBe('hello');
    expect(await readValue('mobile.test.missing')).toBeNull();
  });
});
