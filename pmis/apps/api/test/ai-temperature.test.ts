import { afterEach, describe, expect, it, vi } from 'vitest';
import { callModel } from '../src/ai/ai.client';

describe('AI ask temperature wiring', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('sends temperature to the provider when set, omits it otherwise', async () => {
    const bodies: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      bodies.push(init.body);
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', { status: 200 });
    });
    const cfg = { endpoint_url: 'http://127.0.0.1:11434/v1', models: ['m'], default_model: 'm', timeout_ms: 5000 };
    await callModel('local', cfg, 'm', null, 'hi', { temperature: 0.2 });
    await callModel('local', cfg, 'm', null, 'hi');
    expect(JSON.parse(bodies[0]!).temperature).toBe(0.2);
    expect(JSON.parse(bodies[1]!)).not.toHaveProperty('temperature');
  });
});
