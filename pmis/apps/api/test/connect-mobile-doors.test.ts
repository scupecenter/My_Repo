import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

// Connect Mobile (9732): the settings doors refuse a session with no signed-in actor, like every guarded setting.
describe('connect mobile doors (no signed-in actor)', () => {
  it('refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      for (const call of ['mobile_features()', 'mobile_open()', 'mobile_features_state()', "admin_set_mobile_features('{\"enabled\":true}'::jsonb, 'test reason')", "admin_set_mobile_features('{\"settings\":{\"enabled\":true,\"killSwitch\":true}}'::jsonb, 'test reason')"]) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/no signed-in actor/);
      }
    } finally {
      await bare.end();
    }
  });
});
