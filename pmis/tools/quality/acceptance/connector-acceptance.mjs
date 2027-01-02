// INT-11: acceptance state lives in connector_acceptance_runs (Run acceptance on the card);
// this CI script checks test doors/settings keys only and never declares readiness.
// Connector acceptance gate (points 39-42): a connector may be declared
// "ready" (activation-only) only with recorded evidence for all four proofs:
//   39 Cold Start   - clean server, data entered from the UI/settings only,
//                     no manual .env edit and no code change.
//   40 Live Test    - Test Connection against a real account/endpoint or a
//                     provider-protocol sandbox/mock; a wrong key is rejected
//                     clearly and a correct key is reported. A generic
//                     POST /sync or a fake webhook never counts.
//   41 Round-Trip   - a SKIP LOCKED job or webhook event whose result is
//                     visible in a register/Dashboard/notifications with a
//                     full audit trail and Healthy connector health.
//   42 Diff review  - the actual diff was reviewed (no mock, no generic
//                     response), a live smoke test ran per connector, and
//                     heartbeat + restore drill evidence exists.
// Settings are part of the proof: every connector must name its settings
// keys, and each key must exist in the settings registry/SQL or OpenAPI
// contract, and its test door must exist in OpenAPI. Evidence must never
// contain a secret value. Connectors without complete evidence stay
// "not_ready" and are listed, never silently dropped or claimed ready.
//
// Usage:
//   node connector-acceptance.mjs [--check] [repoRoot]
//   node connector-acceptance.mjs --live <id> --url <https-url> --key-env <ENV>
//        Live probe with the provider protocol path from the registry: the
//        key is read from the named environment variable, sent once, never
//        printed; 2xx = accepted, 401/403 = rejected (wrong key), anything
//        else = provider_error. Run it twice (wrong key, then correct key)
//        and record both outcomes in the evidence file.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
export const CONNECTORS = [
  { id: 'teams', point: 13, settings: ['tenant_id', 'client_id'], testDoor: '/settings/integrations/external/teams/test-connection', protocol: 'microsoft graph' },
  { id: 'zoom', point: 14, settings: ['account_id', 'client_id'], testDoor: '/settings/integrations/external/zoom/test', protocol: 'zoom' },
  { id: 'google_meet', point: 15, settings: ['client_id', 'calendar_id'], testDoor: '/settings/integrations/external/google-meet/test-connection', protocol: 'google calendar' },
  { id: 'connect', point: 16, settings: ['connect.'], testDoor: '/settings/integrations/external', protocol: 'connect' },
  { id: 'livekit', point: 17, settings: ['livekit'], testDoor: '/settings/integrations/external', protocol: 'livekit' },
  { id: 'e2e', point: 18, settings: ['connect.features.e2e'], testDoor: '/settings/integrations/external', protocol: 'e2e' },
  { id: 'ai_assistant', point: 19, settings: ['ai.'], testDoor: '/settings/integrations/external', protocol: 'ai' },
  { id: 'ai_providers', point: 20, settings: ['ai.'], testDoor: '/settings/integrations/external', protocol: 'openrouter' },
  { id: 'voice_translation', point: 21, settings: ['translation'], testDoor: '/settings/integrations/external', protocol: 'transcription' },
  { id: 'sharepoint_onedrive', point: 22, settings: ['tenant_id', 'client_id'], testDoor: '/settings/integrations/external/{kind}/files/test', protocol: 'microsoft graph' },
  { id: 'push', point: 23, settings: ['push'], testDoor: '/settings/integrations/external', protocol: 'vapid' },
  { id: 'smtp', point: 24, settings: ['smtp'], testDoor: '/settings/integrations/external', protocol: 'smtp' },
  { id: 'calendar_sync', point: 25, settings: ['calendar'], testDoor: '/settings/integrations/external', protocol: 'calendar' },
  { id: 'background_jobs', point: 26, settings: ['jobs'], testDoor: '/settings/integrations/external', protocol: 'skip locked' },
  { id: 'servicenow', point: 54, settings: ['username', 'table_name'], testDoor: '/settings/integrations/connections/{key}/itsm/sync', protocol: 'servicenow table api' },
  { id: 'zendesk', point: 54, settings: ['username'], testDoor: '/settings/integrations/connections/{key}/itsm/sync', protocol: 'zendesk tickets api' },
];
export const EVIDENCE_FIELDS = ['coldStart', 'liveTest', 'roundTrip', 'diffReview', 'heartbeat', 'restoreDrill'];
const SECRET_RE = /(sk-[A-Za-z0-9]{16,}|-----BEGIN|password\s*[:=]\s*\S+|api[_-]?key\s*[:=]\s*\S+)/i;
const GENERIC_RE = /POST\s+\/sync\b|generic sync|fake webhook|mock response/i;

export function validateEvidence(evidence, corpus) {
  const problems = []; const gaps = []; const ready = []; const notReady = [];
  const byId = new Map((evidence?.connectors ?? []).map((c) => [c.id, c]));
  for (const c of CONNECTORS) {
    const e = byId.get(c.id);
    if (!e) { problems.push(`${c.id}: missing from evidence file (no connector may be dropped)`); continue; }
    const missing = [];
    for (const key of c.settings) if (!corpus.includes(key)) missing.push(`settings key "${key}" not found in registry/OpenAPI`);
    if (!corpus.includes(c.testDoor)) missing.push(`test door ${c.testDoor} not found in OpenAPI`);
    // A gap blocks a ready claim; for a not_ready connector it is listed
    // as an open gap for its owning carrier, never hidden.
    for (const m of missing) (e.status === 'ready' ? problems : gaps).push(`${c.id}: ${m}`);
    if (e.status !== 'ready') { notReady.push(c.id); continue; }
    for (const f of EVIDENCE_FIELDS) {
      const v = e[f];
      if (!v || typeof v !== 'string' || v.trim().length < 20) problems.push(`${c.id}: ready but ${f} evidence missing/short`);
      else if (SECRET_RE.test(v)) problems.push(`${c.id}: ${f} evidence contains a secret value (never record secrets)`);
      else if (GENERIC_RE.test(v)) problems.push(`${c.id}: ${f} evidence relies on a generic/mock path (never counts)`);
    }
    if (e.liveTest && !/wrong key/i.test(e.liveTest)) problems.push(`${c.id}: liveTest must record the wrong-key rejection`);
    if (e.coldStart && !/ui|settings/i.test(e.coldStart)) problems.push(`${c.id}: coldStart must record UI/settings-only entry`);
    if (e.roundTrip && !/audit/i.test(e.roundTrip)) problems.push(`${c.id}: roundTrip must record the audit trail`);
    if (!problems.some((p) => p.startsWith(`${c.id}:`))) ready.push(c.id);
  }
  for (const id of byId.keys()) if (!CONNECTORS.some((c) => c.id === id)) problems.push(`${id}: unknown connector in evidence file`);
  return { problems, gaps, ready, notReady };
}

export async function liveProbe({ url, key, fetchFn = fetch }) {
  if (!url.startsWith('https://')) return { status: 'not_configured', detail: 'Only an https provider URL can be tested.' };
  if (!key) return { status: 'not_configured', detail: 'No key in the named environment variable.' };
  try {
    const r = await fetchFn(url, { method: 'GET', headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    if (r.status >= 200 && r.status < 300) return { status: 'ok', httpStatus: r.status, detail: 'Provider accepted the key.' };
    if (r.status === 401 || r.status === 403) return { status: 'auth_failed', httpStatus: r.status, detail: 'Provider rejected the key (wrong key reported clearly).' };
    return { status: 'provider_error', httpStatus: r.status, detail: `Provider answered ${r.status}.` };
  } catch { return { status: 'unreachable', detail: 'Provider could not be reached (DNS, TLS or timeout).' }; }
}

function corpusOf(root) {
  let text = readFileSync(join(root, 'pmis/contracts/openapi.yaml'), 'utf8');
  const sqlDir = join(root, 'pmis/db/sql');
  if (existsSync(sqlDir)) for (const f of readdirSync(sqlDir)) if (f.endsWith('.sql')) text += readFileSync(join(sqlDir, f), 'utf8');
  return text.toLowerCase();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === '--live') {
    const id = args[1]; const url = args[args.indexOf('--url') + 1]; const keyEnv = args[args.indexOf('--key-env') + 1];
    if (!CONNECTORS.some((c) => c.id === id)) { console.error(`unknown connector ${id}`); process.exit(1); }
    const r = await liveProbe({ url: url ?? '', key: process.env[keyEnv] ?? '' });
    console.log(JSON.stringify({ connector: id, ...r }));
    process.exit(r.status === 'ok' || r.status === 'auth_failed' ? 0 : 1);
  }
  const root = args.find((a) => !a.startsWith('-')) ?? join(here, '..', '..', '..', '..');
  const evidence = JSON.parse(readFileSync(join(root, 'pmis/docs/acceptance/connector-acceptance.json'), 'utf8'));
  const { problems, gaps, ready, notReady } = validateEvidence(evidence, corpusOf(root));
  for (const g of gaps) console.log(`gap (owning carrier): ${g}`);
  console.log(`connectors=${CONNECTORS.length} ready=${ready.length} [${ready.join(', ')}] not_ready=${notReady.length} [${notReady.join(', ')}]`);
  if (problems.length) { console.error(`connector acceptance FAILED (${problems.length}):`); for (const p of problems) console.error(`- ${p}`); process.exit(1); }
  console.log('connector acceptance evidence valid: no ready claim without Cold Start + Live Test + Round-Trip + diff review + heartbeat + restore drill.');
}
