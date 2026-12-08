import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

describe('settings-reference-health-door door (no signed-in actor)', () => {
  it('refuses a session with no signed-in actor and no job context', async () => {
    const bare = await superDb();
    try {
      for (const call of ["settings_reference_health()"]) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/sign in or job context required/);
      }
    } finally {
      await bare.end();
    }
  });
});
