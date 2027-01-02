import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { callModel } from '../src/ai/ai.client';

describe('AI ask temperature wiring', () => {
  it('sends temperature to the provider when set, omits it otherwise', async () => {
    const bodies: string[] = [];
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        bodies.push(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('no test server address');
      const cfg = { endpoint_url: `http://127.0.0.1:${address.port}/v1`, models: ['m'], default_model: 'm', timeout_ms: 5000 };
      await callModel('local', cfg, 'm', null, 'hi', { temperature: 0.2 });
      await callModel('local', cfg, 'm', null, 'hi');
      expect(JSON.parse(bodies[0]!).temperature).toBe(0.2);
      expect(JSON.parse(bodies[1]!)).not.toHaveProperty('temperature');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
