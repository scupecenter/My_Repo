import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROVIDER_URL_PATHS, providerUrl, providerUrls, resolvePublicOrigin } from '../src/integrations/public-url';

/** CON-05: server-built /api/v1 provider URLs; callbacks need code+state only. */
describe('CON-05 OAuth public URL', () => {
  it('settings public URL wins over environment, trailing slash trimmed', () => {
    expect(resolvePublicOrigin('https://app.example/', 'https://env.example'))
      .toBe('https://app.example');
    expect(resolvePublicOrigin('', 'https://env.example/')).toBe('https://env.example');
    expect(resolvePublicOrigin(null, undefined)).toBeNull();
    expect(resolvePublicOrigin('http://insecure.example', null)).toBeNull();
  });

  it('every displayed URL is under /api/v1 and resolves to a declared route path', () => {
    const urls = providerUrls('https://app.example');
    for (const kind of ['teams', 'jira', 'slack', 'zoom', 'google_meet', 'm365', 'esign']) {
      expect(urls[kind], kind).toBeDefined();
      for (const url of Object.values(urls[kind]!)) {
        expect(url).toMatch(/^https:\/\/app\.example\/api\/v1\//);
      }
    }
    expect(providerUrl('https://app.example', 'zoom', 'webhook'))
      .toBe('https://app.example/api/v1/integrations/zoom/webhook');
    expect(providerUrl('https://app.example', 'zoom', 'oauth_callback'))
      .toBe('https://app.example/api/v1/integrations/zoom/oauth/callback');
    expect(providerUrl(null, 'zoom', 'webhook')).toBeNull();
    // Route contract: each path maps to a real controller route segment.
    const controllers = [
      readFileSync(join(__dirname, '..', 'src', 'integrations', 'external-integrations.controller.ts'), 'utf8'),
      readFileSync(join(__dirname, '..', 'src', 'settings', 'm365-files-settings.controller.ts'), 'utf8'),
    ].join('\n');
    for (const paths of Object.values(PROVIDER_URL_PATHS)) {
      for (const path of Object.values(paths)) {
        const segment = path.replace('/api/v1/', '').split('/').slice(0, 2).join('/');
        expect(controllers, path).toContain(segment.split('/')[1] === 'esign' ? 'integrations/esign' : segment.replace('settings/integrations', 'settings/integrations'));
      }
    }
  });

  it('callbacks accept code+state only and read redirect_uri from the state row', () => {
    const svc = readFileSync(join(__dirname, '..', 'src', 'integrations',
      'external-integrations.service.ts'), 'utf8');
    expect(svc).not.toContain('query.redirect_uri');
    expect(svc).not.toContain('code, state and redirect_uri are required');
    expect(svc).toContain('zoom_oauth_state_consume');
    expect(svc).toContain('google_meet_oauth_state_consume');
    expect(svc).toContain('consumed.redirect_uri');
    const web = readFileSync(join(__dirname, '..', '..', 'web', 'src', 'pages', 'settings',
      'ExternalIntegrations.tsx'), 'utf8');
    expect(web).not.toContain('/api/integrations/');
    expect(web).toContain('useProviderUrls');
    const ctrl = readFileSync(join(__dirname, '..', 'src', 'settings',
      'external-settings.controller.ts'), 'utf8');
    expect(ctrl).not.toContain("provider-urls");
    expect(svc).toContain('provider_urls: await this.providerUrls()');
  });

  it('state migration stores redirect_uri for Zoom and Meet, mirror identical', () => {
    const root = join(__dirname, '..', '..', '..');
    const migration = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
      '202701011201_con05_oauth_state_redirect', 'migration.sql'), 'utf8');
    const mirror = readFileSync(join(root, 'db', 'sql',
      '202701011201_con05_oauth_state_redirect.sql'), 'utf8');
    expect(mirror).toBe(migration);
    expect(migration).toContain('google_meet_oauth_states');
    expect(migration).toContain('SECURITY DEFINER');
    expect(migration).toContain('FORCE ROW LEVEL SECURITY');
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  // A refused door aborts the transaction: RESET ROLE inside asApp's finally
  // would then fail with 'current transaction is aborted' and mask the real
  // refusal. Capture the error, roll back to the savepoint (which restores a
  // usable transaction while keeping the sham_app role set before it), and
  // only then reset the role and assert on the original error.
  await execDb.query('SET LOCAL ROLE sham_app');
  await execDb.query('SAVEPOINT exec_refused');
  let error: unknown;
  try { await run(); } catch (e) { error = e; }
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
  await execDb.query('RELEASE SAVEPOINT exec_refused');
  await execDb.query('RESET ROLE');
  expect(error, 'expected the door to refuse').toBeInstanceOf(Error);
  expect((error as Error).message).toMatch(re);
}
describe('CON-05 execution proof as sham_app', () => {
  it('oauth state create+consume single-use with stored redirect, as sham_app', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const hash = 'a'.repeat(64);
      const created = await asApp(async () => (await execDb.query(
        `SELECT public.google_meet_oauth_state_create($1, 'con05 exec test', 'https://example.com/callback') AS j`, [hash])).rows[0].j);
      expect(created.ok).toBe(true);
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.google_meet_oauth_states WHERE state_hash = $1`, [hash])).rows[0].n);
      expect(direct).toBe(0);
      const consumed = await asApp(async () => (await execDb.query(
        `SELECT public.google_meet_oauth_state_consume($1) AS j`, [hash])).rows[0].j);
      expect(consumed.redirect_uri).toBe('https://example.com/callback');
      await expectRefused(() => execDb.query(
        `SELECT public.google_meet_oauth_state_consume($1)`, [hash]), /unknown|used|expired|validation/i);
      await expectRefused(() => execDb.query(
        `SELECT public.google_meet_oauth_state_create($1, 'con05 bad redirect', 'http://insecure.example/cb')`, ['b'.repeat(64)]), /redirect|validation/i);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.google_meet_oauth_state_create($1, 'con05 anon', 'https://example.com/cb')`, ['c'.repeat(64)]), /admin|actor|privilege|permission|not_found/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
