import { describe, expect, it } from 'vitest';
import { deepLinkPath, deepLinkTarget, toDeepLink } from './deepLink';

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


describe('toDeepLink (L-A4)', () => {
  it('turns the paths the app already uses for a record into the one address, and leaves others alone', () => {
    expect(toDeepLink('/sites/s1')).toBe('/go/site/s1');
    expect(toDeepLink('/sites/s1?task=t1')).toBe('/go/task/s1/t1');
    expect(toDeepLink('/sites/s1?doc=d1')).toBe('/go/document/s1/d1');
    expect(toDeepLink('/registers/issues?record=r1')).toBe('/go/register/issues/r1');
    expect(toDeepLink('/warehouse?movement=m1')).toBe('/go/movement/m1');
    expect(toDeepLink('/companies/c1')).toBe('/go/company/c1');
    expect(toDeepLink('/registers/issues')).toBe('/registers/issues');
    expect(toDeepLink('/reports?x=1')).toBe('/reports?x=1');
  });
  it('meetings open the meetings register, with or without a record', () => {
    expect(deepLinkTarget('meeting', [])).toBe('/registers/meetings');
    expect(deepLinkTarget('meeting', ['m1'])).toBe('/registers/meetings?record=m1');
  });
});
