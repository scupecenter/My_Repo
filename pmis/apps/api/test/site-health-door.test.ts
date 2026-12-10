import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

describe('site_health door (no signed-in actor)', () => {
  it('refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      for (const call of ["site_health_weights_json()", "site_health_scores(NULL::int[], NULL::int, NULL::text, NULL::text, NULL::int, NULL::int)", "site_health_detail(gen_random_uuid(), NULL::int[])"]) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/no signed-in actor/);
      }
    } finally {
      await bare.end();
    }
  });
});
