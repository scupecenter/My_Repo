import { describe, expect, it } from 'vitest';
import { withPrPoWd } from '../src/registers/registers.service';

describe('RG-PRC PR to PO working days (derived on read)', () => {
  it('adds the value, including zero and negative, and leaves other data alone', () => {
    expect(withPrPoWd({ pr_no: 'P1' }, 5)).toEqual({ pr_no: 'P1', pr_to_po_wd: 5 });
    expect(withPrPoWd({}, 0)).toEqual({ pr_to_po_wd: 0 });
    expect(withPrPoWd({}, -3)).toEqual({ pr_to_po_wd: -3 });
  });
  it('is unchanged when there is no value', () => {
    const d = { pr_no: 'P1' };
    expect(withPrPoWd(d, undefined)).toBe(d);
  });
});
