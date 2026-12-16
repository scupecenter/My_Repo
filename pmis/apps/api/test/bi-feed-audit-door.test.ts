import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

describe('bi_feed_audit_read door (no signed-in actor)', () => {
  it('refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      await expect(bare.query(`SELECT bi_feed_audit_read('sites', 1, 1, NULL)`)).rejects.toThrow(/no signed-in actor/);
    } finally {
      await bare.end();
    }
  });
});
