import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

describe('workload and record time readers door (no signed-in actor)', () => {
  it('refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      for (const call of ["record_time_summary(gen_random_uuid())", "workload_summary(current_date, current_date, 1)"]) {
        await expect(bare.query(`SELECT public.${call}`), call).rejects.toThrow(/sign in or job context required/);
      }
    } finally {
      await bare.end();
    }
  });
});
