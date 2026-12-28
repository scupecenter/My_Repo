import { generateKeyPairSync } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { callEmbeddings, callModel, checkAiEndpoint, dedupeHeaders, discoverProviderModels, withAiRetry, AiHttpError, type AiProviderCfg } from '../src/ai/ai.client';
import { resolvePinnedUrl, retryAfterOf } from '../src/integrations/pinned-https';
import {
  AI_PROVIDER_PRESETS, aiProviderStyleOf, bedrockCredentials, chatRequest, clearVertexTokenCache, discoveryCatalogue,
  discoveryNextCursor, mergeDiscoveryPage, validDiscoveryFieldMap,
  discoveryRequest, embeddingsKeySource, embeddingsRequest, embeddingsVector, signSigV4, vertexAccessToken, vertexTarget,
} from '../src/ai/ai-providers';

/**
 * 12411 provider adapters against a fake provider: the exact wire shape of every style
 * (OpenRouter/compatible, Anthropic, Azure, native Gemini, Bedrock SigV4, Vertex OAuth),
 * embeddings shapes, model discovery, and the refusals. No network, no real key: the fake
 * provider is a real loopback HTTP server (the client speaks node:http with DNS pinning and
 * redirect refusal, so a fetch stub would prove nothing) with an explicit style, so the
 * endpoint rule passes exactly as it does for a local server while the adapter shape is the
 * external one. Vertex is the exception: its constructed googleapis host can never be a local
 * provider, so its chat/embeddings shapes are asserted purely and only the OAuth token
 * exchange is stubbed at its injectable seam (the client itself pins it through pinned-https).
 */
let port = 9999;
const cfg = (over: Partial<AiProviderCfg>): AiProviderCfg => ({
  endpoint_url: `http://127.0.0.1:${port}/v1`, models: ['m1'], default_model: 'm1', timeout_ms: 30000, embeddings_model: '', ...over,
});
const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const sseRes = (lines: string[]) => new Response(lines.map((l) => `data: ${l}\n`).join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } });

interface Seen { url: string; init: { method?: string; headers: Record<string, string>; body?: string } }
let server: Server | undefined;
async function fakeProvider(handler: (url: string, init: Seen['init']) => Response): Promise<Seen[]> {
  if (server) await new Promise<void>((r) => server!.close(() => r()));
  const seen: Seen[] = [];
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', async () => {
      const init: Seen['init'] = {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      const url = `http://127.0.0.1:${port}${req.url ?? ''}`;
      seen.push({ url, init });
      const out = handler(url, init);
      res.writeHead(out.status, { 'content-type': out.headers.get('content-type') ?? 'application/json' });
      res.end(await out.text());
    });
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  port = (server.address() as { port: number }).port;
  return seen;
}
/** The Vertex OAuth exchange seam: stub only that (the client pins the real exchange). */
function stubFetch(handler: (url: string, init: RequestInit) => Response):
  { seen: { url: string; init: RequestInit }[]; fetchImpl: typeof fetch } {
  const seen: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    seen.push({ url: String(url), init });
    return handler(String(url), init);
  }) as typeof fetch;
  return { seen, fetchImpl };
}
/** fetchImpl for the refusal cases: the exchange must never be attempted. */
const noFetch = (async () => { throw new Error('fetch must not be called'); }) as typeof fetch;
afterEach(async () => {
  clearVertexTokenCache();
  if (server) await new Promise<void>((r) => server!.close(() => r()));
  server = undefined;
});

describe('provider presets and style detection', () => {
  it('the catalogue covers local, compatible, OpenRouter, Anthropic, Azure, Gemini, Bedrock and Vertex', () => {
    const keys = AI_PROVIDER_PRESETS.map((p) => p.key);
    for (const k of ['ollama', 'lmstudio', 'vllm', 'custom_local', 'openai', 'openrouter', 'groq', 'mistral', 'deepseek', 'together', 'anthropic', 'azure', 'gemini', 'gemini_compatible', 'bedrock', 'vertex', 'custom'])
      expect(keys).toContain(k);
    for (const p of AI_PROVIDER_PRESETS) {
      expect(aiProviderStyleOf({ endpoint_url: p.endpoint_url, style: p.style })).toBe(p.style);
      if (p.kind === 'external' && p.key !== 'custom') expect(p.endpoint_url.startsWith('https://')).toBe(true);
      if (p.key === 'custom' || p.key === 'custom_local') expect(p.endpoint_url).toBe('');
    }
  });
  it('style is detected from the host, and the explicit admin style wins', () => {
    expect(aiProviderStyleOf({ endpoint_url: 'https://openrouter.ai/api/v1' })).toBe('openrouter');
    expect(aiProviderStyleOf({ endpoint_url: 'https://generativelanguage.googleapis.com/v1beta' })).toBe('gemini');
    expect(aiProviderStyleOf({ endpoint_url: 'https://generativelanguage.googleapis.com/v1beta/openai' })).toBe('openai_compatible');
    expect(aiProviderStyleOf({ endpoint_url: 'https://bedrock-runtime.eu-west-1.amazonaws.com' })).toBe('bedrock');
    expect(aiProviderStyleOf({ endpoint_url: 'https://us-central1-aiplatform.googleapis.com' })).toBe('vertex');
    expect(aiProviderStyleOf({ endpoint_url: 'https://res.openai.azure.com/openai/deployments/d' })).toBe('azure_openai');
    expect(aiProviderStyleOf({ endpoint_url: 'https://api.anthropic.com/v1' })).toBe('anthropic');
    expect(aiProviderStyleOf({ endpoint_url: 'https://api.groq.com/openai/v1' })).toBe('openai_compatible');
    expect(aiProviderStyleOf({ endpoint_url: 'https://example.com/v1', style: 'bedrock' })).toBe('bedrock');
    expect(aiProviderStyleOf({ endpoint_url: 'https://example.com/v1', style: 'bogus' })).toBe('openai_compatible');
  });
});

describe('chat shapes', () => {
  it('OpenRouter is compatible plus attribution, tested end to end on the fake provider', async () => {
    const seen = await fakeProvider(() => sseRes(['{"choices":[{"delta":{"content":"OK"}}]}', '[DONE]']));
    const p = cfg({ endpoint_url: `http://127.0.0.1:${port}/api/v1`, style: 'openrouter' });
    const reply = await callModel('local', p, 'openai/gpt-x', 'sk-or-test', 'hi');
    expect(reply.text).toBe('OK');
    expect(seen[0]!.url).toBe(`http://127.0.0.1:${port}/api/v1/chat/completions`);
    const headers = seen[0]!.init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer sk-or-test');
    expect(headers['x-title']).toBeTruthy();
    expect(JSON.parse(String(seen[0]!.init.body)).model).toBe('openai/gpt-x');
  });
  it('native Gemini uses generateContent with x-goog-api-key and reads candidate parts', async () => {
    const seen = await fakeProvider(() => sseRes(['{"candidates":[{"content":{"parts":[{"text":"مرحبا"}]}}]}']));
    const p = cfg({ style: 'gemini' });
    const reply = await callModel('local', p, 'gemini-x', 'g-key', 'hi', { temperature: 0.2 });
    expect(reply.text).toBe('مرحبا');
    expect(seen[0]!.url).toContain('/models/gemini-x:streamGenerateContent?alt=sse');
    expect((seen[0]!.init.headers as Record<string, string>)['x-goog-api-key']).toBe('g-key');
    const body = JSON.parse(String(seen[0]!.init.body));
    expect(body.contents[0].parts[0].text).toBe('hi');
    expect(body.generationConfig.temperature).toBe(0.2);
  });
  it('Azure chat keeps api-key + api-version and no Bearer', () => {
    const s = chatRequest(cfg({ endpoint_url: 'https://res.openai.azure.com/openai/deployments/dep', style: 'azure_openai' }), 'dep', 'k', 'hi');
    expect(s.url).toContain('/chat/completions?api-version=');
    expect(s.headers['api-key']).toBe('k');
    expect(s.headers.authorization).toBeUndefined();
  });
});

describe('AWS Bedrock SigV4', () => {
  const p = cfg({ endpoint_url: 'https://bedrock-runtime.us-east-1.amazonaws.com', style: 'bedrock', region: 'us-east-1', access_key_id: 'AKIDEXAMPLE' });
  it('signs the Converse request deterministically', () => {
    const now = new Date('2026-12-17T12:00:00Z');
    const a = chatRequest(p, 'anthropic.claude-x', 'secret-example', 'hi', [], undefined, now);
    const b = chatRequest(p, 'anthropic.claude-x', 'secret-example', 'hi', [], undefined, now);
    expect(a.url).toBe('https://bedrock-runtime.us-east-1.amazonaws.com/model/anthropic.claude-x/converse');
    expect(a.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261217\/us-east-1\/bedrock\/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$/);
    expect(a.headers.authorization).toBe(b.headers.authorization);
    expect(a.headers['x-amz-date']).toBe('20261217T120000Z');
    expect(JSON.parse(a.body).messages[0].content[0].text).toBe('hi');
    const other = signSigV4({ method: 'POST', url: a.url, headers: { 'content-type': 'application/json' }, body: 'different' },
      { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret-example' }, 'us-east-1', 'bedrock', now);
    expect(other.authorization).not.toBe(a.headers.authorization);
  });
  it('a session token from the key JSON is signed in, and the fake Converse reply is read', async () => {
    const seen = await fakeProvider(() => jsonRes({ output: { message: { content: [{ text: 'OK' }] } } }));
    const local = cfg({ style: 'bedrock', region: 'eu-west-1', access_key_id: 'AKIDEXAMPLE' });
    const key = JSON.stringify({ secret_access_key: 'secret-example', session_token: 'tok-1' });
    const reply = await callModel('local', local, 'model-x', key, 'hi');
    expect(reply.text).toBe('OK');
    const headers = seen[0]!.init.headers as Record<string, string>;
    expect(headers['x-amz-security-token']).toBe('tok-1');
    expect(headers.authorization).toContain('/eu-west-1/bedrock/aws4_request');
    expect(headers.authorization).toContain('x-amz-security-token');
  });
  it('refuses without credentials or region instead of sending an unsigned call', async () => {
    await fakeProvider(() => jsonRes({}));
    await expect(callModel('local', cfg({ style: 'bedrock', region: 'us-east-1' }), 'm', 'secret-only', 'hi')).rejects.toThrow(/access key id/);
    await expect(callModel('local', cfg({ style: 'bedrock', access_key_id: 'AKID' }), 'm', 'secret', 'hi')).rejects.toThrow(/region/);
    await expect(callModel('local', cfg({ style: 'bedrock', region: 'us-east-1', access_key_id: 'AKID' }), 'm', null, 'hi')).rejects.toThrow(/access key id/);
  });
});

describe('Google Vertex OAuth', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sa = JSON.stringify({
    client_email: 'svc@proj.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    token_uri: 'https://oauth2.googleapis.com/token',
  });
  it('exchanges the service-account JWT for a token, caches it, and shapes generateContent as Bearer', async () => {
    const { seen, fetchImpl } = stubFetch(() => jsonRes({ access_token: 'ya29.fake', expires_in: 3600 }));
    const token = await vertexAccessToken(sa, 5000, fetchImpl);
    expect(token).toBe('ya29.fake');
    expect(seen).toHaveLength(1);
    expect(new URL(seen[0]!.url).hostname).toBe('oauth2.googleapis.com');
    const grant = new URLSearchParams(String(seen[0]!.init.body));
    expect(grant.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const claims = JSON.parse(Buffer.from(grant.get('assertion')!.split('.')[1]!, 'base64url').toString());
    expect(claims.iss).toBe('svc@proj.iam.gserviceaccount.com');
    expect(claims.scope).toContain('cloud-platform');
    // Second mint reuses the cached token: no second OAuth exchange.
    expect(await vertexAccessToken(sa, 5000, fetchImpl)).toBe('ya29.fake');
    expect(seen).toHaveLength(1);
    const p = cfg({ style: 'vertex', vertex_project: 'my-proj', vertex_location: 'europe-west1' });
    const shape = chatRequest(p, 'gemini-x', token, 'hi');
    expect(shape.url).toBe('https://europe-west1-aiplatform.googleapis.com/v1/projects/my-proj/locations/europe-west1/publishers/google/models/gemini-x:streamGenerateContent?alt=sse');
    expect(shape.headers.authorization).toBe('Bearer ya29.fake');
  });
  it('a bare access token shapes the call, a missing project is refused, and a local provider can never reach Vertex', async () => {
    const p = cfg({ style: 'vertex', vertex_project: 'my-proj', vertex_location: 'us-central1' });
    expect(chatRequest(p, 'gemini-x', 'ya29.ready', 'hi').headers.authorization).toBe('Bearer ya29.ready');
    expect(() => chatRequest(cfg({ style: 'vertex' }), 'gemini-x', 'ya29.ready', 'hi')).toThrow(/project/);
    // The constructed googleapis host is public, so the local address rule refuses before
    // any prompt or secret leaves (the external provider is the Vertex door).
    await expect(callModel('local', p, 'gemini-x', 'ya29.ready', 'hi')).rejects.toThrow(/endpoint:/);
    await expect(vertexAccessToken(null, 1000, noFetch)).rejects.toThrow(/service-account|access token/);
  });
  it('an OAuth refusal surfaces as an error, never a silent unauthenticated call', async () => {
    const { fetchImpl } = stubFetch(() => jsonRes({ error: 'invalid_grant' }, 400));
    await expect(vertexAccessToken(sa, 5000, fetchImpl)).rejects.toThrow(/oauth http 400/);
  });
});

describe('embeddings shapes', () => {
  it('Azure embeddings use api-key + api-version and the embeddings deployment', async () => {
    const seen = await fakeProvider(() => jsonRes({ data: [{ embedding: [0.1, 0.2] }] }));
    const p = cfg({ style: 'azure_openai', embeddings_model: 'emb-dep' });
    // endpoint carries the chat deployment; the embeddings deployment replaces it
    const local = { ...p, endpoint_url: `http://127.0.0.1:${port}/openai/deployments/chat-dep` };
    const r = await callEmbeddings('local', local, 'emb-dep', 'k', 'text');
    expect(r.vector).toEqual([0.1, 0.2]);
    expect(seen[0]!.url).toContain('/openai/deployments/emb-dep/embeddings?api-version=');
    expect((seen[0]!.init.headers as Record<string, string>)['api-key']).toBe('k');
    expect((seen[0]!.init.headers as Record<string, string>).authorization).toBeUndefined();
  });
  it('Anthropic embeddings refuse clearly, and work through a separate embeddings endpoint', async () => {
    expect(() => embeddingsRequest(cfg({ style: 'anthropic' }), 'voyage-3', 'k', 'text')).toThrow(/unsupported for anthropic/);
    const seen = await fakeProvider(() => jsonRes({ data: [{ embedding: [1, 2, 3] }] }));
    const p = cfg({ style: 'anthropic', embeddings_endpoint_url: `http://127.0.0.1:${port}/emb/v1` });
    const r = await callEmbeddings('local', p, 'voyage-3', 'voyage-key', 'text');
    expect(r.vector).toEqual([1, 2, 3]);
    expect(seen[0]!.url).toBe(`http://127.0.0.1:${port}/emb/v1/embeddings`);
    expect(seen[0]!.init.headers.authorization).toBe('Bearer voyage-key');
    // A separate embeddings host on another origin never receives the chat provider's key.
    const other = embeddingsRequest(
      cfg({ style: 'anthropic', endpoint_url: 'https://api.anthropic.com/v1', embeddings_endpoint_url: 'https://api.voyageai.com/v1' }),
      'voyage-3', 'anthropic-key', 'text');
    expect(other.url).toBe('https://api.voyageai.com/v1/embeddings');
    expect(other.headers.authorization).toBeUndefined();
  });
  it('native Gemini, Vertex and Bedrock embeddings read their own reply shapes', async () => {
    await fakeProvider((url) => url.includes(':embedContent')
      ? jsonRes({ embedding: { values: [0.5, 0.6] } })
      : jsonRes({ embedding: [0.9, 1.0] }));
    expect((await callEmbeddings('local', cfg({ style: 'gemini' }), 'text-embedding-x', 'k', 't')).vector).toEqual([0.5, 0.6]);
    const vertex = embeddingsRequest(cfg({ style: 'vertex', vertex_project: 'p1' }), 'text-embedding-x', 'ya29.ready', 't');
    expect(vertex.url).toContain(':predict');
    expect(vertex.headers.authorization).toBe('Bearer ya29.ready');
    expect(embeddingsVector('vertex', 'text-embedding-x', { predictions: [{ embeddings: { values: [0.7, 0.8] } }] })).toEqual([0.7, 0.8]);
    const bedrock = cfg({ style: 'bedrock', region: 'us-east-1', access_key_id: 'AKID' });
    expect((await callEmbeddings('local', bedrock, 'amazon.titan-embed-text-v2:0', 'secret', 't')).vector).toEqual([0.9, 1.0]);
    const cohere = embeddingsRequest(bedrock, 'cohere.embed-english-v3', 'secret', 't');
    expect(JSON.parse(cohere.body).texts).toEqual(['t']);
    expect(cohere.headers.authorization).toContain('AWS4-HMAC-SHA256');
  });
  it('the dedicated embeddings key goes only to the embeddings endpoint; fallback is explicit and same-origin only', async () => {
    const separate = cfg({ style: 'anthropic', endpoint_url: 'https://api.anthropic.com/v1', embeddings_endpoint_url: 'https://api.voyageai.com/v1' });
    // Dedicated slot filled: its key, and only its key, reaches the embeddings host.
    const dedicated = embeddingsRequest(separate, 'voyage-3', 'anthropic-key', 'text', new Date(), 'voyage-key');
    expect(dedicated.headers.authorization).toBe('Bearer voyage-key');
    expect(embeddingsKeySource(separate, true, true)).toBe('dedicated');
    // No dedicated key, cross-origin: the provider key never travels, fallback on or off.
    expect(embeddingsRequest(separate, 'voyage-3', 'anthropic-key', 'text').headers.authorization).toBeUndefined();
    expect(embeddingsKeySource(separate, true, false)).toBe('none');
    // Same-origin separate endpoint: explicit fallback on (default) sends the provider key...
    const sameOrigin = cfg({ style: 'anthropic', embeddings_endpoint_url: `http://127.0.0.1:${port}/emb/v1` });
    expect(embeddingsKeySource(sameOrigin, true, false)).toBe('provider_fallback');
    expect(embeddingsRequest(sameOrigin, 'voyage-3', 'chat-key', 'text').headers.authorization).toBe('Bearer chat-key');
    // ...and the dedicated key wins over the fallback when both exist.
    expect(embeddingsRequest(sameOrigin, 'voyage-3', 'chat-key', 'text', new Date(), 'emb-key').headers.authorization).toBe('Bearer emb-key');
    // Fallback explicitly off: no key is sent until the dedicated slot is filled.
    const noFallback = { ...sameOrigin, embeddings_key_fallback: false };
    expect(embeddingsKeySource(noFallback, true, false)).toBe('none');
    expect(embeddingsRequest(noFallback, 'voyage-3', 'chat-key', 'text').headers.authorization).toBeUndefined();
    // No separate endpoint: the provider shape and key; the dedicated key is never sent there.
    const plain = cfg({ style: 'openai_compatible' });
    expect(embeddingsKeySource(plain, true, true)).toBe('provider');
    expect(embeddingsRequest(plain, 'emb', 'chat-key', 'text', new Date(), 'emb-key').headers.authorization).toBe('Bearer chat-key');
    expect(embeddingsKeySource(cfg({ style: 'anthropic' }), true, true)).toBe('none');
    expect(embeddingsKeySource(plain, false, false)).toBe('none');
    // End to end through the client: the dedicated key reaches the loopback embeddings host.
    const seen = await fakeProvider(() => jsonRes({ data: [{ embedding: [3, 2, 1] }] }));
    const p = cfg({ style: 'anthropic', embeddings_endpoint_url: `http://127.0.0.1:${port}/emb/v1` });
    const r = await callEmbeddings('local', p, 'voyage-3', 'chat-key', 'text', 'emb-key');
    expect(r.vector).toEqual([3, 2, 1]);
    expect(seen[0]!.init.headers.authorization).toBe('Bearer emb-key');
  });
  it('an empty or malformed embeddings reply is an error', async () => {
    await fakeProvider(() => jsonRes({ data: [{ embedding: [] }] }));
    await expect(callEmbeddings('local', cfg({ style: 'openrouter' }), 'm', 'k', 't')).rejects.toThrow(/empty reply/);
    await fakeProvider(() => jsonRes({ error: 'nope' }, 401));
    await expect(callEmbeddings('local', cfg({ style: 'openai_compatible' }), 'm', 'bad', 't')).rejects.toThrow(/http 401/);
  });
});

describe('model discovery', () => {
  it('compatible/OpenRouter and Anthropic list /models with their own auth', async () => {
    const seen = await fakeProvider(() => jsonRes({ data: [{ id: 'a/model' }, { id: 'b/model' }, { id: 'a/model' }] }));
    const found = await discoverProviderModels('local', cfg({ style: 'openrouter' }), 'sk-or');
    expect(found.style).toBe('openrouter'); expect(found.models).toEqual(['a/model', 'b/model']);
    expect(found.pages).toBe(1); expect(found.truncated).toBe(false); expect(found.catalogue).toHaveLength(2);
    expect(seen[0]!.url).toBe(`http://127.0.0.1:${port}/v1/models`);
    const anthropic = discoveryRequest(cfg({ endpoint_url: 'https://api.anthropic.com/v1' }), 'k');
    expect(anthropic.url).toBe('https://api.anthropic.com/v1/models?limit=100');
    expect(anthropic.headers['x-api-key']).toBe('k');
    expect(anthropic.headers['anthropic-version']).toBe('2023-06-01');
  });
  it('Azure, Gemini, Bedrock and Vertex discovery shapes and parsing', () => {
    const azure = discoveryRequest(cfg({ endpoint_url: 'https://res.openai.azure.com/openai/deployments/dep' }), 'k');
    expect(azure.url).toContain('https://res.openai.azure.com/openai/models?api-version=');
    expect(azure.headers['api-key']).toBe('k');
    const gemini = discoveryRequest(cfg({ endpoint_url: 'https://generativelanguage.googleapis.com/v1beta' }), 'k');
    expect(gemini.headers['x-goog-api-key']).toBe('k');
    expect(discoveryCatalogue('gemini', { models: [
      { name: 'models/gemini-x', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/embed-y', supportedGenerationMethods: ['embedContent'] },
    ] }).models.map((m) => m.id)).toEqual(['gemini-x']);
    const bedrock = discoveryRequest(cfg({ endpoint_url: 'https://bedrock-runtime.us-east-1.amazonaws.com', access_key_id: 'AKID' }), 'secret');
    expect(bedrock.url).toBe('https://bedrock.us-east-1.amazonaws.com/foundation-models');
    expect(bedrock.headers.authorization).toContain('AWS4-HMAC-SHA256');
    expect(discoveryCatalogue('bedrock', { modelSummaries: [
      { modelId: 'anthropic.claude-x', outputModalities: ['TEXT'] },
      { modelId: 'amazon.titan-embed', outputModalities: ['EMBEDDING'] },
    ] }).models.map((m) => m.id)).toEqual(['anthropic.claude-x']);
    const vertex = discoveryRequest(cfg({ style: 'vertex', vertex_project: 'p1', vertex_location: 'us-central1' }), 'ya29.ready');
    expect(vertex.url).toContain('/publishers/google/models');
    expect(discoveryCatalogue('vertex', { publisherModels: [{ name: 'publishers/google/models/gemini-x' }] }).models.map((m) => m.id)).toEqual(['gemini-x']);
  });
  it('discovery failures are errors: http refusal and an empty list', async () => {
    await fakeProvider(() => jsonRes({ error: 'unauthorized' }, 401));
    await expect(discoverProviderModels('local', cfg({ style: 'openai_compatible' }), 'bad')).rejects.toThrow(/http 401/);
    await fakeProvider(() => jsonRes({ data: [] }));
    await expect(discoverProviderModels('local', cfg({ style: 'openai_compatible' }), 'k')).rejects.toThrow(/empty reply/);
  });
});

describe('malformed adapter input fails closed (SKILLS-FIX-20261218-27)', () => {
  it('a malformed endpoint URL detects no provider host, and an explicit style still wins', () => {
    expect(aiProviderStyleOf({ endpoint_url: 'not a url' })).toBe('openai_compatible');
    expect(aiProviderStyleOf({ endpoint_url: 'not a url', style: 'bedrock' })).toBe('bedrock');
    expect(aiProviderStyleOf({ endpoint_url: 'https://bedrock-runtime.eu-west-1.amazonaws.com' })).toBe('bedrock');
  });
  it('malformed Bedrock key JSON is refused, never signed with a partial secret', () => {
    expect(bedrockCredentials(cfg({ access_key_id: 'AKID' }), '{not json')).toBeNull();
    expect(bedrockCredentials(cfg({ access_key_id: 'AKID' }), '{"secret_access_key":""}')).toBeNull();
    expect(bedrockCredentials(cfg({}), 'bare-secret')).toBeNull();
    expect(bedrockCredentials(cfg({ access_key_id: 'AKID' }), null)).toBeNull();
  });
  it('a Vertex key that is neither service-account JSON nor a token is refused', async () => {
    await expect(vertexAccessToken(null, 1000, noFetch)).rejects.toThrow(/no service-account/);
    await expect(vertexAccessToken('   ', 1000, noFetch)).rejects.toThrow(/no service-account/);
    await expect(vertexAccessToken('{"client_email":"a@b.c"}', 1000, noFetch)).resolves.toBe('{"client_email":"a@b.c"}');
  });
});

describe('endpoint pinning and bounded retry (item 21)', () => {
  it('resolves once and pins: the kind rule binds every answer, redirects never carry the key', async () => {
    await expect(resolvePinnedUrl('https://127.0.0.1/v1', { schemes: ['https'], address: 'public' })).resolves.toEqual({ error: 'address not allowed' });
    await expect(resolvePinnedUrl('http://8.8.8.8/v1', { schemes: ['http', 'https'], address: 'private' })).resolves.toEqual({ error: 'not a private address' });
    let targetHit = false;
    const target = createServer((_q, r) => { targetHit = true; r.end('x'); });
    await new Promise<void>((r) => target.listen(0, '127.0.0.1', r));
    const seen = await fakeProvider(() => new Response('', { status: 302, headers: { location: `http://127.0.0.1:${(target.address() as { port: number }).port}/v1/chat/completions` } }));
    await expect(callModel('local', cfg({ style: 'openai_compatible' }), 'm1', 'sk-fake-key', 'hi')).rejects.toThrow('http 302');
    expect(seen.length).toBe(1); // a redirect is a refusal, never retried, never followed
    expect(targetHit).toBe(false);
    await new Promise((r) => target.close(r));
  });

  it('retries transient gateway failures inside the budget and reports the attempts', async () => {
    let n = 0;
    await fakeProvider(() => {
      n += 1;
      return n < 3 ? new Response('busy', { status: 503 }) : sseRes(['{"choices":[{"delta":{"content":"hi"}}]}', '[DONE]']);
    });
    const reply = await callModel('local', cfg({ style: 'openai_compatible' }), 'm1', 'sk-fake', 'hello');
    expect(reply.text).toBe('hi');
    expect(reply.attempts).toBe(3);
    // Unit seam: exhaustion carries the attempt count and no secret material.
    const err = await withAiRetry(10_000, async () => { throw new AiHttpError(429, 10); }, { sleep: async () => undefined }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiHttpError);
    expect((err as AiHttpError).attempts).toBe(3);
    expect((err as Error).message).toBe('http 429');
  });

  it('never retries after a token streamed, even with no onToken listener', async () => {
    let hits = 0;
    const dying = createServer((req, res) => {
      hits += 1;
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"partial"}}]}\n');
        setTimeout(() => res.socket?.destroy(), 20);
      });
    });
    await new Promise<void>((r) => dying.listen(0, '127.0.0.1', r));
    port = (dying.address() as { port: number }).port;
    // No onToken: the shape most service calls use. A retry here would bill a second generation.
    await expect(callModel('local', cfg({ style: 'openai_compatible' }), 'm1', 'sk-fake', 'hi')).rejects.toThrow();
    expect(hits).toBe(1);
    await new Promise((r) => dying.close(r));
  });

  it('honours Retry-After in both forms and keeps the endpoint rule texts', async () => {
    expect(retryAfterOf({ 'retry-after': '7' })).toBe(7);
    const date = new Date(Date.now() + 3000).toUTCString();
    expect(retryAfterOf({ 'retry-after': date })).toBeGreaterThanOrEqual(2);
    expect(retryAfterOf({ 'retry-after': date })).toBeLessThanOrEqual(3);
    expect(retryAfterOf({ 'retry-after': 'nonsense' })).toBeUndefined();
    await expect(checkAiEndpoint('external', 'http://8.8.8.8/v1')).resolves.toBe('https only');
    await expect(checkAiEndpoint('external', 'https://127.0.0.1/v1')).resolves.toBe('address not allowed');
    await expect(checkAiEndpoint('local', 'http://8.8.8.8/v1')).resolves.toBe('not a private address');
    await expect(checkAiEndpoint('local', 'http://127.0.0.1:11434/v1')).resolves.toBeNull();
    await expect(checkAiEndpoint('external', 'https://user:pass@8.8.8.8/v1')).resolves.toBe('no credentials in the URL');
  });

  it('SSRF negatives: metadata and private targets never pass the external rule', async () => {
    await expect(checkAiEndpoint('external', 'https://169.254.169.254/latest/meta-data')).resolves.toBe('address not allowed');
    await expect(checkAiEndpoint('external', 'https://10.0.0.5/v1')).resolves.toBe('address not allowed');
    await expect(checkAiEndpoint('external', 'https://[::1]/v1')).resolves.toBe('address not allowed');
    await expect(checkAiEndpoint('local', 'http://169.254.169.254/latest/meta-data')).resolves.toBe('not a private address');
    await expect(checkAiEndpoint('local', 'http://[fe80::1]/v1')).resolves.toBe('not a private address');
    await expect(checkAiEndpoint('local', 'http://0.0.0.0/v1')).resolves.toBe('not a private address');
    await expect(checkAiEndpoint('local', 'http://192.168.1.50:11434/v1')).resolves.toBeNull();
    await expect(checkAiEndpoint('local', 'http://[fd00::1]:11434/v1')).resolves.toBeNull();
    await expect(resolvePinnedUrl('https://0.0.0.0/v1', { schemes: ['https'], address: 'public' })).resolves.toEqual({ error: 'address not allowed' });
    // A steerable Vertex location/project never builds a host for the bearer token.
    expect(vertexTarget({ endpoint_url: 'https://aiplatform.googleapis.com/v1/projects/p1/locations/evil.com' })).toBeNull();
    expect(vertexTarget({ endpoint_url: 'https://us-central1-aiplatform.googleapis.com', vertex_project: 'p1', vertex_location: 'us-central1' })?.base)
      .toBe('https://us-central1-aiplatform.googleapis.com/v1/projects/p1/locations/us-central1');
  });

  it('dedupe: one idempotency key per logical call, unchanged across its retries', async () => {
    let n = 0;
    const seen = await fakeProvider(() => {
      n += 1;
      return n === 1 ? new Response('busy', { status: 503 }) : sseRes(['{"choices":[{"delta":{"content":"hi"}}]}', '[DONE]']);
    });
    const reply = await callModel('local', cfg({ style: 'openai_compatible' }), 'm1', 'sk-fake', 'hello');
    expect(reply.attempts).toBe(2);
    expect(seen.length).toBe(2);
    const keys = seen.map((s) => s.init.headers['idempotency-key']);
    expect(keys[0]).toBe(reply.dedupeKey);
    expect(keys[1]).toBe(reply.dedupeKey);
    // A second logical call mints a fresh key; signed/Google-native styles carry none.
    const seen2 = await fakeProvider(() => sseRes(['{"choices":[{"delta":{"content":"yo"}}]}', '[DONE]']));
    const reply2 = await callModel('local', cfg({ style: 'openai_compatible' }), 'm1', 'sk-fake', 'hello again');
    expect(reply2.dedupeKey).not.toBe(reply.dedupeKey);
    expect(seen2[0]!.init.headers['idempotency-key']).toBe(reply2.dedupeKey);
    expect(dedupeHeaders('bedrock', 'k')).toEqual({});
    expect(dedupeHeaders('vertex', 'k')).toEqual({});
    expect(dedupeHeaders('gemini', 'k')).toEqual({});
    expect(dedupeHeaders('anthropic', 'k')).toEqual({ 'idempotency-key': 'k' });
  });

  it('embeddings retries carry the same dedupe key and report it for the delivery log', async () => {
    let n = 0;
    const seen = await fakeProvider(() => {
      n += 1;
      return n === 1 ? new Response('busy', { status: 502 }) : jsonRes({ data: [{ embedding: [0.1, 0.2] }] });
    });
    const reply = await callEmbeddings('local', cfg({ style: 'openai_compatible', embeddings_model: 'e1' }), 'e1', 'sk-fake', 'ping');
    expect(reply.attempts).toBe(2);
    expect(seen.map((s) => s.init.headers['idempotency-key'])).toEqual([reply.dedupeKey, reply.dedupeKey]);
  });
});

describe('discovery pagination, field mapping and conflicts (package 38)', () => {
  it('native cursors: Anthropic after_id, Gemini/Vertex pageToken, same-origin nextLink only', () => {
    expect(discoveryNextCursor('anthropic', { has_more: true, last_id: 'm9' })).toBe('m9');
    expect(discoveryNextCursor('anthropic', { has_more: false, last_id: 'm9' })).toBeNull();
    expect(discoveryNextCursor('gemini', { nextPageToken: 'tok' })).toBe('tok');
    expect(discoveryNextCursor('vertex', { nextPageToken: 'tok2' })).toBe('tok2');
    expect(discoveryNextCursor('bedrock', { nextPageToken: 'tok' })).toBeNull();
    const a = discoveryRequest(cfg({ endpoint_url: 'https://api.anthropic.com/v1' }), 'k', new Date(), 'm9');
    expect(a.url).toBe('https://api.anthropic.com/v1/models?limit=100&after_id=m9');
    const g = discoveryRequest(cfg({ endpoint_url: 'https://generativelanguage.googleapis.com/v1beta' }), 'k', new Date(), 't o k');
    expect(g.url).toContain('pageToken=t%20o%20k');
    expect(() => discoveryRequest(cfg({ style: 'openai_compatible' }), 'k', new Date(),
      'https://evil.example/models')).toThrow(/leaves the provider origin/);
  });
  it('follows every page to the last, dedupes and reports conflicts', async () => {
    const seen = await fakeProvider((url) => url.includes('after_id=m2')
      ? jsonRes({ data: [{ id: 'm2', display_name: 'Two (renamed)' }, { id: 'm3', display_name: 'Three' }], has_more: false, last_id: 'm3' })
      : jsonRes({ data: [{ id: 'm1', display_name: 'One' }, { id: 'm2', display_name: 'Two' }], has_more: true, last_id: 'm2' }));
    const found = await discoverProviderModels('local', cfg({ style: 'anthropic' }), 'k');
    expect(found.models).toEqual(['m1', 'm2', 'm3']);
    expect(found.pages).toBe(2); expect(found.truncated).toBe(false);
    expect(seen).toHaveLength(2);
    expect(found.conflicts).toEqual([{ id: 'm2', field: 'name', kept: 'Two', rejected: 'Two (renamed)' }]);
    expect(found.catalogue[0]).toMatchObject({ id: 'm1', name: 'One' });
  });
  it('a repeated cursor fails closed instead of looping', async () => {
    await fakeProvider(() => jsonRes({ data: [{ id: 'm1' }], has_more: true, last_id: 'm1' }));
    await expect(discoverProviderModels('local', cfg({ style: 'anthropic' }), 'k'))
      .rejects.toThrow(/cursor repeated/);
  });
  it('native field mapping per style, custom mapping over display fields, id never remapped', () => {
    const gem = discoveryCatalogue('gemini', { models: [{ name: 'models/g-x', displayName: 'G X',
      inputTokenLimit: 1048576, supportedGenerationMethods: ['generateContent'] }] });
    expect(gem.models[0]).toEqual({ id: 'g-x', name: 'G X', owner: '', context_tokens: 1048576,
      capabilities: ['generateContent'], status: '' });
    const bed = discoveryCatalogue('bedrock', { modelSummaries: [{ modelId: 'a.b', modelName: 'B',
      providerName: 'Anthropic', outputModalities: ['TEXT'], modelLifecycle: { status: 'ACTIVE' } }] });
    expect(bed.models[0]).toMatchObject({ id: 'a.b', name: 'B', owner: 'Anthropic', status: 'ACTIVE' });
    const custom = discoveryCatalogue('openai_compatible',
      { data: [{ id: 'real-id', label: 'Label', limits: { ctx: 8192 }, alias: 'other-id' }] },
      { name: 'label', context_tokens: 'limits.ctx', id: 'alias' });
    expect(custom.models[0]).toMatchObject({ id: 'real-id', name: 'Label', context_tokens: 8192 });
    expect(custom.conflicts).toEqual([{ id: 'real-id', field: 'id', kept: 'real-id', rejected: 'other-id' }]);
    expect(validDiscoveryFieldMap({ name: '__proto__.x' })).toBe(false);
    expect(validDiscoveryFieldMap({ secret: 'api_key' })).toBe(false);
    expect(validDiscoveryFieldMap({ name: 'display_name' })).toBe(true);
  });

  it('pagination has no page or model cap: 25 pages and 750 models all arrive', async () => {
    await fakeProvider((url) => {
      const after = new URL(url).searchParams.get('after_id');
      const page = after ? Number(after.slice(1)) / 30 : 0;
      const data = Array.from({ length: 30 }, (_, i) => ({ id: `m${page * 30 + i + 1}` }));
      return jsonRes({ data, has_more: page < 24, last_id: data[data.length - 1]!.id });
    });
    const found = await discoverProviderModels('local', cfg({ style: 'anthropic' }), 'k');
    expect(found.pages).toBe(25);
    expect(found.models).toHaveLength(750);
    expect(found.models[749]).toBe('m750');
    expect(found.truncated).toBe(false);
  });
  it('conflicts are reported in full beyond 100 and merge keeps every model beyond 500', () => {
    const into = { models: [] as { id: string; name: string; owner: string; context_tokens: number | null; capabilities: string[]; status: string }[],
      conflicts: [] as { id: string; field: string; kept: string; rejected: string }[] };
    const page = { models: Array.from({ length: 600 }, (_, i) => ({ id: `x${i}`, name: `X${i}`, owner: '', context_tokens: null, capabilities: [], status: '' })),
      conflicts: Array.from({ length: 150 }, (_, i) => ({ id: `x${i}`, field: 'name', kept: 'a', rejected: 'b' })) };
    mergeDiscoveryPage(into, page);
    expect(into.models).toHaveLength(600);
    expect(into.conflicts).toHaveLength(150);
    const dup = discoveryCatalogue('openai_compatible', { data: Array.from({ length: 600 }, (_, i) => ({ id: `d${i}` })) });
    expect(dup.models).toHaveLength(600);
  });
});
