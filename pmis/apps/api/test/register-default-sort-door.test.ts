import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

describe('register_default_sort_json door (no signed-in actor)', () => {
  it('refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      for (const call of ["register_default_sort_json()"]) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/no signed-in actor/);
      }
    } finally {
      await bare.end();
    }
  });
});
