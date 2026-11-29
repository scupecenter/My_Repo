import { beforeEach, describe, expect, it } from 'vitest';
import { lastListAddress, listOfRecordPath, listPathOf, rememberList } from './listMemory';

describe('list memory for the record breadcrumb (shell 6)', () => {
  beforeEach(() => sessionStorage.clear());
  it('knows list screens and record pages', () => {
    expect(listPathOf('/sites')).toBe('/sites');
    expect(listPathOf('/registers/procurement')).toBe('/registers/procurement');
    expect(listPathOf('/registers/procurement/records/abc')).toBeNull();
    expect(listOfRecordPath('/registers/procurement/records/abc')).toBe('/registers/procurement');
    expect(listOfRecordPath('/sites/abc')).toBe('/sites');
    expect(listOfRecordPath('/sites/new')).toBeNull();
  });
  it('goes back to the list with the filters it had, and to the plain list when none were kept', () => {
    expect(lastListAddress('/sites')).toBe('/sites');
    rememberList('/sites', '?stream=a&view=late');
    expect(lastListAddress('/sites')).toBe('/sites?stream=a&view=late');
    rememberList('/sites', '');
    expect(lastListAddress('/sites')).toBe('/sites');
    rememberList('/registers/hlc/records/x', '?q=1');
    expect(lastListAddress('/registers/hlc')).toBe('/registers/hlc');
  });
});
