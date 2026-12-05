import { describe, expect, it } from 'vitest';
import { scanCode, scanMessageKey, scanTarget } from './scanTarget';

const items = [{ code: 'ANT-9', record: 'a9' }, { code: 'ANT-900', record: 'a900' }, { code: 'EQ-1', aliases: ['SN-777'], record: 'e1' }];

describe('scanTarget', () => {
  it('matches the exact code only: ANT-9 never lists ANT-900', () => {
    expect(scanTarget('ANT-9', items)).toEqual({ kind: 'match', record: 'a9' });
    expect(scanTarget('ant-90', items)).toEqual({ kind: 'none', code: 'ant-90' });
  });
  it('reads a link or a kind:code label as the code, and an alias (serial) as a name of the record', () => {
    expect(scanCode('https://x.test/registers/tools_equipment?record=EQ-1')).toBe('EQ-1');
    expect(scanCode('https://x.test/labels/ANT-900')).toBe('ANT-900');
    expect(scanCode('item:ANT-9')).toBe('ANT-9');
    expect(scanTarget('SN-777', items)).toEqual({ kind: 'match', record: 'e1' });
  });
  it('says ambiguous for two records with one code and none when empty or unknown, with the message key', () => {
    const r = scanTarget('D-1', [{ code: 'D-1', record: 1 }, { code: 'd-1', record: 2 }]);
    expect(r).toEqual({ kind: 'ambiguous', records: [1, 2] });
    expect(scanMessageKey(r)).toBe('scan.ambiguous');
    const n = scanTarget('  ', items);
    expect(n.kind).toBe('none');
    expect(scanMessageKey(n)).toBe('scan.not_found');
    expect(scanMessageKey(scanTarget('EQ-1', items))).toBeNull();
  });
});
