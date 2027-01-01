#!/usr/bin/env node
/**
 * Authenticated active ZAP scan of a local demo instance (security review tooling).
 *
 * The baseline audits (docs/audits/2026-12-08-zap-baseline-local.md, 2026-12-09-zap-baseline-local.md) were
 * unauthenticated or passive-only: seeding a session into the daemon failed (bad_action on the nonexistent
 * httpSessions createSession action), and even a correctly seeded site session is not attached to
 * forced-user requests, because ZAP keeps per-user sessions that only a configured authentication method
 * fills. This script does it the documented way:
 *
 *   1. Creates a ZAP context over the API with cookie-based session management and the daemon's native
 *      jsonBasedAuthentication (POST /api/v1/auth/local/login, identifier + password), with the
 *      `"authenticated":true` logged-in indicator.
 *   2. Creates a user with the demo System Admin credentials, registers sham_session as a session token,
 *      and enables forced-user mode: ZAP signs itself in and attaches the cookie to every in-context request.
 *   3. Puts the known authenticated endpoints into the site tree through the proxy (a JSON API has no links
 *      to crawl), runs spider-as-user, waits for the passive queue, then an active scan-as-user, and writes
 *      the alerts JSON for the audit addendum.
 *
 * Local demo instances only. Never point this at a deployed environment or real data.
 *
 * Usage:
 *   ZAP_API=http://127.0.0.1:8090 ZAP_KEY=<daemon-key> API_BASE=http://127.0.0.1:3000 \
 *     EMPLOYEE_ID=9001 PASSWORD=Walk-Admin-Pass-2026 OUT=docs/audits/out.json node authenticated-scan.mjs
 */

import http from 'node:http';
import { writeFileSync } from 'node:fs';

const ZAP = process.env.ZAP_API ?? 'http://127.0.0.1:8090';
const KEY = process.env.ZAP_KEY;
if (!KEY) throw new Error('ZAP_KEY is required; there is no default ZAP key (Strix 2026-12-18)');
const API_BASE = (process.env.API_BASE ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const EMPLOYEE_ID = process.env.EMPLOYEE_ID ?? '9001';
const PASSWORD = process.env.PASSWORD;
if (!PASSWORD) throw new Error('PASSWORD is required (the demo admin password of the local instance); there is no default (Strix 2026-12-18)');
const OUT = process.env.OUT ?? 'zap-authenticated-active.json';
const CONTEXT = 'pmis-authenticated';
const COOKIE = 'sham_session';
const ENDPOINTS = ['/me/notification-prefs', '/auth/session', '/dashboard', '/notifications', '/sites', '/registers', '/me/calendar-feed', '/admin/web-push'];

async function zap(group, type, name, params = {}) {
  const q = new URLSearchParams({ ...params, apikey: KEY });
  const r = await fetch(`${ZAP}/JSON/${group}/${type}/${name}/?${q}`, { signal: AbortSignal.timeout(30_000) });
  const j = await r.json();
  if (j.code || j.message) throw new Error(`ZAP ${group}/${name}: ${j.code} ${j.message}`);
  return j;
}

/** GET through the ZAP proxy, so the forced-user session applies and the URL lands in the site tree. */
function viaProxy(url) {
  const z = new URL(ZAP);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: z.hostname, port: z.port, path: url, headers: { host: new URL(url).host } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
}

async function waitFor(view, scanId, label) {
  for (let i = 0; i < 120; i += 1) {
    await new Promise((r) => setTimeout(r, 5000));
    const st = Number((await zap(view.group, 'view', view.name, { scanId }))[view.field]);
    if (st >= 100) { console.log(`${label} done`); return; }
    if (i % 6 === 5) console.log(`${label} ${st}%`);
  }
  throw new Error(`${label} timed out`);
}

async function main() {
  const loginData = JSON.stringify({ identifier: '{%username%}', password: '{%password%}' });
  const cfg = `loginUrl=${API_BASE}/api/v1/auth/local/login&loginRequestData=${encodeURIComponent(loginData)}`;

  await zap('context', 'action', 'removeContext', { contextName: CONTEXT }).catch((err) => { console.warn('[p1] authenticated-scan.mjs operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
  const { contextId } = await zap('context', 'action', 'newContext', { contextName: CONTEXT });
  // The daemon stores escaped dots doubled through its form decoder; unescaped dots match fine.
  await zap('context', 'action', 'includeInContext', { contextName: CONTEXT, regex: `${API_BASE}/api/v1.*` });
  await zap('sessionManagement', 'action', 'setSessionManagementMethod', { contextId, methodName: 'cookieBasedSessionManagement', methodConfigParams: '' });
  await zap('authentication', 'action', 'setAuthenticationMethod', { contextId, authMethodName: 'jsonBasedAuthentication', authMethodConfigParams: cfg });
  await zap('authentication', 'action', 'setLoggedOutIndicator', { contextId, loggedOutIndicatorRegex: '"code":"unauthenticated"' });

  const { userId } = await zap('users', 'action', 'newUser', { contextId, name: 'walk-admin' });
  await zap('users', 'action', 'setAuthenticationCredentials', { contextId, userId, authCredentialsConfigParams: `username=${EMPLOYEE_ID}&password=${PASSWORD}` });
  await zap('users', 'action', 'setUserEnabled', { contextId, userId, enabled: 'true' });
  const site = new URL(API_BASE).host;
  await zap('httpSessions', 'action', 'addDefaultSessionToken', { site, sessionToken: COOKIE, tokenEnabled: 'true' }).catch((e) => { if (!/already/i.test(e.message)) throw e; });
  await zap('forcedUser', 'action', 'setForcedUser', { contextId, userId });
  await zap('forcedUser', 'action', 'setForcedUserModeEnabled', { boolean: 'true' });
  console.log('context + json auth + forced user ready');

  // Warm-up: the first proxied request makes ZAP run the json sign-in; without it the first seeds race it.
  await viaProxy(`${API_BASE}/api/v1/auth/session`);

  for (const p of ENDPOINTS) {
    const code = await viaProxy(`${API_BASE}/api/v1${p}`);
    if (code !== 200) console.log(`seed ${p}: HTTP ${code}`);
  }
  console.log(`${ENDPOINTS.length} endpoints seeded into the site tree`);

  const { scan: spiderId } = await zap('spider', 'action', 'scanAsUser', { contextId, userId, url: `${API_BASE}/api/v1/auth/session` });
  await waitFor({ group: 'spider', name: 'status', field: 'status' }, spiderId, 'spider-as-user');

  for (;;) {
    const left = Number((await zap('pscan', 'view', 'recordsToScan')).recordsToScan);
    if (left === 0) break;
    await new Promise((r) => setTimeout(r, 4000));
  }

  const { scan: scanId } = await zap('ascan', 'action', 'scanAsUser', { contextId, userId, url: `${API_BASE}/api/v1`, recurse: 'true' });
  await waitFor({ group: 'ascan', name: 'status', field: 'status' }, scanId, 'active-scan-as-user');

  await zap('forcedUser', 'action', 'setForcedUserModeEnabled', { boolean: 'false' });
  const { alerts } = await zap('core', 'view', 'alerts', { baseurl: API_BASE, start: '0', count: '5000' });
  const slim = alerts.map((a) => ({ risk: a.risk, name: a.name, url: a.url, param: a.param ?? '', evidence: (a.evidence ?? '').slice(0, 200) }));
  const by = {};
  for (const a of slim) (by[a.risk] ??= {})[a.name] = (by[a.risk]?.[a.name] ?? 0) + 1;
  console.log(JSON.stringify(by, null, 1));
  writeFileSync(OUT, JSON.stringify({ target: API_BASE, when: new Date().toISOString(), alerts: slim }, null, 1));
  console.log(`saved ${OUT} (${slim.length} alerts)`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
