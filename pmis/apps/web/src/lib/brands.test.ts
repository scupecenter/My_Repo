import { afterEach, describe, expect, it, vi } from 'vitest';
import { BRANDS, normalizeBrand, savedBrand } from './brands';

/** The visible design list and the browser-storage read of an upgraded browser. */
describe('visible UI designs', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists sapphire among the seven designs', () => {
    expect(BRANDS).toEqual(['current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'carbon']);
    expect(normalizeBrand('sham')).toBe('sapphire');
    expect(normalizeBrand('primer')).toBe('carbon');
    expect(normalizeBrand('carbon')).toBe('carbon');
    expect(normalizeBrand('sapphire')).toBe('sapphire');
    expect(normalizeBrand('neon')).toBeNull();
  });

  it('reads a stored design under either storage key and either stored value', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
    store.set('workspace.brand', 'sham');
    expect(savedBrand()).toBe('sapphire');
    store.clear();
    store.set('pmis.brand', 'sapphire');
    expect(savedBrand()).toBe('sapphire');
    store.clear();
    expect(savedBrand()).toBe('current');
  });
});
