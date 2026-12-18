import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { callEmbeddings, callModel, discoverProviderModels, type AiProviderCfg } from '../src/ai/ai.client';
import {
  AI_PROVIDER_PRESETS, aiProviderStyleOf, bedrockCredentials, chatRequest, clearVertexTokenCache, discoveryModels,
  discoveryRequest, embeddingsRequest, signSigV4, vertexAccessToken,
} from '../src/ai/ai-providers';

/**
 * 12411 provider adapters against a fake provider: the exact wire shape of every style
 * (OpenRouter/compatible, Anthropic, Azure, native Gemini, Bedrock SigV4, Vertex OAuth),
 * embeddings shapes, model discovery, and the refusals. No network, no real key: fetch is
 * stubbed and the endpoint is a loopback address with an explicit style, so the endpoint rule
 * passes exactly as it does for a local server while the adapter shape is the external one.
 */
const cfg = (over: Partial<AiProviderCfg>): AiProviderCfg => ({
  endpoint_url: 'http://127.0.0.1:9999/v1', models: ['m1'], default_model: 'm1', timeout_ms: 30000, embeddings_model: '', ...over,
});
const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const sseRes = (lines: string[]) => new Response(lines.map((l) => `data: ${l}\n`).join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } });

interface Seen { url: string; init: RequestInit }
function fakeProvider(handler: (url: string, init: RequestInit) => Response): Seen[] {
  const seen: Seen[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    seen.push({ url: String(url), init });
    return handler(String(url), init);
  });
  return seen;
}
afterEach(() => { vi.unstubAllGlobals(); clearVertexTokenCache(); });

describe('provider presets and style detection', () => {
  it('the catalogue covers local, compatible, OpenRouter, Anthropic, Azure, Gemini, Bedrock and Vertex', () => {
    const keys = AI_PROVIDER_PRESETS.map((p) => p.key);
    for (const k of ['ollama', 'lmstudio', 'vllm', 'openai', 'openrouter', 'groq', 'mistral', 'deepseek', 'together', 'anthropic', 'azure', 'gemini', 'gemini_compatible', 'bedrock', 'vertex'])
      expect(keys).toContain(k);
    for (const p of AI_PROVIDER_PRESETS) {
      expect(aiProviderStyleOf({ endpoint_url: p.endpoint_url, style: p.style })).toBe(p.style);
      if (p.kind === 'external') expect(p.endpoint_url.startsWith('https://')).toBe(true);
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
    const seen = fakeProvider(() => sseRes(['{"choices":[{"delta":{"content":"OK"}}]}', '[DONE]']));
    const p = cfg({ endpoint_url: 'http://127.0.0.1:9999/api/v1', style: 'openrouter' });
    const reply = await callModel('local', p, 'openai/gpt-x', 'sk-or-test', 'hi');
    expect(reply.text).toBe('OK');
    expect(seen[0]!.url).toBe('http://127.0.0.1:9999/api/v1/chat/completions');
    const headers = seen[0]!.init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer sk-or-test');
    expect(headers['x-title']).toBeTruthy();
    expect(JSON.parse(String(seen[0]!.init.body)).model).toBe('openai/gpt-x');
  });
  it('native Gemini uses generateContent with x-goog-api-key and reads candidate parts', async () => {
    const seen = fakeProvider(() => sseRes(['{"candidates":[{"content":{"parts":[{"text":"مرحبا"}]}}]}']));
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
    const seen = fakeProvider(() => jsonRes({ output: { message: { content: [{ text: 'OK' }] } } }));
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
    fakeProvider(() => jsonRes({}));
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
  it('exchanges the service-account JWT for a token, then calls generateContent as Bearer', async () => {
    const seen = fakeProvider((url) => url.includes('oauth2.googleapis.com')
      ? jsonRes({ access_token: 'ya29.fake', expires_in: 3600 })
      : sseRes(['{"candidates":[{"content":{"parts":[{"text":"OK"}]}}]}']));
    const p = cfg({ style: 'vertex', vertex_project: 'my-proj', vertex_location: 'europe-west1' });
    const reply = await callModel('local', p, 'gemini-x', sa, 'hi');
    expect(reply.text).toBe('OK');
    expect(seen).toHaveLength(2);
    const grant = new URLSearchParams(String(seen[0]!.init.body));
    expect(grant.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const claims = JSON.parse(Buffer.from(grant.get('assertion')!.split('.')[1]!, 'base64url').toString());
    expect(claims.iss).toBe('svc@proj.iam.gserviceaccount.com');
    expect(claims.scope).toContain('cloud-platform');
    expect(seen[1]!.url).toBe('https://europe-west1-aiplatform.googleapis.com/v1/projects/my-proj/locations/europe-west1/publishers/google/models/gemini-x:streamGenerateContent?alt=sse');
    expect((seen[1]!.init.headers as Record<string, string>).authorization).toBe('Bearer ya29.fake');
    // Second call reuses the cached token: no second OAuth exchange.
    await callModel('local', p, 'gemini-x', sa, 'hi again');
    expect(seen.filter((x) => x.url.includes('oauth2'))).toHaveLength(1);
  });
  it('a bare access token works, and a missing project is refused', async () => {
    const seen = fakeProvider(() => sseRes(['{"candidates":[{"content":{"parts":[{"text":"OK"}]}}]}']));
    const p = cfg({ style: 'vertex', vertex_project: 'my-proj', vertex_location: 'us-central1' });
    expect((await callModel('local', p, 'gemini-x', 'ya29.ready', 'hi')).text).toBe('OK');
    expect(seen).toHaveLength(1);
    await expect(callModel('local', cfg({ style: 'vertex' }), 'gemini-x', 'ya29.ready', 'hi')).rejects.toThrow(/project/);
    await expect(callModel('local', p, 'gemini-x', null, 'hi')).rejects.toThrow(/service-account|access token/);
  });
  it('an OAuth refusal surfaces as an error, never a silent unauthenticated call', async () => {
    fakeProvider(() => jsonRes({ error: 'invalid_grant' }, 400));
    const p = cfg({ style: 'vertex', vertex_project: 'my-proj' });
    await expect(callModel('local', p, 'gemini-x', sa, 'hi')).rejects.toThrow(/oauth http 400/);
  });
});

describe('embeddings shapes', () => {
  it('Azure embeddings use api-key + api-version and the embeddings deployment', async () => {
    const seen = fakeProvider(() => jsonRes({ data: [{ embedding: [0.1, 0.2] }] }));
    const p = cfg({ style: 'azure_openai', embeddings_model: 'emb-dep' });
    // endpoint carries the chat deployment; the embeddings deployment replaces it
    const local = { ...p, endpoint_url: 'http://127.0.0.1:9999/openai/deployments/chat-dep' };
    const r = await callEmbeddings('local', local, 'emb-dep', 'k', 'text');
    expect(r.vector).toEqual([0.1, 0.2]);
    expect(seen[0]!.url).toContain('/openai/deployments/emb-dep/embeddings?api-version=');
    expect((seen[0]!.init.headers as Record<string, string>)['api-key']).toBe('k');
    expect((seen[0]!.init.headers as Record<string, string>).authorization).toBeUndefined();
  });
  it('Anthropic embeddings refuse clearly, and work through a separate embeddings endpoint', async () => {
    expect(() => embeddingsRequest(cfg({ style: 'anthropic' }), 'voyage-3', 'k', 'text')).toThrow(/unsupported for anthropic/);
    const seen = fakeProvider(() => jsonRes({ data: [{ embedding: [1, 2, 3] }] }));
    const p = cfg({ style: 'anthropic', embeddings_endpoint_url: 'http://127.0.0.1:9998/v1' });
    const r = await callEmbeddings('local', p, 'voyage-3', 'voyage-key', 'text');
    expect(r.vector).toEqual([1, 2, 3]);
    expect(seen[0]!.url).toBe('http://127.0.0.1:9998/v1/embeddings');
    expect((seen[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer voyage-key');
  });
  it('native Gemini, Vertex and Bedrock embeddings read their own reply shapes', async () => {
    fakeProvider((url) => url.includes(':embedContent')
      ? jsonRes({ embedding: { values: [0.5, 0.6] } })
      : url.includes(':predict')
        ? jsonRes({ predictions: [{ embeddings: { values: [0.7, 0.8] } }] })
        : jsonRes({ embedding: [0.9, 1.0] }));
    expect((await callEmbeddings('local', cfg({ style: 'gemini' }), 'text-embedding-x', 'k', 't')).vector).toEqual([0.5, 0.6]);
    expect((await callEmbeddings('local', cfg({ style: 'vertex', vertex_project: 'p1' }), 'text-embedding-x', 'ya29.ready', 't')).vector).toEqual([0.7, 0.8]);
    const bedrock = cfg({ style: 'bedrock', region: 'us-east-1', access_key_id: 'AKID' });
    expect((await callEmbeddings('local', bedrock, 'amazon.titan-embed-text-v2:0', 'secret', 't')).vector).toEqual([0.9, 1.0]);
    const cohere = embeddingsRequest(bedrock, 'cohere.embed-english-v3', 'secret', 't');
    expect(JSON.parse(cohere.body).texts).toEqual(['t']);
    expect(cohere.headers.authorization).toContain('AWS4-HMAC-SHA256');
  });
  it('an empty or malformed embeddings reply is an error', async () => {
    fakeProvider(() => jsonRes({ data: [{ embedding: [] }] }));
    await expect(callEmbeddings('local', cfg({ style: 'openrouter' }), 'm', 'k', 't')).rejects.toThrow(/empty reply/);
    fakeProvider(() => jsonRes({ error: 'nope' }, 401));
    await expect(callEmbeddings('local', cfg({ style: 'openai_compatible' }), 'm', 'bad', 't')).rejects.toThrow(/http 401/);
  });
});

describe('model discovery', () => {
  it('compatible/OpenRouter and Anthropic list /models with their own auth', async () => {
    const seen = fakeProvider(() => jsonRes({ data: [{ id: 'a/model' }, { id: 'b/model' }, { id: 'a/model' }] }));
    const found = await discoverProviderModels('local', cfg({ style: 'openrouter' }), 'sk-or');
    expect(found).toEqual({ style: 'openrouter', models: ['a/model', 'b/model'] });
    expect(seen[0]!.url).toBe('http://127.0.0.1:9999/v1/models');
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
    expect(discoveryModels('gemini', { models: [
      { name: 'models/gemini-x', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/embed-y', supportedGenerationMethods: ['embedContent'] },
    ] })).toEqual(['gemini-x']);
    const bedrock = discoveryRequest(cfg({ endpoint_url: 'https://bedrock-runtime.us-east-1.amazonaws.com', access_key_id: 'AKID' }), 'secret');
    expect(bedrock.url).toBe('https://bedrock.us-east-1.amazonaws.com/foundation-models');
    expect(bedrock.headers.authorization).toContain('AWS4-HMAC-SHA256');
    expect(discoveryModels('bedrock', { modelSummaries: [
      { modelId: 'anthropic.claude-x', outputModalities: ['TEXT'] },
      { modelId: 'amazon.titan-embed', outputModalities: ['EMBEDDING'] },
    ] })).toEqual(['anthropic.claude-x']);
    const vertex = discoveryRequest(cfg({ style: 'vertex', vertex_project: 'p1', vertex_location: 'us-central1' }), 'ya29.ready');
    expect(vertex.url).toContain('/publishers/google/models');
    expect(discoveryModels('vertex', { publisherModels: [{ name: 'publishers/google/models/gemini-x' }] })).toEqual(['gemini-x']);
  });
  it('discovery failures are errors: http refusal and an empty list', async () => {
    fakeProvider(() => jsonRes({ error: 'unauthorized' }, 401));
    await expect(discoverProviderModels('local', cfg({ style: 'openai_compatible' }), 'bad')).rejects.toThrow(/http 401/);
    fakeProvider(() => jsonRes({ data: [] }));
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
    await expect(vertexAccessToken(null, 1000)).rejects.toThrow(/no service-account/);
    await expect(vertexAccessToken('   ', 1000)).rejects.toThrow(/no service-account/);
    await expect(vertexAccessToken('{"client_email":"a@b.c"}', 1000)).resolves.toBe('{"client_email":"a@b.c"}');
  });
});
