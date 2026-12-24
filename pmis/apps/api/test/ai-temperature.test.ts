import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { callModel } from '../src/ai/ai.client';

describe('AI ask temperature wiring', () => {
  it('sends temperature to the provider when set, omits it otherwise', async () => {
    // The provider transport is node:http(s) (requestChecked: no redirect
    // following, DNS-pinned checked address), not global fetch, so the
    // wiring is proven against a real loopback server on an ephemeral port.
    const bodies: string[] = [];
    const urls: string[] = [];
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        urls.push(req.url ?? '');
        bodies.push(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const cfg = { endpoint_url: `http://127.0.0.1:${port}/v1`, models: ['m'], default_model: 'm', timeout_ms: 5000 };
      const first = await callModel('local', cfg, 'm', null, 'hi', { temperature: 0.2 });
      const second = await callModel('local', cfg, 'm', null, 'hi');
      expect(first.text).toBe('ok');
      expect(second.text).toBe('ok');
      expect(urls).toEqual(['/v1/chat/completions', '/v1/chat/completions']);
      expect(JSON.parse(bodies[0]!).temperature).toBe(0.2);
      expect(JSON.parse(bodies[1]!)).not.toHaveProperty('temperature');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
