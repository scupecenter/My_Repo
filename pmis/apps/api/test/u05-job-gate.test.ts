import { describe, expect, it } from 'vitest';
import type { DbService } from '../src/db/db.service';
import { jobEnabled } from '../src/jobs/job-gate';

/** U-05: the gate every loop asks. It is run against a stand-in database that answers like job_enabled(): only an explicit off stops a loop; a missing row, an empty answer or a read error never does. */
const dbWith = (answer: () => Promise<unknown>) => ({ client: { $queryRaw: answer } }) as unknown as DbService;

describe('jobEnabled (U-05 loop gate)', () => {
  it('is false only when the registry says off', async () => {
    expect(await jobEnabled(dbWith(async () => [{ on: false }]), 'mail_queue')).toBe(false);
  });
  it('is true when the registry says on', async () => {
    expect(await jobEnabled(dbWith(async () => [{ on: true }]), 'mail_queue')).toBe(true);
  });
  it('stays on for a missing code (no row) and for a null answer', async () => {
    expect(await jobEnabled(dbWith(async () => []), 'not_a_loop')).toBe(true);
    expect(await jobEnabled(dbWith(async () => [{ on: null }]), 'not_a_loop')).toBe(true);
  });
  it('stays on when the read itself fails, so a loop never stops by accident', async () => {
    expect(
      await jobEnabled(
        dbWith(async () => {
          throw new Error('connection lost');
        }),
        'web_push',
      ),
    ).toBe(true);
  });
});
