import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { optimisticPatch } from './optimistic';

describe('optimisticPatch (UX-3)', () => {
  it('changes the cached list at once and puts the old one back on rollback', async () => {
    const qc = new QueryClient();
    qc.setQueryData(['k'], [1, 2, 3]);
    const rollback = await optimisticPatch<number[]>(qc, ['k'], (d) => d.filter((x) => x !== 2));
    expect(qc.getQueryData(['k'])).toEqual([1, 3]);
    rollback();
    expect(qc.getQueryData(['k'])).toEqual([1, 2, 3]);
  });
  it('leaves a key with no data alone', async () => {
    const qc = new QueryClient();
    const rollback = await optimisticPatch<number[]>(qc, ['none'], (d) => d.concat(1));
    expect(qc.getQueryData(['none'])).toBeUndefined();
    rollback();
    expect(qc.getQueryData(['none'])).toBeUndefined();
  });
});
