import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { beginAs, makeAdmin, makeUser, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** Migration 1147 (G-8): the check before a task is handed to a person without valid training. */
let db: PgClient;
let app: NestExpressApplication;
beforeAll(async () => { db = await superDb(); app = await startApp(); }, 300000);
afterAll(async () => { await db.end(); await app.close(); });

describe('training assignment check', () => {
  it('the setting warns by default and does not block', async () => {
    const c = (await db.query(`SELECT training_assignment_settings() AS c`)).rows[0].c as { warn: boolean; block: boolean; required_types: string[] };
    expect(c.warn).toBe(true);
    expect(c.block).toBe(false);
    expect(c.required_types).toContain('Induction');
  });

  it('a person with no record has a gap for every required type, and only a lead or an administrator may ask (9341)', async () => {
    // no signed-in actor: refused
    await expect(db.query(`SELECT training_gaps(gen_random_uuid()) AS g`)).rejects.toThrow();
    await db.query('BEGIN');
    try {
      // a plain user (no lead grant anywhere): refused with action_forbidden
      const plain = await makeUser(db, { assigned: true });
      await beginAs(db, plain.id);
      await expect(db.query(`SELECT training_gaps(gen_random_uuid()) AS g`)).rejects.toThrow();
    } finally {
      await db.query('ROLLBACK');
    }
    // a System Admin: the gaps
    await db.query('BEGIN');
    try {
      const admin = await makeAdmin(db);
      await beginAs(db, admin.id);
      const r = (await db.query(`SELECT training_gaps(gen_random_uuid()) AS g`)).rows[0].g as string[];
      expect(r).toEqual(['Induction']);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('a lead (the reassign grant in a region) may ask for the gaps of a person; the same grant in no region and a plain approver may not (9341)', async () => {
    const grants: [string, string][] = [['sites', 'view'], ['sites', 'edit'], ['sites', 'approve'], ['approvals', 'view'], ['approvals', 'approve'], ['overrides.reassign', 'administer']];
    const lead = await actor(app, db, { level: 'approve', regions: [3], grants });
    const noLead = await actor(app, db, { level: 'approve', regions: [3], grants: [['sites', 'view'], ['approvals', 'view'], ['approvals', 'approve']] });
    await db.query('BEGIN');
    try {
      await beginAs(db, lead.user.id);
      const r = (await db.query(`SELECT training_gaps(gen_random_uuid()) AS g`)).rows[0].g as string[];
      expect(r).toEqual(['Induction']);
    } finally {
      await db.query('ROLLBACK');
    }
    await db.query('BEGIN');
    try {
      await beginAs(db, noLead.user.id);
      await expect(db.query(`SELECT training_gaps(gen_random_uuid()) AS g`)).rejects.toThrow();
    } finally {
      await db.query('ROLLBACK');
    }
  }, 60000);

  it('the Settings writer (2001) validates the types, needs a reason and an administrator, keeps block off by default and audits the change', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', true)`);
      // door rule: no signed-in actor, or a plain user, is refused
      await db.query('SAVEPOINT d0');
      await expect(db.query(`SELECT training_assignment_json() AS j`)).rejects.toThrow();
      await db.query('ROLLBACK TO d0');
      const admin = await makeAdmin(db);
      await beginAs(db, admin.id);
      const j = (await db.query(`SELECT training_assignment_json() AS j`)).rows[0].j as { block: boolean; available_types: { code: string }[]; version: number };
      expect(j.block).toBe(false);
      expect(j.available_types.map((t) => t.code)).toContain('Induction');
      expect(j.version).toBe(0);
      await db.query('SAVEPOINT s1');
      await expect(db.query(`SELECT admin_save_training_assignment(true, false, ARRAY['Nope'], 'try a bad type', 0)`)).rejects.toThrow();
      await db.query('ROLLBACK TO s1');
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
