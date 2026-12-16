import { Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';

export type IntegrationKey = 'smtp' | 'web_push' | 'jobs';

/**
 * The admin switches of Settings, Integrations (migration 8030), as the mail worker, the push sender and the job runner read them. There is no signed-in person there, so this reads
 * integration_switch_allowed(key). An answer is kept for 30 seconds. Switches are OFF by default and a switch that cannot be read counts as OFF: nothing runs until an admin turns it on in Settings
 * (the server configuration still decides on top).
 * Off only HOLDS the integration (nothing is sent, nothing is claimed); it never deletes a queued mail, push or job.
 */
@Injectable()
export class IntegrationGateService {
  private readonly seen = new Map<IntegrationKey, { at: number; on: boolean }>();
  constructor(private readonly db: DbService) {}

  async allowed(key: IntegrationKey): Promise<boolean> {
    const hit = this.seen.get(key);
    const now = Date.now();
    if (hit && now - hit.at < 30_000) return hit.on;
    let on = false;
    try {
      // The read carries the signed job context integration_gate (no person is signed in here); the database refuses it without that context.
      const r = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('integration_gate'));
        return tx.$queryRaw<{ on: boolean }[]>`SELECT integration_switch_allowed(${key}) AS "on"`;
      });
      on = r[0]?.on === true;
    } catch {
      on = false;
    }
    this.seen.set(key, { at: now, on });
    return on;
  }
}
