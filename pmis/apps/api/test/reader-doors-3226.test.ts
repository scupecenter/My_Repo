import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

// Reader doors of 7271_warehouse_item_bins: a session with no signed-in actor, no signed job and no trigger is refused.
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('reader doors (7271_warehouse_item_bins.sql)', () => {
  it('wh_bins_settings_json: pmis_app without a signed-in actor is refused', async () => {
    await db.query('SET ROLE pmis_app');
    try {
      await expect(db.query(`SELECT wh_bins_settings_json()`)).rejects.toThrow(/no signed-in actor/);
    } finally {
      await db.query('RESET ROLE');
    }
  });

  it('warehouse_item_bins_list: pmis_app without a signed-in actor is refused', async () => {
    await db.query('SET ROLE pmis_app');
    try {
      await expect(db.query(`SELECT warehouse_item_bins_list(NULL::uuid, NULL::uuid)`)).rejects.toThrow(/no signed-in actor/);
    } finally {
      await db.query('RESET ROLE');
    }
  });
});
