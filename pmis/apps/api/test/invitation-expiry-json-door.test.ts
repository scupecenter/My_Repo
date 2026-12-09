import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

describe('invitation_expiry_json door (sign in or job context required)', () => {
  it('refuses a session with sign in or job context required', async () => {
    const bare = await superDb();
    try {
      for (const call of ["invitation_expiry_json()"]) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/sign in or job context required/);
      }
    } finally {
      await bare.end();
    }
  });
});
