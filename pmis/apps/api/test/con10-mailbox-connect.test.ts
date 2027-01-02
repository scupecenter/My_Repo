import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isRevokedConsentError, mailboxAddressOf, mailboxAuthorizeUrl, mailboxTokenExchange,
  oauthStateHash, pkceChallenge, pkcePair, redirectUriProblem, syncIntervalProblem,
} from '../src/mailbox/mailbox-oauth';

const ms = { provider: 'microsoft' as const, tenantId: 't1', clientId: 'c1', clientSecret: 's3', syncIntervalMinutes: 15, enabled: true };
const gg = { provider: 'google' as const, clientId: 'g1', clientSecret: 'gs', syncIntervalMinutes: 15, enabled: true };
const REDIRECT = 'https://pmis.example.com/api/v1/mailbox/oauth/callback';

describe('CON-10 two-click mailbox connect', () => {
  it('builds code+PKCE consent URLs; no hand-typed refresh token anywhere', () => {
    const { verifier, challenge } = pkcePair();
    expect(pkceChallenge(verifier)).toBe(challenge);
    expect(challenge).not.toContain('=');
    const u = new URL(mailboxAuthorizeUrl(ms, REDIRECT, 'st1', challenge));
    expect(u.hostname).toBe('login.microsoftonline.com');
    expect(u.pathname).toContain('/t1/oauth2/v2.0/authorize');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('scope')).toContain('offline_access');
    expect(u.searchParams.get('state')).toBe('st1');
    const g = new URL(mailboxAuthorizeUrl(gg, REDIRECT, 'st2', challenge));
    expect(g.hostname).toBe('accounts.google.com');
    expect(g.searchParams.get('access_type')).toBe('offline');
    expect(g.searchParams.get('scope')).toContain('gmail.modify');
  });

  it('exchanges the code with the sealed secret and the PKCE verifier', () => {
    const { verifier } = pkcePair();
    const m = mailboxTokenExchange(ms, 'code1', REDIRECT, verifier);
    expect(m.url).toContain('/t1/oauth2/v2.0/token');
    const b = new URLSearchParams(m.body);
    expect(b.get('grant_type')).toBe('authorization_code');
    expect(b.get('code_verifier')).toBe(verifier);
    expect(b.get('client_secret')).toBe('s3');
    const g = mailboxTokenExchange(gg, 'code2', REDIRECT, verifier);
    expect(g.url).toBe('https://oauth2.googleapis.com/token');
  });

  it('rejects unsafe redirect URIs and reads the address from the profile', () => {
    expect(redirectUriProblem(REDIRECT)).toBeNull();
    expect(redirectUriProblem('http://pmis.example.com/api/v1/mailbox/oauth/callback')).toContain('https');
    expect(redirectUriProblem('https://evil.example.com/other')).toContain('callback');
    expect(mailboxAddressOf('microsoft', { mail: null, userPrincipalName: 'a@b.co' })).toBe('a@b.co');
    expect(mailboxAddressOf('google', { email: 'a@b.co' })).toBe('a@b.co');
    expect(mailboxAddressOf('google', { email: 'not-an-address' })).toBeNull();
    expect(oauthStateHash('x')).toHaveLength(64);
  });

  it('detects revoked consent and validates the sync interval', () => {
    expect(isRevokedConsentError('invalid_grant: token expired or revoked')).toBe(true);
    expect(isRevokedConsentError('AADSTS65001 consent required')).toBe(true);
    expect(isRevokedConsentError('network timeout')).toBe(false);
    expect(syncIntervalProblem(15)).toBeNull();
    expect(syncIntervalProblem(0)).toContain('1 to 1440');
  });

  it('ships migration+mirror identical, apps OFF, doors definer-only', () => {
    const root = join(__dirname, '..', '..', '..');
    const mig = readFileSync(join(root, 'apps/api/prisma/migrations/202612311812_con10_mailbox_connect/migration.sql'), 'utf8');
    const mirror = readFileSync(join(root, 'db/sql/202612311812_con10_mailbox_connect.sql'), 'utf8');
    expect(mirror).toBe(mig);
    expect(mig).toContain("INSERT INTO public.mail_oauth_app(provider) VALUES ('microsoft'),('google')");
    expect(mig).toContain('enabled boolean NOT NULL DEFAULT false');
    expect(mig).toContain('mail_oauth_state_consume');
    expect(mig).toContain('FORCE ROW LEVEL SECURITY');
    expect(mig).not.toContain('WHEN OTHERS');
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
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('CON-10 execution proof as sham_app', () => {
  it('mail oauth app save/state/alert doors execute as sham_app; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.mail_oauth_app_save('microsoft', 'exec-tenant', 'exec-client', 'sealed-exec', 15, true, 'con10 exec test') AS j`)).rows[0].j);
      expect(JSON.stringify(saved)).not.toContain('sealed-exec');
      const app = await asApp(async () => (await execDb.query(
        `SELECT public.mail_oauth_app_json() AS j`)).rows[0].j);
      expect(JSON.stringify(app)).toContain('exec-client');
      expect(JSON.stringify(app)).not.toContain('sealed-exec');
      const hash = 'e'.repeat(64);
      await asApp(async () => execDb.query(
        `SELECT public.mail_oauth_state_create($1, 'microsoft', 'sealed-verifier', 'https://example.com/mailbox/oauth/callback')`, [hash]));
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.mail_oauth_states WHERE state_hash = $1`, [hash])).rows[0].n);
      expect(direct).toBe(0);
      const consumed = await asApp(async () => (await execDb.query(
        `SELECT public.mail_oauth_state_consume($1) AS j`, [hash])).rows[0].j);
      expect(consumed.provider).toBe('microsoft');
      await expectRefused(() => execDb.query(
        `SELECT public.mail_oauth_state_consume($1)`, [hash]), /unknown|used|expired|validation|permission/i);
      await asApp(async () => execDb.query(
        `SELECT public.mail_oauth_alert_record($1::uuid, 'microsoft', 'connected', 'exec@example.com')`, [execAdmin.user.id]));
      const alerts = await asApp(async () => (await execDb.query(
        `SELECT public.mail_oauth_alerts_json() AS j`)).rows[0].j);
      expect(JSON.stringify(alerts)).toContain('exec@example.com');
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.mail_oauth_app_save('google', '', 'x', 'y', 15, false, 'con10 anon')`), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
