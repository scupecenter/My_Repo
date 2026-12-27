import { describe, expect, it } from 'vitest';
import {
  aiProviderStyleOf, bedrockCredentials, bedrockRegion, chatReplyText,
  discoveryCatalogue, discoverySupported, embeddingsVector, streamPiece, vertexTarget,
  type AiProviderAdapterCfg,
} from '../src/ai/ai-providers';

/**
 * Negative cases for the provider adapters (SKILLS-FIX-20261218-27): malformed
 * replies and missing configuration must read as empty/null/refused, never as
 * a guessed success. Pure helpers only; the wire shapes live in
 * ai-providers.test.ts.
 */
const cfg = (over: Partial<AiProviderAdapterCfg>): AiProviderAdapterCfg => ({
  endpoint_url: 'https://example.invalid/v1', ...over,
});

describe('provider adapter negatives', () => {
  it('an unknown explicit style falls back to host detection, never to the unknown value', () => {
    expect(aiProviderStyleOf(cfg({ style: 'nonsense' }))).toBe('openai_compatible');
    expect(aiProviderStyleOf(cfg({ endpoint_url: 'not a url' }))).toBe('openai_compatible');
    expect(aiProviderStyleOf(cfg({
      endpoint_url: 'https://generativelanguage.googleapis.com/v1beta/openai',
    }))).toBe('openai_compatible');
  });

  it('Bedrock credentials refuse a missing half or broken JSON', () => {
    expect(bedrockCredentials(cfg({ access_key_id: 'AK' }), null)).toBeNull();
    expect(bedrockCredentials(cfg({}), 'bare-secret')).toBeNull();
    expect(bedrockCredentials(cfg({ access_key_id: 'AK' }), '{broken')).toBeNull();
    expect(bedrockCredentials(cfg({ access_key_id: 'AK' }), '{"secret_access_key":""}')).toBeNull();
    expect(bedrockRegion(cfg({ endpoint_url: 'https://example.invalid' }))).toBe('');
  });

  it('Vertex target refuses a missing project', () => {
    expect(vertexTarget(cfg({ endpoint_url: 'https://us-central1-aiplatform.googleapis.com' }))).toBeNull();
  });

  it('malformed chat and stream replies read as empty text', () => {
    expect(chatReplyText('bedrock', {})).toBe('');
    expect(chatReplyText('bedrock', { output: { message: { content: [{ text: 7 }, {}] } } })).toBe('');
    expect(chatReplyText('gemini', { candidates: [] })).toBe('');
    expect(chatReplyText('openai_compatible', { candidates: [{ content: { parts: [{ text: 'x' }] } }] })).toBe('');
    expect(streamPiece({})).toBe('');
    expect(streamPiece({ delta: { type: 'input_json_delta', text: 'x' } })).toBe('');
  });

  it('malformed embeddings replies read as null, never a partial vector', () => {
    expect(embeddingsVector('openai_compatible', 'm', {})).toBeNull();
    expect(embeddingsVector('openai_compatible', 'm', { data: [{ embedding: [] }] })).toBeNull();
    expect(embeddingsVector('openai_compatible', 'm', { data: [{ embedding: [1, 'x'] }] })).toBeNull();
    expect(embeddingsVector('gemini', 'm', { embedding: { values: 'nope' } })).toBeNull();
    expect(embeddingsVector('vertex', 'm', { predictions: [] })).toBeNull();
    expect(embeddingsVector('bedrock', 'cohere.embed', { embeddings: { float: [] } })).toBeNull();
  });

  it('discovery drops unusable names and unsupported endpoints stay unsupported', () => {
    expect(discoverySupported(cfg({ endpoint_url: '' }))).toBe(false);
    expect(discoveryCatalogue('openai_compatible', { data: [{ id: '' }, { id: '  ' }, {}] }).models.map((m) => m.id)).toEqual([]);
    expect(discoveryCatalogue('gemini', {
      models: [
        { name: 'models/embed-only', supportedGenerationMethods: ['embedContent'] },
        { name: 'models/chat', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/chat', supportedGenerationMethods: ['generateContent'] },
      ],
    }).models.map((m) => m.id)).toEqual(['chat']);
    expect(discoveryCatalogue('bedrock', {
      modelSummaries: [{ modelId: 'img', outputModalities: ['IMAGE'] }, { modelId: 'txt', outputModalities: ['TEXT'] }],
    }).models.map((m) => m.id)).toEqual(['txt']);
  });
});
