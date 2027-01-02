import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { aiProviderStyle, aiRequestShape, aiEmbedShape, parseAiJsonReply, parseVertexCredential, vertexJwtAssertion, vertexTokenRequest } from '../src/ai/ai.client';
import { generateKeyPairSync, verify as cryptoVerify } from 'node:crypto';
import { AI_PROVIDER_CATALOG, aiApplyMapping, aiConflictDecision, aiDedupeKey } from '../src/ai/ai-provider-catalog';

const read = (p: string) => readFileSync(join(__dirname, p), 'utf8');
const cfg = (endpoint_url: string) => ({ endpoint_url, models: ['m'], default_model: 'm', timeout_ms: 1000 });

describe('AI Bedrock + Vertex (25)', () => {
  it('catalogue unified, OFF, ar/en, tab', () => {
    const keys = AI_PROVIDER_CATALOG.map((p) => p.key);
    expect(keys).toContain('bedrock');
    expect(keys).toContain('vertex');
    for (const p of AI_PROVIDER_CATALOG) {
      expect(p.default_enabled).toBe(false);
      expect(p.label_ar.length).toBeGreaterThan(2);
      expect(p.tab).toBe('ai');
    }
  });
  it('bedrock converse shape, secret in header only', () => {
    const s = aiRequestShape(cfg('https://bedrock-runtime.us-east-1.amazonaws.com'), 'anthropic.claude', 'SECRET', 'hi');
    expect(aiProviderStyle('https://bedrock-runtime.us-east-1.amazonaws.com')).toBe('bedrock');
    expect(s.url).toContain('/model/anthropic.claude/converse');
    expect(s.url).not.toContain('SECRET');
    expect(JSON.stringify(s.headers)).toContain('SECRET');
    expect(parseAiJsonReply('bedrock', { output: { message: { content: [{ text: 'ok' }] } } })).toBe('ok');
  });
  it('vertex generateContent shape, secret in header only', () => {
    const ep = 'https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/publishers/google/models/gemini-2.0-flash';
    const s = aiRequestShape(cfg(ep), 'gemini-2.0-flash', 'SECRET', 'hi');
    expect(aiProviderStyle(ep)).toBe('vertex');
    expect(s.url.endsWith(':generateContent')).toBe(true);
    expect(s.url).not.toContain('SECRET');
    expect(parseAiJsonReply('vertex', { candidates: [{ content: { parts: [{ text: 'ok' }] } }] })).toBe('ok');
  });
  it('embeddings shapes for both', () => {
    expect(aiEmbedShape(cfg('https://bedrock-runtime.eu-west-1.amazonaws.com'), 'amazon.titan-embed-text-v2:0', 'k', 'x').url).toContain('/invoke');
    const ep = 'https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/publishers/google/models/text-embedding-005';
    expect(aiEmbedShape(cfg(ep), 'text-embedding-005', 'k', 'x').url.endsWith(':predict')).toBe(true);
  });
  it('custom mapping + conflict + dedupe', () => {
    expect(aiApplyMapping({ a: 1, b: 2 }, { x: 'a' })).toEqual({ x: 1 });
    expect(aiConflictDecision('manual', { x: 1 }, { x: 2 })).toBe('review');
    expect(aiDedupeKey('bedrock', 'chat', 's')).toBe(aiDedupeKey('bedrock', 'chat', 's'));
  });
  it('static: no bare fetch/env, outbox sole, FORCE RLS, registry OFF', () => {
    const client = read('../src/ai/ai.client.ts');
    expect(client).not.toMatch(/\bfetch\s*\(/);
    expect(client).not.toContain('process.env');
    const sql = read('../../../db/sql/12761_ai_bedrock_vertex.sql');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('automation_emit_event');
    expect(sql).not.toMatch(/CREATE TABLE[^;]*outbox/i);
    expect(sql).toContain('settings_registry');
    expect(sql).toContain('label_ar');
    expect(sql).toContain('"enabled":false');
  });
});

describe('Vertex OAuth2 service account (audit wave)', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const sa = JSON.stringify({ type: 'service_account', client_email: 'svc@proj.iam.gserviceaccount.com',
    private_key: pem, token_uri: 'https://oauth2.googleapis.com/token', project_id: 'proj' });
  it('parses service-account and authorized-user sealed secrets, rejects plain keys as OAuth', () => {
    expect(parseVertexCredential(sa)).toMatchObject({ kind: 'service_account', clientEmail: 'svc@proj.iam.gserviceaccount.com' });
    expect(parseVertexCredential(JSON.stringify({ type: 'authorized_user', client_id: 'id',
      client_secret: 'cs', refresh_token: 'rt' }))).toMatchObject({ kind: 'authorized_user' });
    expect(parseVertexCredential('AIza-plain-key')).toBeNull();
    expect(parseVertexCredential('{"type":"service_account"}')).toBeNull();
  });
  it('builds a verifiable RS256 JWT assertion for the token exchange', () => {
    const cred = parseVertexCredential(sa)!;
    const jwt = vertexJwtAssertion(cred, 1_700_000_000);
    const [h, c, sig] = jwt.split('.');
    expect(JSON.parse(Buffer.from(h!, 'base64url').toString())).toMatchObject({ alg: 'RS256', typ: 'JWT' });
    const claims = JSON.parse(Buffer.from(c!, 'base64url').toString());
    expect(claims).toMatchObject({ iss: 'svc@proj.iam.gserviceaccount.com',
      aud: 'https://oauth2.googleapis.com/token',
      scope: 'https://www.googleapis.com/auth/cloud-platform' });
    expect(claims.exp - claims.iat).toBe(3600);
    expect(cryptoVerify('RSA-SHA256', Buffer.from(`${h}.${c}`), publicKey, Buffer.from(sig!, 'base64url'))).toBe(true);
    const req = vertexTokenRequest(cred, 1_700_000_000);
    expect(req.url).toBe('https://oauth2.googleapis.com/token');
    expect(req.body).toContain('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer');
  });
  it('project-path Vertex calls carry Bearer OAuth, never x-goog-api-key', () => {
    const ep = 'https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/publishers/google/models/gemini-2.0-flash';
    const s = aiRequestShape(cfg(ep), 'gemini-2.0-flash', 'SECRET', 'hi', [], undefined, 'ya29.token');
    expect(s.headers.authorization).toBe('Bearer ya29.token');
    expect(s.headers['x-goog-api-key']).toBeUndefined();
    const e = aiEmbedShape(cfg(ep), 'text-embedding-005', 'SECRET', 'x', 'ya29.token');
    expect(e.headers.authorization).toBe('Bearer ya29.token');
    expect(e.headers['x-goog-api-key']).toBeUndefined();
  });
  it('catalogue + connector template declare OAuth2 service account, OFF', () => {
    expect(AI_PROVIDER_CATALOG.find((p) => p.key === 'vertex')).toMatchObject({
      auth_type: 'oauth2_service_account', default_enabled: false });
    const tpl = read('../src/integrations/framework/connector-templates.ts');
    expect(tpl).toContain("key: 'vertex', provider: 'google-vertex-ai', display_name: 'Google Vertex AI', auth_type: 'oauth2'");
    expect(tpl).toContain('service_account_json');
    const client = read('../src/ai/ai.client.ts');
    expect(client).toContain('vertexAccessToken');
    expect(client).toContain('oauth2.googleapis.com/token');
  });
});
