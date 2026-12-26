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

import { installMobileListeners, resolveBackAction, resolveDeepLink, resolvePushRoute } from './mobile';

describe('mobile push, deep link and back button', () => {
  it('push taps resolve to internal routes by type, never external URLs', () => {
    expect(resolvePushRoute({ type: 'approval', id: '1' })).toBe('/approvals');
    expect(resolvePushRoute({ type: 'message' })).toBe('/connect/chat');
    expect(resolvePushRoute({ type: 'unknown' })).toBe('/inbox');
    expect(resolvePushRoute({ route: '/sites/42' })).toBe('/sites/42');
    expect(resolvePushRoute({ route: 'https://evil.example/phish' })).toBe('/phish');
    expect(resolvePushRoute(undefined)).toBe('/inbox');
  });

  it('deep links accept internal paths and the app scheme, refuse the rest', () => {
    expect(resolveDeepLink('https://pmis.example.com/approvals?x=1')).toBe('/approvals?x=1');
    expect(resolveDeepLink('sham-connect://field')).toBe('/field');
    expect(resolveDeepLink('javascript:alert(1)')).toBeNull();
    expect(resolveDeepLink('not a url')).toBeNull();
  });

  it('back goes history, then start route, then exit', () => {
    expect(resolveBackAction({ pathname: '/sites', startRoute: '/field', canGoBack: true })).toBe('history');
    expect(resolveBackAction({ pathname: '/sites', startRoute: '/field', canGoBack: false })).toBe('start');
    expect(resolveBackAction({ pathname: '/field', startRoute: '/field', canGoBack: false })).toBe('exit');
  });

  it('listeners are a no-op on the web', async () => {
    const r = await installMobileListeners({
      onNavigate: () => undefined,
      location: () => ({ pathname: '/', startRoute: '/field', canGoBack: false }),
    });
    expect(r.supported).toBe(false);
    await r.remove();
  });
});
