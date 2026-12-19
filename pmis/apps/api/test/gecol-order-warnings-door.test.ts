import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

describe('gecol-order-warnings-door door (no signed-in actor)', () => {
  it('refuses a session with no signed-in actor and no job context', async () => {
    const bare = await superDb();
    try {
      for (const call of ["gecol_order_warnings(NULL::jsonb)"]) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/sign in or job context required/);
      }
    } finally {
      await bare.end();
    }
  });
});
