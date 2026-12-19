import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callModel, type AiProviderCfg } from '../src/ai/ai.client';
import { evalFailures, runEvalCases, type AiEvalCase } from '../src/ai/ai-eval';

/**
 * AI evaluation set (docs/spec/ai-evaluation.md): the golden cases of test/ai-eval/cases.json run through the real
 * streaming client against a fake model server that answers each case with its scripted fake_reply. Every shipped case
 * passes; the runner itself is proven by a case built to fail. A run against a real local model uses the same runner
 * with the foundation's connection; that run is an admin action, not CI.
 */
const fixture = JSON.parse(readFileSync(join(__dirname, 'ai-eval', 'cases.json'), 'utf8')) as { version: number; cases: AiEvalCase[] };

let server: Server;
let url: string;
beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => { body += c; });
    req.on('end', () => {
      const prompt = String((JSON.parse(body) as { messages?: { content?: string }[] }).messages?.[0]?.content ?? '');
      const c = fixture.cases.find((x) => x.prompt === prompt);
      const reply = c?.fake_reply ?? 'no scripted answer';
      res.setHeader('content-type', 'text/event-stream');
      const mid = Math.ceil(reply.length / 2);
      res.end(
        `data: ${JSON.stringify({ choices: [{ delta: { content: reply.slice(0, mid) } }] })}\n\n` +
        `data: ${JSON.stringify({ choices: [{ delta: { content: reply.slice(mid) } }] })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(async () => { await new Promise((r) => server.close(r)); });

describe('the AI evaluation set', () => {
  it('the fixture is well-formed: unique ids, a known feature, a prompt and at least one check per case', () => {
    expect(fixture.version).toBe(1);
    const ids = new Set<string>();
    for (const c of fixture.cases) {
      expect(ids.has(c.id), c.id).toBe(false);
      ids.add(c.id);
      expect(['draft_text', 'summarize', 'nl_search', 'data_quality', 'doc_reading', 'doc_pdf']).toContain(c.feature);
      expect(c.prompt.length).toBeGreaterThan(5);
      const e = c.expect;
      expect((e.contains?.length ?? 0) + (e.not_contains?.length ?? 0) + (e.min_chars !== undefined ? 1 : 0) + (e.max_chars !== undefined ? 1 : 0), c.id).toBeGreaterThan(0);
    }
  });

  it('every shipped case passes through the streaming client against the fake model', async () => {
    const p: AiProviderCfg = { endpoint_url: url, models: ['eval-model'], default_model: 'eval-model', timeout_ms: 30000, embeddings_model: '' };
    const results = await runEvalCases(fixture.cases, (_feature, prompt) => callModel('local', p, 'eval-model', null, prompt).then((r) => r.text));
    expect(results.map((r) => r.id)).toEqual(fixture.cases.map((c) => c.id));
    for (const r of results) expect(r.failures, `${r.id}: ${r.failures.join('; ')}`).toEqual([]);
    expect(results.every((r) => r.pass)).toBe(true);
  });

  it('the runner catches a failing answer and never aborts the set', async () => {
    const cases: AiEvalCase[] = [
      { id: 'ok', feature: 'summarize', prompt: 'p', expect: { contains: ['fine'] } },
      { id: 'bad', feature: 'summarize', prompt: 'p', expect: { contains: ['missing-word'], max_chars: 3 } },
      { id: 'throws', feature: 'summarize', prompt: 'x', expect: {} },
    ];
    const results = await runEvalCases(cases, async (_f, p2) => {
      if (p2 === 'p') return 'fine answer';
      throw new Error('unreachable');
    });
    expect(results[0]).toMatchObject({ id: 'ok', pass: true });
    expect(results[1]?.pass).toBe(false);
    expect(results[1]?.failures.join(' ')).toContain('missing-word');
    expect(results[1]?.failures.join(' ')).toContain('too long');
    expect(results[2]).toMatchObject({ id: 'throws', pass: false });
    expect(results[2]?.failures.join(' ')).toContain('call failed');
    expect(evalFailures({ min_chars: 100 }, 'short')).toEqual(['too short: 5 < 100']);
  });
});
