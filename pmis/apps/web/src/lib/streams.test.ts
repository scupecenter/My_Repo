import { describe, expect, it } from 'vitest';
import { DEFAULT_STREAMS, DISMANTLE_CODE, isRealStream, withDismantle } from './streams';

/**
 * Dismantle (owner decision Q41) is a fifth sub-section with its own register,
 * not a task stream: the tab is always present, stream-scoped fetches stay
 * off it until the API itself carries a DISMANTLE stream.
 */
describe('streams / Dismantle tab', () => {
  it('appends Dismantle after the API streams, in sort order', () => {
    const tabs = withDismantle([
      { code: 'TE', name_en: 'Installation (TE)', name_ar: 'التركيبات', sort_order: 3 },
      { code: 'CW', name_en: 'Civil Works', name_ar: 'الأعمال المدنية', sort_order: 2 },
    ]);
    expect(tabs.map((s) => s.code)).toEqual(['CW', 'TE', DISMANTLE_CODE]);
  });

  it('never duplicates Dismantle when the API already carries it', () => {
    const tabs = withDismantle([
      ...DEFAULT_STREAMS,
      { code: DISMANTLE_CODE, name_en: 'Dismantle', name_ar: 'الفك', sort_order: 5 },
    ]);
    expect(tabs.filter((s) => s.code === DISMANTLE_CODE)).toHaveLength(1);
    expect(isRealStream(DISMANTLE_CODE, tabs)).toBe(true);
  });

  it('falls back to the default streams before the API answers, Dismantle not fetchable', () => {
    const tabs = withDismantle(undefined);
    expect(tabs.map((s) => s.code)).toEqual([...DEFAULT_STREAMS.map((s) => s.code), DISMANTLE_CODE]);
    expect(isRealStream(DISMANTLE_CODE, undefined)).toBe(false);
    expect(isRealStream(DISMANTLE_CODE, DEFAULT_STREAMS)).toBe(false);
    expect(isRealStream('CW', undefined)).toBe(true);
  });
});
