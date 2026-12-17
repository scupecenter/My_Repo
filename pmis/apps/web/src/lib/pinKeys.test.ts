import { describe, expect, it } from 'vitest';
import { PIN_MAX, cardPinKey, parseRecPin, parseViewPin, recPinKey, setPinKey, viewPinKey } from './pinKeys';

/** The server check (apps/api settings/ui-prefs NAV_KEY and the ui_nav_check of 0242): every key the web writes must pass it. */
const NAV_KEY = /^[a-z0-9_.]{1,60}$/;
const ID = '50000000-0000-4000-8000-000000000007';

describe('pin keys', () => {
  it('round-trips a site id and stays inside the server key format', () => {
    const k = recPinKey(ID);
    expect(k).toBe('rec.site.50000000000040008000000000000007');
    expect(NAV_KEY.test(k)).toBe(true);
    expect(parseRecPin(k)).toBe(ID);
  });

  it('lowercases ids and rejects keys that are not site pins or are malformed', () => {
    expect(parseRecPin(recPinKey(ID.toUpperCase()))).toBe(ID);
    expect(parseRecPin(viewPinKey(ID))).toBeNull();
    expect(parseRecPin('rec.site.nothex')).toBeNull();
    expect(parseRecPin('approvals')).toBeNull();
  });

  it('round-trips a saved view id and keeps the kinds apart', () => {
    const k = viewPinKey(ID);
    expect(NAV_KEY.test(k)).toBe(true);
    expect(parseViewPin(k)).toBe(ID);
    expect(parseRecPin(k)).toBeNull();
    expect(parseViewPin(recPinKey(ID))).toBeNull();
  });

  it('makes settings keys from paths, with a home fallback and the server length cap', () => {
    expect(setPinKey('/admin/settings/interface/nav-counts')).toBe('set.interface_nav_counts');
    expect(setPinKey('/admin/settings')).toBe('set.home');
    expect(setPinKey('/admin/settings/')).toBe('set.home');
    const long = setPinKey(`/admin/settings/${'very-long-section/'.repeat(10)}`);
    expect(long.length).toBeLessThanOrEqual(60);
    expect(NAV_KEY.test(long)).toBe(true);
  });

  it('makes card keys from ids, inside the server format and length cap', () => {
    expect(cardPinKey('My Cards!')).toBe('card.my_cards');
    const long = cardPinKey('x'.repeat(80));
    expect(long.length).toBeLessThanOrEqual(60);
    expect(NAV_KEY.test(long)).toBe(true);
  });

  it('caps the list at the server maximum', () => {
    expect(PIN_MAX).toBe(20);
  });
});
