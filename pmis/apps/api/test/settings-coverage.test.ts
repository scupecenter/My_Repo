import { describe, expect, it } from 'vitest';
import { parseBackendDoor } from '../src/settings/settings-coverage.controller';

/** Report2 F5: the registry write door accepts one complete row and nothing else. */
describe('backend door registration input', () => {
  it('normalises a complete row and keeps an empty UI route as no-UI', () => {
    expect(parseBackendDoor({ door: ' delivery_retry ', kind: 'sql', ui_route: '', label_en: 'Delivery retry', label_ar: 'إعادة محاولة التسليم', reason: 'Report2 F5 registry' }))
      .toEqual({ door: 'delivery_retry', kind: 'sql', ui_route: null, label_en: 'Delivery retry', label_ar: 'إعادة محاولة التسليم', reason: 'Report2 F5 registry' });
  });
  it('rejects an off-site UI route, an unknown kind and a missing reason', () => {
    expect(() => parseBackendDoor({ door: 'x', kind: 'api', ui_route: 'https://example.invalid', label_en: 'X', label_ar: 'س', reason: 'why' })).toThrow();
    expect(() => parseBackendDoor({ door: 'x', kind: 'other', ui_route: '/settings', label_en: 'X', label_ar: 'س', reason: 'why' })).toThrow();
    expect(() => parseBackendDoor({ door: 'x', kind: 'api', ui_route: '/settings', label_en: 'X', label_ar: 'س', reason: '' })).toThrow();
  });
});
