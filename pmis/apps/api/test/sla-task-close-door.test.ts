import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

describe('sla_task_close door (no actor, no job context)', () => {
  it('refuses a session with no signed-in actor and no signed job', async () => {
    const bare = await superDb();
    try {
      await expect(bare.query(`SELECT sla_task_close(gen_random_uuid())`)).rejects.toThrow(/sign in or job context required/);
    } finally {
      await bare.end();
    }
  });
});
