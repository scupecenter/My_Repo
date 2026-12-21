// ARCH46-20261221-37: the where-used table split into ordered parts must keep
// every entry exactly once, in order, with bilingual text.
import { describe, expect, it } from 'vitest';
import { WHERE_USED } from './settingsWhereUsed';
import { WHERE_USED_PART_1 } from './settingsWhereUsedParts/part1';
import { WHERE_USED_PART_2 } from './settingsWhereUsedParts/part2';
import { WHERE_USED_PART_3 } from './settingsWhereUsedParts/part3';
import { WHERE_USED_PART_4 } from './settingsWhereUsedParts/part4';
import { WHERE_USED_PART_5 } from './settingsWhereUsedParts/part5';

const parts = [WHERE_USED_PART_1, WHERE_USED_PART_2, WHERE_USED_PART_3, WHERE_USED_PART_4, WHERE_USED_PART_5];

describe('settingsWhereUsed split', () => {
  it('keeps every entry exactly once across the parts', () => {
    const partKeys = parts.flatMap((p) => Object.keys(p));
    expect(new Set(partKeys).size).toBe(partKeys.length);
    expect(Object.keys(WHERE_USED)).toEqual(partKeys);
    expect(partKeys.length).toBe(174);
  });
  it('keeps bilingual text on every entry', () => {
    for (const entry of Object.values(WHERE_USED)) {
      expect(entry.en.length).toBeGreaterThan(0);
      expect(entry.ar.length).toBeGreaterThan(0);
    }
  });
});
