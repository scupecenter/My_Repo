import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { grantProfile, loggedIn, makeUser, startApp, superDb, Api } from './helpers';

/** Migration 0561 (contract 0.15.402): share links for the unified dashboard view. */
let app: NestExpressApplication;
let db: Pg;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

/** A signed-in person with dashboard view. */
async function person(grants: [string, string][] = [['dashboard', 'view'], ['sites', 'view']]): Promise<Api> {
  const u = await makeUser(db, { assigned: false });
  await grantProfile(db, u.id, grants);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
  return loggedIn(app, u);
}

const params = { view: 'pmo', ref_date: '2026-11-27', region_id: '3', stream: 'UNIFIED' };

describe('dashboard share links (0561)', () => {
  it('create → list → resolve returns the stored parameters, audited', async () => {
    const api = await person();
    expect((await api.call('post', '/dashboard/share-links', {})).status).toBe(422);
    expect((await api.call('post', '/dashboard/share-links', { params })).status).toBe(422);

    const res = await api.call('post', '/dashboard/share-links', { params, reason: 'weekly report', days: 7 });
    expect(res.status).toBe(201);
    const link = res.body as Record<string, unknown>;
    expect(link.path).toBe(`/dashboard/shared/${link.token}`);
    expect(link.expires_at).not.toBeNull();
    expect((link.params as Record<string, unknown>).stream).toBe('UNIFIED');

    const list = await api.call('get', '/dashboard/share-links');
    expect((list.body.items as unknown[]).some((l) => (l as Record<string, unknown>).id === link.id)).toBe(true);

    const r = await api.call('get', `/dashboard/shared/${link.token}`);
    expect(r.status).toBe(200);
    expect(r.body.params).toEqual(params);
    expect(typeof r.body.created_by).toBe('string');

    const audit = await db.query(
      `SELECT action FROM audit_log WHERE entity_type = 'dashboard_share_link' AND entity_id = $1 ORDER BY id`,
      [link.id],
    );
    expect(audit.rows.map((x) => x.action)).toEqual(['dashboard_share_created', 'dashboard_share_opened']);
  });

  it('the admin lock "block public sharing" refuses a new link and a lifted lock allows it again', async () => {
    const api = await person();
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{block_public_sharing}', 'true') WHERE key = 'security.locks'`);
    try {
      const res = await api.call('post', '/dashboard/share-links', { params, reason: 'locked' });
      expect(res.status).toBe(403);
      expect(res.body.errors[0].code).toBe('sharing_locked');
    } finally {
      await db.query(`UPDATE settings SET value = jsonb_set(value, '{block_public_sharing}', 'false') WHERE key = 'security.locks'`);
    }
    expect((await api.call('post', '/dashboard/share-links', { params, reason: 'unlocked' })).status).toBe(201);
  });

  it('a link grants nothing by itself: the envelope opens for any signed-in user, the data stays the opener\'s own', async () => {
    const owner = await person();
    const res = await owner.call('post', '/dashboard/share-links', { params, reason: 'gate check' });
    expect(res.status).toBe(201);
    const token = (res.body as Record<string, unknown>).token as string;

    // a colleague without dashboard.view can open the envelope, but the dashboard itself still refuses them
    const other = await person([['sites', 'view']]);
    expect((await other.call('get', `/dashboard/shared/${token}`)).status).toBe(200);
    expect((await other.call('get', '/dashboard?view=pmo')).status).toBe(403);

    // and a link never crosses into another person's list
    const otherList = await other.call('get', '/dashboard/share-links');
    expect((otherList.body.items as unknown[]).some((l) => (l as Record<string, unknown>).token === token)).toBe(false);
  });

  it('creating or opening without a session is refused', async () => {
    const res = await request(app.getHttpServer()).post('/api/v1/dashboard/share-links').send({ params, reason: 'anon' });
    expect(res.status).toBe(401);
    const open = await request(app.getHttpServer()).get(`/api/v1/dashboard/shared/${'x'.repeat(32)}`);
    expect([401, 404]).toContain(open.status);
  });

  it('revoke closes the link with gone, and a double revoke is a conflict', async () => {
    const api = await person();
    const res = await api.call('post', '/dashboard/share-links', { params, reason: 'revoke me' });
    const link = res.body as Record<string, unknown>;

    const gone = await api.call('post', `/dashboard/share-links/${link.id}/revoke`, { reason: 'no longer needed' });
    expect(gone.status).toBe(200);
    expect((gone.body as Record<string, unknown>).revoked).toBe(true);

    const again = await api.call('post', `/dashboard/share-links/${link.id}/revoke`, { reason: 'no longer needed' });
    expect(again.status).toBe(409);

    const open = await api.call('get', `/dashboard/shared/${link.token}`);
    expect(open.status).toBe(410);
    expect(open.body.code ?? open.body.type).toMatch(/gone/);

    const mine = await api.call('get', '/dashboard/share-links');
    const row = (mine.body.items as Record<string, unknown>[]).find((l) => l.id === link.id);
    expect(row?.revoked_at).not.toBeNull();
  });

  it('an expired link opens as gone; a bogus token is a plain not_found', async () => {
    const api = await person();
    const res = await api.call('post', '/dashboard/share-links', { params, reason: 'expiry', days: 1 });
    const token = (res.body as Record<string, unknown>).token as string;
    await db.query("UPDATE dashboard_share_links SET expires_at = now() - interval '1 hour' WHERE token_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')", [token]);
    expect((await api.call('get', `/dashboard/shared/${token}`)).status).toBe(410);

    const bogus = await api.call('get', `/dashboard/shared/${'x'.repeat(32)}`);
    expect(bogus.status).toBe(404);
  });
});

describe('dashboard share links: row-level security (1120)', () => {
  it('the app role reads a link only by its exact token; the doors and the list still work', async () => {
    const api = await person();
    const res = await api.call('post', '/dashboard/share-links', { params, reason: 'rls probe', days: 7 });
    expect(res.status).toBe(201);
    const link = res.body as Record<string, unknown>;
    const token = link.token as string;

    expect((await db.query("SELECT relrowsecurity FROM pg_class WHERE relname = 'dashboard_share_links'")).rows[0].relrowsecurity).toBe(true);

    // as the app role: no row without the token, the row with it, nothing for another token
    await db.query('SET ROLE sham_app');
    try {
      expect((await db.query('SELECT count(*)::int AS n FROM dashboard_share_links')).rows[0].n).toBe(0);
      await db.query("SELECT set_config('app.dashboard_share_token_hash', encode(sha256(convert_to($1, 'UTF8')), 'hex'), false)", [token]);
      const one = await db.query('SELECT id, token_hash FROM dashboard_share_links');
      expect(one.rows).toHaveLength(1);
      expect(one.rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(one.rows[0].token_hash).not.toBe(token);
      await db.query("SELECT set_config('app.dashboard_share_token_hash', $1, false)", ['0'.repeat(64)]);
      expect((await db.query('SELECT count(*)::int AS n FROM dashboard_share_links')).rows[0].n).toBe(0);
      await db.query("SELECT set_config('app.dashboard_share_token_hash', '', false)");
      expect((await db.query('SELECT count(*)::int AS n FROM dashboard_share_links')).rows[0].n).toBe(0);
    } finally {
      await db.query('RESET ROLE');
      await db.query("SELECT set_config('app.dashboard_share_token_hash', '', false)");
    }

    // the list (a definer door now) shows the caller's link without the token; the link still opens
    const mine = await api.call('get', '/dashboard/share-links');
    expect(mine.status).toBe(200);
    const row = (mine.body.items as Record<string, unknown>[]).find((l) => l.id === link.id);
    expect(row).toBeDefined();
    expect(row).not.toHaveProperty('token');
    expect(row?.mine).toBe(true);
    const open = await api.call('get', `/dashboard/shared/${token}`);
    expect(open.status).toBe(200);

    // another person does not see it in the list
    const other = await person();
    const theirs = await other.call('get', '/dashboard/share-links');
    expect((theirs.body.items as Record<string, unknown>[]).some((l) => l.id === link.id)).toBe(false);
  });
});

describe('public share links (999686, item 179)', () => {
  const setShare = async (key: string, value: string) =>
    db.query(`UPDATE settings SET value = $2::jsonb WHERE key = $1`, [key, value]);
  // A public snapshot is taken from the real GET /dashboard query, so its params must be
  // dashboard query codes (the internal envelope example above, view/stream, is not one).
  const publicLink = async (api: Api, extra: Record<string, unknown> = {}) =>
    api.call('post', '/dashboard/share-links', {
      params: { ref_date: '2026-11-27', region_id: '3' },
      reason: 'public snapshot', is_public: true, target_kind: 'dashboard', days: 7, ...extra,
    });

  it('public is off by default and dashboard-only until an admin enables it', async () => {
    const api = await person();
    const settings = await api.call('get', '/dashboard/share-links/settings');
    expect(settings.status).toBe(200);
    expect(settings.body.public_enabled).toBe(false);
    expect(settings.body.allowed_targets).toEqual(['dashboard']);
    expect(settings.body.max_ttl_days).toBe(30);
    expect(settings.body.allow_contacts).toBe(false);
    expect((await publicLink(api)).status).toBe(403);
  });

  it('enabled public link serves a scrubbed snapshot with noindex/strict headers; hash only in the table', async () => {
    const api = await person();
    await setShare('share_links.public_enabled', 'true');
    try {
      const res = await publicLink(api);
      expect(res.status).toBe(201);
      const token = res.body.token as string;
      expect(token.length).toBeGreaterThanOrEqual(43); // 256-bit base64url
      const row = await db.query('SELECT token_hash, is_public, snapshot FROM dashboard_share_links WHERE id = $1', [res.body.id]);
      expect(row.rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(row.rows[0])).not.toContain(token);
      expect(row.rows[0].is_public).toBe(true);

      const open = await request(app.getHttpServer()).get(`/api/v1/public/share/${token}`);
      expect(open.status).toBe(200);
      expect(open.headers['x-robots-tag']).toContain('noindex');
      expect(open.headers['x-frame-options']).toBe('DENY');
      expect(open.headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(open.text).toContain('noindex, nofollow');
      // the scrubbed snapshot itself (the page CSS legitimately contains "margin")
      const snapshotText = open.text.match(/<pre>([\s\S]*?)<\/pre>/)?.[1] ?? '';
      expect(snapshotText).not.toBe('');
      expect(snapshotText).not.toMatch(/price|cost|custody|margin|contact|email|phone/i);

      // a swapped target/project never crosses: 404, and no snapshot leaks
      const swapped = await request(app.getHttpServer()).get(`/api/v1/public/share/${token}?target_kind=report&target_id=invoices_overview`);
      expect(swapped.status).toBe(404);
      const guessed = await request(app.getHttpServer()).get(`/api/v1/public/share/${'A'.repeat(43)}`);
      expect(guessed.status).toBe(404);

      const audit = await db.query(
        `SELECT action, after FROM audit_log WHERE entity_type = 'dashboard_share_link' AND entity_id = $1 ORDER BY id`, [res.body.id]);
      expect(audit.rows.map((x) => x.action)).toContain('share_link_viewed');
      expect(JSON.stringify(audit.rows)).not.toContain(token);
    } finally {
      await setShare('share_links.public_enabled', 'false');
    }
  });

  it('expired and revoked public links answer 410; kill switch answers 403; rate limit answers 429', async () => {
    const api = await person();
    await setShare('share_links.public_enabled', 'true');
    try {
      const a = await publicLink(api);
      await db.query("UPDATE dashboard_share_links SET expires_at = now() - interval '1 hour' WHERE id = $1", [a.body.id]);
      expect((await request(app.getHttpServer()).get(`/api/v1/public/share/${a.body.token}`)).status).toBe(410);

      const b = await publicLink(api);
      await api.call('post', `/dashboard/share-links/${b.body.id}/revoke`, { reason: 'close it' });
      expect((await request(app.getHttpServer()).get(`/api/v1/public/share/${b.body.token}`)).status).toBe(410);

      const c = await publicLink(api, { rate_limit_per_min: 1 });
      expect((await request(app.getHttpServer()).get(`/api/v1/public/share/${c.body.token}`)).status).toBe(200);
      expect((await request(app.getHttpServer()).get(`/api/v1/public/share/${c.body.token}`)).status).toBe(429);

      const d = await publicLink(api);
      await setShare('share_links.kill_switch', 'true');
      try {
        expect((await request(app.getHttpServer()).get(`/api/v1/public/share/${d.body.token}`)).status).toBe(403);
      } finally {
        await setShare('share_links.kill_switch', 'false');
      }
      expect((await request(app.getHttpServer()).get(`/api/v1/public/share/${d.body.token}`)).status).toBe(200);
    } finally {
      await setShare('share_links.public_enabled', 'false');
    }
  });

  it('a sensitive public link requires a passcode and opens only with it', async () => {
    const api = await person();
    await setShare('share_links.public_enabled', 'true');
    try {
      expect((await publicLink(api, { sensitive: true })).status).toBe(422);
      const res = await publicLink(api, { sensitive: true, passcode: 'correct horse' });
      expect(res.status).toBe(201);
      const noPass = await request(app.getHttpServer()).get(`/api/v1/public/share/${res.body.token}`);
      expect(noPass.status).toBe(401);
      const wrong = await request(app.getHttpServer()).post(`/api/v1/public/share/${res.body.token}`).send({ passcode: 'wrong' });
      expect(wrong.status).toBe(401);
      const ok = await request(app.getHttpServer()).post(`/api/v1/public/share/${res.body.token}`).send({ passcode: 'correct horse' });
      expect(ok.status).toBe(200);
      const row = await db.query('SELECT passcode_hash FROM dashboard_share_links WHERE id = $1', [res.body.id]);
      expect(row.rows[0].passcode_hash).toMatch(/^scrypt\$/);
      expect(row.rows[0].passcode_hash).not.toContain('correct horse');
    } finally {
      await setShare('share_links.public_enabled', 'false');
    }
  });

  it('a new passcode must be strong: 12+ characters, two kinds (999688)', async () => {
    const api = await person();
    await setShare('share_links.public_enabled', 'true');
    try {
      // The old 4-character minimum and other weak shapes are refused at creation.
      expect((await publicLink(api, { sensitive: true, passcode: '1234' })).status).toBe(422);
      expect((await publicLink(api, { sensitive: true, passcode: 'short12345' })).status).toBe(422);
      expect((await publicLink(api, { sensitive: true, passcode: 'abcdefghijkl' })).status).toBe(422);
      expect((await publicLink(api, { sensitive: true, passcode: 'aaaaaaaaaaaa' })).status).toBe(422);
      const res = await publicLink(api, { sensitive: true, passcode: 'correct horse 9' });
      expect(res.status).toBe(201);
      const ok = await request(app.getHttpServer())
        .post(`/api/v1/public/share/${res.body.token}`).send({ passcode: 'correct horse 9' });
      expect(ok.status).toBe(200);
    } finally {
      await setShare('share_links.public_enabled', 'false');
    }
  });

  it('rate limit: rotating IP does not reset it; every IP window is kept (999688)', async () => {
    const api = await person();
    await setShare('share_links.public_enabled', 'true');
    try {
      const res = await publicLink(api, { rate_limit_per_min: 1 });
      expect(res.status).toBe(201);
      const row = await db.query(
        'SELECT token_hash FROM dashboard_share_links WHERE id = $1', [res.body.id]);
      const peek = async (ipHash: string) =>
        (await db.query(
          `SELECT share_link_public_check($1, '203.0.113.0', $2, 'rate-test', NULL, false) AS r`,
          [row.rows[0].token_hash, ipHash],
        )).rows[0].r as { status: string };

      // Per-IP window: the same IP is limited at 1/min.
      expect((await peek('ip-a')).status).toBe('ok');
      expect((await peek('ip-a')).status).toBe('rate_limited');
      // Rotating IP gets the whole-link budget (10x), not a fresh counter:
      // 2 attempts are already on the link window, so 8 more distinct IPs
      // pass and the next one is refused by the link window alone.
      for (const ip of ['ip-b', 'ip-c', 'ip-d', 'ip-e', 'ip-f', 'ip-g', 'ip-h', 'ip-i']) {
        expect((await peek(ip)).status).toBe('ok');
      }
      expect((await peek('ip-j')).status).toBe('rate_limited');
      expect((await peek('ip-k')).status).toBe('rate_limited');

      // rate_state v2 preserves every IP window instead of replacing it.
      const state = (await db.query(
        'SELECT rate_state FROM dashboard_share_links WHERE id = $1', [res.body.id],
      )).rows[0].rate_state as { v: number; link: number[]; ips: Record<string, number[]> };
      expect(state.v).toBe(2);
      expect(Object.keys(state.ips)).toEqual(
        expect.arrayContaining(['ip-a', 'ip-b', 'ip-i', 'ip-j']));
      expect(state.ips['ip-a']).toHaveLength(1); // trimmed to the per-IP limit
      expect(state.link).toHaveLength(10); // trimmed to the whole-link limit
    } finally {
      await setShare('share_links.public_enabled', 'false');
    }
  });
});
