import { describe, expect, it } from 'vitest';
import { CARD_SCREENS } from './CardModesEditor';

// Every literal `screen="..."` given to a StandardTable must be one the Interface setting (cards) can address.
const files = import.meta.glob('../**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('phone cards: every StandardTable screen is listed in Settings > Screens > Interface', () => {
  it('lists each screen key used by a StandardTable', () => {
    const known = new Set(CARD_SCREENS.map((s) => s.key));
    const missing: string[] = [];
    for (const [path, src] of Object.entries(files)) {
      if (path.endsWith('.test.tsx') || !src.includes('<StandardTable')) continue;
      for (const m of src.matchAll(/<StandardTable[^>]*?\bscreen="([a-z0-9-]+)"/g)) if (!known.has(m[1]!)) missing.push(`${path}: ${m[1]}`);
    }
    expect(missing).toEqual([]);
  });
  it('has no duplicate keys and only valid ids', () => {
    const keys = CARD_SCREENS.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(k).toMatch(/^[a-z][a-z0-9_.-]{0,60}$/);
  });
});
