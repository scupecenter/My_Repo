import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { z } from 'zod';
import { redactSensitive } from './ai-interface';

/**
 * N-140 "Ask" stage B (migration 3220, contract 0.15.3220; unified 3240): the local-model tier's
 * prompt/parse shape. The model is reached ONLY through the AI system (the one AiInterface in
 * ai-interface.ts): Ask holds no model endpoint of its own, so provider, sealed key, egress lock,
 * DLP redaction, registry/routing governance and the ai_calls audit all apply. The model answers
 * with strict JSON: a filter tree of one list screen (validated against the filter catalogue before
 * anything runs) or an explicit "no reliable answer". The guardedHttps/callModel pair below is kept
 * only as the SSRF-guard reference implementation under test; AskService no longer calls it.
 */
const MODEL_SCREENS = ['sites'] as const;

const generatedSchema = z
  .object({
    screen: z.enum(MODEL_SCREENS),
    filter: z.object({ op: z.enum(['and', 'or']), items: z.array(z.unknown()).min(1).max(10) }).strict(),
    note: z.string().max(300).optional(),
  })
  .strict();
const noAnswerSchema = z.object({ none: z.literal(true), note: z.string().max(300).optional() }).strict();
export type GeneratedQuery = z.infer<typeof generatedSchema>;

const TIMEOUT_MS = 15_000;

const MAX_RESPONSE_BYTES = 1_000_000;

/** Exact hosts an operator allowlisted for a legitimate private/on-prem target (env ASK_MODEL_HOST_ALLOWLIST, comma-separated). */
let settingsAllowlist: string[] = [];
/** SET-18: Settings > Security > Ask model hosts feeds this list (exact hosts,
 *  step-up on save); the server value stays as fallback. Metadata addresses
 *  are refused even when listed. */
export function setAskModelHostAllowlist(hosts: string[]): void {
  settingsAllowlist = hosts.map((h) => h.trim().toLowerCase().replace(/\.$/, '')).filter(Boolean);
}
const METADATA_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal', '100.100.100.200']);
function hostAllowlisted(host: string): boolean {
  const h = host.toLowerCase();
  if (METADATA_HOSTS.has(h)) return false;
  return settingsAllowlist.includes(h)
    || (process.env.ASK_MODEL_HOST_ALLOWLIST ?? '').split(',').map((s) => s.trim().toLowerCase().replace(/\.$/, '')).filter(Boolean).includes(h);
}

function isPrivateAddress(address: string): boolean {
  const a = address.toLowerCase().split('%')[0]!.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '');
  const v4 = a.split('.').map(Number);
  if (v4.length === 4 && v4.every((x) => Number.isInteger(x) && x >= 0 && x <= 255)) {
    return v4[0] === 10 || v4[0] === 127 || v4[0] === 0 || (v4[0] === 172 && v4[1]! >= 16 && v4[1]! <= 31)
      || (v4[0] === 192 && v4[1] === 168) || (v4[0] === 169 && v4[1] === 254)
      || (v4[0] === 100 && v4[1]! >= 64 && v4[1]! <= 127) || v4[0]! >= 224
      || (v4[0] === 192 && v4[1] === 0) || (v4[0] === 198 && (v4[1] === 18 || v4[1] === 19 || v4[1] === 51))
      || (v4[0] === 203 && v4[1] === 0);
  }
  // IPv6: expand `::` so range checks see real hextets (loopback/unspecified, ULA, link-local, multicast,
  // documentation, discard, NAT64 well-known prefix).
  const halves = a.split('::');
  if (halves.length > 2) return true;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const parts = halves.length === 2 ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  if (parts.length !== 8) return true;
  const h = parts.map((x) => Number.parseInt(x || '0', 16));
  if (h.some((x) => !Number.isInteger(x) || x < 0 || x > 0xffff)) return true;
  const mapped = h.slice(0, 5).every((x) => x === 0) && h[5] === 0xffff;
  if (mapped) return isPrivateAddress(`${h[6]! >> 8}.${h[6]! & 0xff}.${h[7]! >> 8}.${h[7]! & 0xff}`);
  return h.every((x) => x === 0) || (h.slice(0, 7).every((x) => x === 0) && h[7] === 1)
    || (h[0]! & 0xfe00) === 0xfc00 || (h[0]! & 0xffc0) === 0xfe80 || (h[0]! & 0xff00) === 0xff00
    || (h[0] === 0x2001 && h[1] === 0x0db8) || (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0)
    || (h[0] === 0x0064 && h[1] === 0xff9b);
}

/**
 * SSRF guard for an operator-configured URL (same shape as the mailbox guard on #1917): https only, no URL
 * credentials, port 443 unless the exact host is allowlisted, resolve once and refuse loopback/private/
 * link-local/metadata/reserved targets unless allowlisted, then pin the connection to the validated addresses
 * (no DNS-rebinding window), verify TLS for the original host, never follow redirects, cap time and size.
 */
async function guardedHttps(url: string, init: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; text: string }> {
  let u: URL;
  try { u = new URL(url); } catch { throw new Error('ask model: bad url'); }
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  const allowlisted = hostAllowlisted(host);
  if (u.protocol !== 'https:' || !host || u.username || u.password || u.hash) throw new Error('ask model: url not allowed');
  if (u.port && u.port !== '443' && !allowlisted) throw new Error('ask model: port not allowed');
  if (!allowlisted && (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal'))) {
    throw new Error('ask model: host not allowed');
  }
  const { lookup } = await import('node:dns/promises');
  const addrs = isIP(host)
    ? [{ address: host, family: isIP(host) }]
    : (await lookup(host, { all: true, verbatim: true })).map((x) => ({ address: x.address, family: x.family }));
  if (addrs.length === 0) throw new Error('ask model: host did not resolve');
  if (!allowlisted && addrs.some((x) => isPrivateAddress(x.address))) throw new Error('ask model: host not allowed');
  const pinnedLookup = ((_hostname: string, options: { all?: boolean }, callback: (err: Error | null, address?: unknown, family?: number) => void) => {
    if (options?.all) callback(null, addrs);
    else callback(null, addrs[0]!.address, addrs[0]!.family);
  }) as LookupFunction;
  return await new Promise((resolve, reject) => {
    const req = httpsRequest({
      hostname: host,
      port: u.port ? Number(u.port) : 443,
      path: `${u.pathname}${u.search}`,
      method: init.method ?? 'GET',
      headers: { ...(init.headers ?? {}), ...(init.body ? { 'content-length': String(Buffer.byteLength(init.body)) } : {}) },
      lookup: pinnedLookup,
      servername: isIP(host) ? undefined : host,
      rejectUnauthorized: true,
      timeout: TIMEOUT_MS,
    }, (res) => {
      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (chunk: Buffer) => {
        total += chunk.byteLength;
        if (total > MAX_RESPONSE_BYTES) { req.destroy(new Error('ask model: answer too large')); return; }
        chunks.push(chunk);
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('ask model: timeout')));
    req.on('error', reject);
    req.end(init.body);
  });
}

/** The prompt body: the question plus the semantic layer the model may use (built-in catalogue fields of the screen). */
export function modelPayload(question: string, fields: { key: string; type: string; label_en: string }[]): Record<string, unknown> {
  return {
    task: 'workspace_ask_query',
    instruction:
      'Answer with JSON only. Either {"none": true, "note": "why"} when the question has no reliable answer over these fields, ' +
      'or {"screen": "sites", "filter": {"op": "and", "items": [conditions]}, "note": "one short line"}: a filter tree of the listed ' +
      'fields only (condition: {"field", "operator", "value"}). Never invent fields, values or SQL.',
    question: redactSensitive(question),
    screens: [{ key: 'sites', fields }],
  };
}

export type ModelReply = { kind: 'generated'; query: GeneratedQuery } | { kind: 'none'; note: string | null };

/** Parse one model answer text (via AiInterface) into the strict contract JSON; throws SyntaxError otherwise. */
function contractReply(raw: unknown): ModelReply {
  const none = noAnswerSchema.safeParse(raw);
  if (none.success) return { kind: 'none', note: none.data.note ?? null };
  const gen = generatedSchema.safeParse(raw);
  if (gen.success) return { kind: 'generated', query: gen.data };
  throw new SyntaxError('the model answer is not the contract JSON');
}

export function parseModelReply(text: string): ModelReply {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/([^`\s])\s*```$/, '$1');
  return contractReply(JSON.parse(cleaned));
}

/** One https call. Throws on transport failure (the caller maps it to 503 ask_model_unavailable); a 2xx with a body that is not the contract's JSON throws SyntaxError. */
export async function callModel(endpoint: string, payload: Record<string, unknown>): Promise<ModelReply> {
  const res = await guardedHttps(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`);
  return contractReply(JSON.parse(res.text));
}
