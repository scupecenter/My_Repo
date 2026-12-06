import { describe, expect, it } from 'vitest';
import { roleMeaning } from '@/lib/roleMeaning';

describe('N-041 role meaning', () => {
  it('reads the description in the reading language, else the other one', () => {
    expect(roleMeaning({ description_en: 'Runs sites', description_ar: 'يدير المواقع' }, 'ar')).toBe('يدير المواقع');
    expect(roleMeaning({ description_en: 'Runs sites', description_ar: '' }, 'ar')).toBe('Runs sites');
    expect(roleMeaning({ description_en: null, description_ar: 'يدير المواقع' }, 'en')).toBe('يدير المواقع');
    expect(roleMeaning({}, 'en')).toBe('');
  });
});
