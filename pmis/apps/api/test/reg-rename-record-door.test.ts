import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

describe('reg_rename_record door (no signed-in actor)', () => {
  it('refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      for (const call of ["reg_rename_record(gen_random_uuid(), 1, 'X', 'r')"]) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/no signed-in actor/);
      }
    } finally {
      await bare.end();
    }
  });
});
