import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

describe('notify-admins door (no signed-in actor)', () => {
  it('refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      await expect(bare.query(`SELECT notify_admins('x', 'y', NULL::uuid, 't')`)).rejects.toThrow(/sign in or actor required/);
    } finally {
      await bare.end();
    }
  });
});
