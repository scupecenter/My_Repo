import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

describe('warranty-pac-door door (no signed-in actor)', () => {
  it('refuses a session with no signed-in actor and no job context', async () => {
    const bare = await superDb();
    try {
      for (const call of ["warranty_pac_cfg()"]) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/sign in or job context required/);
      }
    } finally {
      await bare.end();
    }
  });
});
