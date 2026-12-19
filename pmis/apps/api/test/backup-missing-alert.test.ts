import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 0240: the alert `backup_missing` (no successful backup in the last 24 hours). The System Log is shared with other suites, so the checks follow the state they read. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

const recent = async (): Promise<boolean> => (await db.query(
  `SELECT EXISTS (SELECT 1 FROM system_log l WHERE l.source = 'backup' AND l.level = 'info' AND l.context ->> 'script' = 'db-backup' AND l.context ->> 'event' = 'backup_ok'
     AND l.context ->> 'type' IN ('full', 'diff') AND l.at > clock_timestamp() - interval '24 hours') AS r`)).rows[0].r as boolean;
const today = async (): Promise<string> => (await db.query(`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS d`)).rows[0].d as string;
const alerts = async (): Promise<number> => (await db.query(`SELECT count(*)::int AS n FROM security_alerts WHERE rule = 'backup_missing' AND dedup_key = $1`, [`backup_missing:${await today()}`])).rows[0].n as number;

describe('backup_missing_check()', () => {
  it('has a default severity of high and the rule is accepted by the table', async () => {
    const r = await db.query(`SELECT sec_rule_default_severities() ->> 'backup_missing' AS s`);
    expect(r.rows[0].s).toBe('high');
  });

  it('raises at most one alert a day while the last success is older than 24 hours, and none when a backup is recent', async () => {
    const had = await recent();
    const first = (await db.query(`SELECT backup_missing_check() AS n`)).rows[0].n as number;
    if (had) {
      expect(first).toBe(0);
    } else {
      expect(first === 1 || (await alerts()) === 1).toBe(true);
      expect((await db.query(`SELECT backup_missing_check() AS n`)).rows[0].n).toBe(0);
      expect(await alerts()).toBe(1);
      const row = (await db.query(`SELECT severity, title FROM security_alerts WHERE rule = 'backup_missing' AND dedup_key = $1`, [`backup_missing:${await today()}`])).rows[0];
      expect(row.title).toMatch(/backup/i);
      expect(['high', 'critical', 'medium', 'low', 'info']).toContain(row.severity);
    }
    await db.query(`INSERT INTO system_log (at, level, source, message, context) VALUES (now(), 'info', 'backup', 'Database backup completed',
      '{"script":"db-backup","event":"backup_ok","mode":"full","type":"full","repos":"1","stanza":"sham"}'::jsonb)`);
    expect((await db.query(`SELECT backup_missing_check() AS n`)).rows[0].n).toBe(0);
  });
  it('sees a successful Settings activation backup through the one last-success source (12422)', async () => {
    const before = (await db.query(`SELECT value FROM settings WHERE key = 'backup.activation'`)).rows[0]?.value as unknown;
    try {
      const at = new Date(Date.now() + 60_000).toISOString();
      await db.query(
        `INSERT INTO settings (key, value, description, updated_at)
         VALUES ('backup.activation', $1::jsonb, 'test', now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [JSON.stringify({ enabled: true, destination: 'local', last_run: { ok: true, at, destination: 'local', location: '/tmp/backup-test.dump', size_bytes: 123, checksum: 'a'.repeat(64) } })]);
      const last = (await db.query(`SELECT backup_last_success() AS j`)).rows[0].j as { source: string; mode: string; type: string; repos: string };
      expect(last.source).toBe('settings');
      expect(last.mode).toBe('settings');
      expect(last.type).toBe('dump');
      expect(last.repos).toBe('local');
      // The alert reads the same source: a fresh Settings backup silences it.
      expect((await db.query(`SELECT backup_missing_check() AS n`)).rows[0].n).toBe(0);
    } finally {
      if (before === undefined) {
        await db.query(`DELETE FROM settings WHERE key = 'backup.activation'`);
      } else {
        await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'backup.activation'`, [JSON.stringify(before)]);
      }
    }
  });
  it('does not count a Settings run without its proof (checksum, size above zero, destination)', async () => {
    const before = (await db.query(`SELECT value FROM settings WHERE key = 'backup.activation'`)).rows[0]?.value as unknown;
    try {
      const at = new Date(Date.now() + 120_000).toISOString();
      for (const last_run of [
        { ok: true, at, destination: 'local', location: '/tmp/backup-test.dump', size_bytes: 123 },
        { ok: true, at, destination: 'local', location: '/tmp/backup-test.dump', size_bytes: 0, checksum: 'a'.repeat(64) },
        { ok: true, at, size_bytes: 123, checksum: 'a'.repeat(64) },
      ]) {
        await db.query(
          `INSERT INTO settings (key, value, description, updated_at)
           VALUES ('backup.activation', $1::jsonb, 'test', now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
          [JSON.stringify({ enabled: true, destination: 'local', last_run })]);
        const last = (await db.query(`SELECT backup_last_success() AS j`)).rows[0].j as { source: string } | null;
        expect(last?.source).not.toBe('settings');
      }
    } finally {
      if (before === undefined) {
        await db.query(`DELETE FROM settings WHERE key = 'backup.activation'`);
      } else {
        await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'backup.activation'`, [JSON.stringify(before)]);
      }
    }
  });

});
