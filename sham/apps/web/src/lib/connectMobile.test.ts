import { describe, expect, it } from 'vitest';
import { applyConnectManifest, isConnectPath } from './connectMobile';

/** Connect Mobile (0.15.9732): the manifest swap of the Connect pages. */
describe('connectMobile', () => {
  it('knows the Connect paths', () => {
    expect(isConnectPath('/connect')).toBe(true);
    expect(isConnectPath('/connect/chat')).toBe(true);
    expect(isConnectPath('/connect/meetings/abc')).toBe(true);
    expect(isConnectPath('/')).toBe(false);
    expect(isConnectPath('/mail')).toBe(false);
    expect(isConnectPath('/connection')).toBe(false);
  });

  it('swaps the manifest link on and restores it off', () => {
    document.head.innerHTML = '<link rel="manifest" href="/manifest.webmanifest" />';
    applyConnectManifest(true);
    const base = document.head.querySelector('link[href="/manifest.webmanifest"]')!;
    const added = document.head.querySelector('link[href="/connect-mobile.webmanifest"]');
    expect(base.getAttribute('rel')).toBe('alternate manifest');
    expect(added).not.toBeNull();
    expect(added!.getAttribute('rel')).toBe('manifest');
    applyConnectManifest(false);
    expect(document.head.querySelector('link[href="/connect-mobile.webmanifest"]')).toBeNull();
    expect(document.head.querySelector('link[href="/manifest.webmanifest"]')!.getAttribute('rel')).toBe('manifest');
  });

  it('stays off without touching the page', () => {
    document.head.innerHTML = '<link rel="manifest" href="/manifest.webmanifest" />';
    applyConnectManifest(false);
    expect(document.head.querySelectorAll('link').length).toBe(1);
    expect(document.head.querySelector('link')!.getAttribute('rel')).toBe('manifest');
  });
});
