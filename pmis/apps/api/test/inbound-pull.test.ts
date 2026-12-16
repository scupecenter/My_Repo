import type { Client as PgClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beginAs, makeAdmin, superDb } from './helpers';
import { pullJsonBody, PULL_MAX_BODY_BYTES } from '../src/integrations/inbound.service';

/**
 * Migration 9433 (REG-PROP-6, inbound pull). A source pulls on an interval only while on and with a URL; the save door validates,
 * audits and never returns the token; due selection respects the interval and the mark; off by default. Everything runs in a
 * rolled-back transaction.
 */
let db: PgClient;
let adminId: string;
type J = Record<string, any>;

beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('inbound pull (migration 9433)', () => {
  it('is off by default, saves a validated and audited pull, and the due selection respects the interval and the mark', async () => {
    const reg = (await db.query(`SELECT register_key FROM register_definitions WHERE record_types = ARRAY[]::text[] AND NOT site_scoped ORDER BY register_key LIMIT 1`)).rows[0] as { register_key: string };
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    const sid = randomUUID();
    // the pull doors answer only the signed inbound job context; the admin session is restored after each call
    const job = async (q: string, a: unknown[] = []) => { await beginAs(db, null, { via: 'job', jobName: 'inbound_receive' }); try { return await db.query(q, a); } finally { await beginAs(db, adminId); } };
    await db.query(`SELECT admin_save_inbound_source($1::uuid, 'pull-src', 'Pull source', $2, NULL, NULL, '[]'::jsonb, false, true, 200, 60, '{}'::text[], 'Add the test source', NULL) AS j`, [sid, reg.register_key]);

    // off by default: no URL, so never due
    expect(((await job(`SELECT count(*)::int AS n FROM inbound_pull_due(10)`)).rows[0].n)).toBe(0);

    // validation: https only, a reason, an existing source
    const save = (url: string | null, interval = 60, token: string | null = null, reason = 'Set the pull') =>
      db.query(`SELECT admin_save_inbound_pull($1::uuid, $2::text, $3::int, $4::text, $5) AS j`, [sid, url, interval, token, reason]);
    await fails(() => save('http://insecure.example.com/feed'), /./);
    await fails(() => save('not a url'), /./);
    await fails(() => save('https://erp.example.com/feed', 60, null, 'x'), /./);
    await fails(() => db.query(`SELECT admin_save_inbound_pull($1::uuid, 'https://erp.example.com/feed', 60, NULL, 'Set the pull')`, [randomUUID()]), /./);

    const saved = await save('https://erp.example.com/feed', 30, 'v1:encrypted-token');
    const src = ((saved.rows[0].j as J).sources as J[]).find((x) => x.id === sid)!;
    expect(src).toMatchObject({ pull_url: 'https://erp.example.com/feed', pull_interval_min: 30, pull_token: true });
    expect(JSON.stringify(src)).not.toContain('v1:encrypted-token');
    const audit = (await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'inbound_pull_save' AND entity_id = $1::text`, [sid])).rows[0].n;
    expect(audit).toBeGreaterThan(0);

    // still not due while the source is off; due once enabled
    expect(((await job(`SELECT count(*)::int AS n FROM inbound_pull_due(10)`)).rows[0].n)).toBe(0);
    await db.query(`UPDATE inbound_sources SET enabled = true WHERE id = $1`, [sid]);
    const due = (await job(`SELECT source_id::text, url, token_enc FROM inbound_pull_due(10)`)).rows;
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ source_id: sid, url: 'https://erp.example.com/feed', token_enc: 'v1:encrypted-token' });

    // the mark throttles to the interval
    await fails(() => db.query(`SELECT inbound_pull_mark($1::uuid)`, [sid]), /job only/);
    await fails(() => db.query(`SELECT * FROM inbound_pull_due(10)`), /job only/);
    await job(`SELECT inbound_pull_mark($1::uuid)`, [sid]);
    expect(((await job(`SELECT count(*)::int AS n FROM inbound_pull_due(10)`)).rows[0].n)).toBe(0);
    await db.query(`UPDATE inbound_sources SET pull_last_at = now() - interval '31 minutes' WHERE id = $1`, [sid]);
    expect(((await job(`SELECT count(*)::int AS n FROM inbound_pull_due(10)`)).rows[0].n)).toBe(1);

    // clearing the URL switches the pull off and resets the clock; the token can be cleared
    await save(null);
    const cleared = (await db.query(`SELECT pull_url, pull_last_at, pull_token_enc FROM inbound_sources WHERE id = $1`, [sid])).rows[0];
    expect(cleared).toMatchObject({ pull_url: null, pull_last_at: null });
    await save('https://erp.example.com/feed', 30, 'v1:another');
    await save('https://erp.example.com/feed', 30, '');
    expect((await db.query(`SELECT pull_token_enc FROM inbound_sources WHERE id = $1`, [sid])).rows[0].pull_token_enc).toBeNull();
    await db.query('ROLLBACK');
  });

  it('refuses a private address at pull time, before the bearer token is sent (DNS rebinding after save)', async () => {
    // Literal private/loopback/metadata addresses need no DNS: the pull itself must refuse them,
    // not only the save door, so a name that rebinds after saving can never receive the token.
    for (const url of [
      'https://127.0.0.1/feed',
      'https://10.0.0.5/feed',
      'https://172.16.0.5/feed',
      'https://192.168.1.5/feed',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/feed',
      'https://[::ffff:7f00:1]/feed',
      'https://localhost/feed',
      'http://8.8.8.8/feed',
    ]) await expect(pullJsonBody(url, 'secret-token'), url).rejects.toThrow(/pull url not allowed/);
    // The pull has no unpinned request path left and caps the body at the signed-push limit.
    const src = readFileSync(join(__dirname, '..', 'src', 'integrations', 'inbound.service.ts'), 'utf8');
    expect(src).not.toMatch(/\bfetch\s*\(/);
    expect(src).toContain('resolveWebhookUrl(url)');
    expect(src).toContain('requestPinnedHttpsBody(resolved.target');
    expect(PULL_MAX_BODY_BYTES).toBe(100 * 1024);
  });
});
