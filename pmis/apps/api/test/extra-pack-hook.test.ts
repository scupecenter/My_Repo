import { describe, expect, it } from 'vitest';
import { EXTRA_PACKS, ExpiryPackService } from '../src/exports/expiry-pack.service';

/** The hook for further one-file lists on the scheduled export (restack of 1643): no database needed, it checks the registry and the Expiry list's file and part names. */
describe('extra pack hook', () => {
  it('the registry lists the Expiry list and the Expiry list carries the file and part names the job and the file name use', () => {
    expect([...EXTRA_PACKS]).toEqual(['expiry']);
    const svc = new ExpiryPackService({} as never, {} as never);
    expect(svc.file).toBe('GSDN_Expiry_List');
    expect(svc.part).toBe('expiry_list');
    expect(typeof svc.build).toBe('function');
  });
});
