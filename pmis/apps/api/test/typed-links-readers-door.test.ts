import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

describe('typed links, sub-record and tree readers door (no signed-in actor)', () => {
  it('refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      for (const call of ["record_related_typed('a', gen_random_uuid())", "record_children(gen_random_uuid())", "record_ancestors(gen_random_uuid())", "record_subtree(gen_random_uuid())"]) {
        await expect(bare.query(`SELECT * FROM public.${call}`), call).rejects.toThrow(/sign in or job context required/);
      }
    } finally {
      await bare.end();
    }
  });
});
