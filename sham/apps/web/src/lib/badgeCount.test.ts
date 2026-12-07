import { describe, expect, it } from 'vitest';
import { badgeCount } from './badgeCount';

describe('badgeCount (N-008)', () => {
  it('shows the real number up to 999 and 999+ beyond', () => {
    expect(badgeCount(7)).toBe('7');
    expect(badgeCount(100)).toBe('100');
    expect(badgeCount(999)).toBe('999');
    expect(badgeCount(1000)).toBe('999+');
  });
});
