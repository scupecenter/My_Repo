import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

describe('bi_feed_audit_read door (no signed-in actor)', () => {
  it('refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      for (const call of ["bi_feed_audit_read('datasets', 1, 1, NULL)"]) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/no signed-in actor/);
      }
    } finally {
      await bare.end();
    }
  });
});
