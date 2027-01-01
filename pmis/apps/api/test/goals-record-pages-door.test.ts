import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

describe('goals and record page doors (no actor, no job context)', () => {
  it('refuses a bare session', async () => {
    const bare = await superDb();
    try {
      for (const call of ['goal_tree()', 'goal_health(gen_random_uuid())', 'record_page_get(gen_random_uuid())', 'goal_key_result_refresh(gen_random_uuid())']) {
        await expect(bare.query(`SELECT public.${call}`), call).rejects.toThrow(/no signed-in actor|sign in or job context required/);
      }
    } finally {
      await bare.end();
    }
  });
});
