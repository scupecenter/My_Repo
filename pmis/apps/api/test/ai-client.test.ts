import { describe, expect, it } from 'vitest';
import { aiProviderStyle, aiRequestShape, type AiProviderCfg } from '../src/ai/ai.client';

/** Paid and local provider wire shapes: the admin enters endpoint + models + sealed key only. */
const cfg = (endpoint_url: string): AiProviderCfg => ({ endpoint_url, models: ['m1'], default_model: 'm1', timeout_ms: 30000 });

describe('ai provider styles', () => {
  it('local servers and OpenAI-compatible paid providers share the chat-completions shape', () => {
    for (const url of ['http://localhost:11434/v1', 'http://gpu-box:8000/v1', 'https://api.openai.com/v1', 'https://generativelanguage.googleapis.com/v1beta/openai']) {
      const s = aiRequestShape(cfg(url), 'm1', 'k', 'hi');
      expect(s.style).toBe('openai_compatible');
      expect(s.url).toBe(`${url}/chat/completions`);
      expect(s.headers.authorization).toBe('Bearer k');
    }
  });
  it('Anthropic uses the messages shape with x-api-key', () => {
    const s = aiRequestShape(cfg('https://api.anthropic.com/v1'), 'm1', 'k', 'hi');
    expect(s.style).toBe('anthropic');
    expect(s.url).toBe('https://api.anthropic.com/v1/messages');
    expect(s.headers['x-api-key']).toBe('k');
    expect(s.headers['anthropic-version']).toBe('2023-06-01');
    expect(JSON.parse(s.body).max_tokens).toBeGreaterThan(0);
  });
  it('Azure OpenAI uses the api-key header and api-version', () => {
    const s = aiRequestShape(cfg('https://res.openai.azure.com/openai/deployments/dep'), 'dep', 'k', 'hi');
    expect(s.style).toBe('azure_openai');
    expect(s.url).toContain('/chat/completions?api-version=');
    expect(s.headers['api-key']).toBe('k');
    expect(s.headers.authorization).toBeUndefined();
  });
  it('no key means no auth header (keyless local server)', () => {
    expect(aiProviderStyle('http://localhost:1234/v1')).toBe('openai_compatible');
    const s = aiRequestShape(cfg('http://localhost:1234/v1'), 'm1', null, 'hi');
    expect(s.headers.authorization).toBeUndefined();
  });
});
