import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

describe('dash_throughput door (no signed-in actor)', () => {
  it('refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      for (const call of ["dash_throughput(NULL::date,NULL::integer,NULL::text,NULL::text,NULL::text,NULL::boolean,NULL::text,NULL::integer)"]) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/no signed-in actor/);
      }
    } finally {
      await bare.end();
    }
  });
});
