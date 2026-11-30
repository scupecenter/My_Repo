import { describe, expect, it } from 'vitest';
import { deepLinkPath, deepLinkTarget } from './deepLink';

describe('deep link', () => {
  it('maps each kind to the screen that opens the record', () => {
    expect(deepLinkTarget('site', ['abc'])).toBe('/sites/abc');
    expect(deepLinkTarget('company', ['c1'])).toBe('/companies/c1');
    expect(deepLinkTarget('register', ['procurement', 'r1'])).toBe('/registers/procurement?record=r1');
    expect(deepLinkTarget('task', ['s1', 't1'])).toBe('/sites/s1?task=t1');
    expect(deepLinkTarget('document', ['s1', 'd1'])).toBe('/sites/s1?doc=d1');
    expect(deepLinkTarget('movement', ['m1'])).toBe('/warehouse?movement=m1');
  });
  it('refuses unknown kinds, wrong id counts and odd characters', () => {
    expect(deepLinkTarget('nope', ['x'])).toBeNull();
    expect(deepLinkTarget('register', ['only-one'])).toBeNull();
    expect(deepLinkTarget('site', ['a/b'])).toBeNull();
    expect(deepLinkTarget('site', [])).toBeNull();
  });
  it('builds the shareable address', () => { expect(deepLinkPath('register', 'procurement', 'r1')).toBe('/go/register/procurement/r1'); });
});
