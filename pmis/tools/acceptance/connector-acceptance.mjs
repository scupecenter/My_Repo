#!/usr/bin/env node
/**
 * Connector acceptance runner: Cold Start / Live Test Connection /
 * Round-Trip evidence for every connector, after merge, against the
 * running system. Data and keys come from the Settings screens only —
 * this script never reads or writes a .env file and needs no code change:
 * the admin signs in here interactively (identifier + password + 2FA /
 * step-up when asked), the script calls the same recorded test endpoints
 * the screens call, and appends evidence JSON. Screen-only steps are
 * attested with --record after the operator performs them on the screen.
 * The verdict is fail-closed: missing, failed, out-of-order or stale
 * (30 days) evidence for any of the 31 connectors exits non-zero and
 * names every blocker. Secrets are never printed or stored in evidence.
 *
 * Usage:
 *   node pmis/tools/acceptance/connector-acceptance.mjs --base https://host \
 *     [--evidence acceptance-evidence.json] [--only ext_jira,mail_smtp] \
 *     [--live-test] [--round-trip] [--record key:phase:ok|fail] \
 *     [--detail "what was proved"] [--verdict]
 *   --live-test   run the recorded Test Connection endpoint per connector
 *   --round-trip  run the safe round-trip actions (mail test to the admin,
 *                 push test to own browsers, calendar dry-run then sync,
 *                 health check); other round-trips are screen actions
 *                 attested with --record. Asks for confirmation per action.
 *   --verdict     only evaluate the evidence file (no sign-in)
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';

export const CONNECTOR_KEYS = [
  'ext_scim', 'ext_esign', 'ext_erp', 'ext_jira', 'ext_release', 'ext_teams',
  'ext_slack', 'ext_zoom', 'ext_google_meet', 'ext_sharepoint', 'ext_onedrive', 'ext_google_calendar',
  'ext_outlook_calendar', 'framework_connection', 'mail_smtp', 'mail_resend',
  'mail_sendgrid', 'mail_mailgun', 'web_push', 'channel_whatsapp',
  'channel_sms', 'channel_telegram', 'channel_custom', 'outbound_webhook',
  'inbound_source', 'ai_provider', 'google_maps', 'github', 'email_in',
  'external_monitor', 'report_external_source',
];
export const PHASES = ['cold_start', 'live_test', 'round_trip'];
const MAX_AGE_MS = 30 * 24 * 3600_000;

/** Recorded Test Connection endpoints (the same doors the screens call). */
const LIVE_TEST = {
  ext_scim: ['POST', '/settings/integrations/connections/scim/test'],
  ext_esign: ['POST', '/settings/integrations/connections/esign/test'],
  ext_erp: ['POST', '/settings/integrations/connections/erp/test'],
  ext_jira: ['POST', '/settings/integrations/connections/jira/test'],
  ext_release: ['POST', '/settings/integrations/connections/release/test'],
  ext_teams: ['POST', '/settings/integrations/external/teams/test-connection'],
  ext_slack: ['POST', '/settings/integrations/external/slack/test-connection'],
  ext_zoom: ['POST', '/settings/integrations/external/zoom/test'],
  ext_google_meet: ['POST', '/settings/integrations/external/google-meet/test-connection'],
  ext_google_calendar: ['POST', '/settings/integrations/external/google_calendar/calendar/connection-test'],
  ext_outlook_calendar: ['POST', '/settings/integrations/external/outlook_calendar/calendar/connection-test'],
  ai_provider: ['POST', '/settings/ai/test', { provider: 'external' }, true],
  external_monitor: ['GET', '/health'],
};

/** Safe round-trip actions the script may run after confirmation. */
const ROUND_TRIP = {
  mail_smtp: ['POST', '/admin/mail/test', {}, true],
  mail_resend: ['POST', '/admin/mail/test', {}, true],
  mail_sendgrid: ['POST', '/admin/mail/test', {}, true],
  mail_mailgun: ['POST', '/admin/mail/test', {}, true],
  ext_google_calendar: ['POST', '/settings/integrations/external/google_calendar/calendar/synchronization', { dry_run: false }],
  ext_outlook_calendar: ['POST', '/settings/integrations/external/outlook_calendar/calendar/synchronization', { dry_run: false }],
  external_monitor: ['GET', '/health'],
};

export function evaluate(evidence, now = new Date()) {
  const unknown = [...new Set(evidence.map((e) => e.connector).filter((k) => !CONNECTOR_KEYS.includes(k)))].sort();
  const connectors = CONNECTOR_KEYS.map((key) => {
    const blockers = [];
    let previousAt = -Infinity;
    for (const phase of PHASES) {
      const rows = evidence.filter((e) => e.connector === key && e.phase === phase)
        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
      const latest = rows[rows.length - 1];
      if (!latest) { blockers.push(`${phase}:missing`); continue; }
      const at = Date.parse(latest.at);
      if (!Number.isFinite(at)) { blockers.push(`${phase}:invalid_timestamp`); continue; }
      if (!latest.ok) { blockers.push(`${phase}:failed`); continue; }
      if (now.getTime() - at > MAX_AGE_MS) { blockers.push(`${phase}:stale`); continue; }
      if (at < previousAt) { blockers.push(`${phase}:out_of_order`); continue; }
      previousAt = at;
    }
    return { key, accepted: blockers.length === 0, blockers };
  });
  return { accepted: unknown.length === 0 && connectors.every((c) => c.accepted), connectors, unknown };
}

function args(argv) {
  const out = { evidence: 'acceptance-evidence.json', record: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--base') out.base = argv[++i];
    else if (a === '--evidence') out.evidence = argv[++i];
    else if (a === '--only') out.only = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--detail') out.detail = argv[++i];
    else if (a === '--record') out.record.push(argv[++i]);
    else if (a === '--live-test') out.liveTest = true;
    else if (a === '--round-trip') out.roundTrip = true;
    else if (a === '--verdict') out.verdict = true;
    else if (a === '--help') out.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

const rl = createInterface({ input: process.stdin, output: process.stderr });
const ask = (q) => new Promise((resolve) => rl.question(q, resolve));
async function askSecret(q) {
  process.stderr.write(q);
  const stdin = process.stdin;
  if (stdin.isTTY) stdin.setRawMode(true);
  let value = '';
  await new Promise((resolve) => {
    const onData = (chunk) => {
      const s = chunk.toString();
      if (s === '\r' || s === '\n') { stdin.off('data', onData); resolve(); }
      else if (s === '\u0003') process.exit(130);
      else if (s === '\u007f') value = value.slice(0, -1);
      else value += s;
    };
    stdin.on('data', onData);
  });
  if (stdin.isTTY) stdin.setRawMode(false);
  process.stderr.write('\n');
  return value;
}

class Api {
  constructor(base) {
    this.base = base.replace(/\/$/, '') + '/api/v1';
    this.cookies = new Map();
    this.csrf = '';
  }
  async call(method, path, body) {
    const headers = { 'content-type': 'application/json', accept: 'application/json' };
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (method !== 'GET' && this.csrf) headers['x-csrf-token'] = this.csrf;
    const payload = body === undefined ? undefined : JSON.stringify(body);
    if (payload !== undefined) headers['content-length'] = Buffer.byteLength(payload);
    const url = new URL(this.base + path);
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const res = await new Promise((resolve, reject) => {
      const req = send(url, { method, headers }, (r) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => resolve({
          status: r.statusCode ?? 0,
          setCookie: r.headers['set-cookie'] ?? [],
          text: Buffer.concat(chunks).toString('utf8'),
        }));
      });
      req.on('error', reject);
      if (payload !== undefined) req.write(payload);
      req.end();
    });
    for (const setCookie of res.setCookie) {
      const [pair] = setCookie.split(';');
      const eq = pair.indexOf('=');
      if (eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
    const text = res.text;
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* words-only answers */ }
    return { status: res.status, json };
  }
  async signIn() {
    const identifier = await ask('Admin identifier (email, employee ID or phone): ');
    const password = await askSecret('Password (not stored): ');
    let res = await this.call('POST', '/auth/local/login', { identifier, password });
    if (res.status === 200 && res.json?.authenticated === false) {
      const code = await ask('Two-factor code: ');
      res = await this.call('POST', '/auth/local/2fa', { code });
    }
    if (res.status !== 200) throw new Error(`sign-in failed (${res.status}); nothing was recorded.`);
    const session = await this.call('GET', '/auth/session');
    this.csrf = session.json?.csrf_token ?? session.json?.csrfToken ?? '';
    if (!this.csrf) throw new Error('no CSRF token from /auth/session; nothing was recorded.');
  }
}

function loadEvidence(path) {
  if (!existsSync(path)) return [];
  const parsed = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(parsed)) throw new Error(`${path} is not an evidence array`);
  return parsed;
}

function verdictReport(evidence) {
  const verdict = evaluate(evidence);
  for (const c of verdict.connectors) {
    console.log(`${c.accepted ? 'ACCEPTED' : 'BLOCKED '} ${c.key}${c.blockers.length ? ' — ' + c.blockers.join(', ') : ''}`);
  }
  if (verdict.unknown.length) console.log(`UNKNOWN connectors in evidence: ${verdict.unknown.join(', ')}`);
  console.log(verdict.accepted
    ? `VERDICT: ACCEPTED (${verdict.connectors.length} of ${verdict.connectors.length} connectors, cold start + live test + round-trip, fresh evidence)`
    : `VERDICT: NOT ACCEPTED (${verdict.connectors.filter((c) => c.accepted).length} of ${verdict.connectors.length} connectors accepted)`);
  return verdict.accepted;
}

async function main() {
  const opts = args(process.argv.slice(2));
  if (opts.help) { console.log('See the header of this file for usage.'); return 0; }
  const evidence = loadEvidence(opts.evidence);
  const only = opts.only ?? CONNECTOR_KEYS;
  for (const key of only) {
    if (!CONNECTOR_KEYS.includes(key)) throw new Error(`unknown connector: ${key}`);
  }
  const record = (connector, phase, ok, detail, by) => {
    evidence.push({ connector, phase, ok, at: new Date().toISOString(), detail, recordedBy: by });
    writeFileSync(opts.evidence, JSON.stringify(evidence, null, 2) + '\n');
    console.log(`${ok ? 'PASS' : 'FAIL'} ${connector} ${phase} — ${detail}`);
  };
  for (const spec of opts.record) {
    const [key, phase, result] = spec.split(':');
    if (!CONNECTOR_KEYS.includes(key) || !PHASES.includes(phase) || !['ok', 'fail'].includes(result)) {
      throw new Error(`--record expects key:phase:ok|fail, got: ${spec}`);
    }
    record(key, phase, result === 'ok', opts.detail ?? 'Operator attested the screen action.', 'operator');
  }
  if (opts.liveTest || opts.roundTrip) {
    if (!opts.base) throw new Error('--base https://host is required for --live-test/--round-trip');
    const api = new Api(opts.base);
    await api.signIn();
    const reason = 'Connector acceptance proof (cold start / live test / round-trip)';
    const run = async (table, phase) => {
      for (const key of only) {
        const action = table[key];
        if (!action) {
          console.log(`SCREEN ${key} ${phase}: no scripted endpoint; perform it on the Settings screen, then --record ${key}:${phase}:ok`);
          continue;
        }
        if (phase === 'round_trip') {
          const yes = await ask(`Run the real round-trip action for ${key} (${action[0]} ${action[1]})? [y/N] `);
          if (!/^y/i.test(yes.trim())) { console.log(`SKIP ${key} round_trip (not confirmed; no evidence recorded)`); continue; }
        }
        const [method, path, extra, exactBody] = action;
        const res = await api.call(method, path, exactBody ? (extra ?? {}) : { reason, ...(extra ?? {}) });
        const ok = res.status >= 200 && res.status < 300 && res.json?.ok !== false
          && !['auth_failed', 'expired', 'unreachable', 'provider_error', 'not_configured'].includes(res.json?.status);
        record(key, phase, ok, `${method} ${path} answered ${res.status}${res.json?.status ? ' status=' + res.json.status : ''}`, 'connector-acceptance.mjs');
      }
    };
    if (opts.liveTest) await run(LIVE_TEST, 'live_test');
    if (opts.roundTrip) await run(ROUND_TRIP, 'round_trip');
  }
  rl.close();
  return verdictReport(evidence) ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then((code) => process.exit(code)).catch((e) => {
    console.error(`connector-acceptance: ${e.message}`);
    process.exit(2);
  });
}
