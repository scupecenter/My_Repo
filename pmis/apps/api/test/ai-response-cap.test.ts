import { afterEach, describe, expect, it } from 'vitest';
import { applyLimits, resetLimits } from '../src/common/ops-limits';
import { aiResponseCapBytes, readAiStream, readCappedText } from '../src/ai/ai.client';

/**
 * ARCH46-24: one AI provider answer is bounded on the wire by the
 * ai.max_response_kb setting. A stream with no newline, an endless token
 * stream, or a huge embeddings body is stopped and refused, never buffered.
 */
describe('AI response cap (ARCH46-24)', () => {
  afterEach(() => resetLimits());

  it('reads the cap from the setting', () => {
    expect(aiResponseCapBytes()).toBe(1024 * 1024);
    applyLimits({ 'ai.max_response_kb': 64 }, ['ai.max_response_kb']);
    expect(aiResponseCapBytes()).toBe(64 * 1024);
  });

  it('streams a normal answer and forwards tokens', async () => {
    const body = 'data: {"choices":[{"delta":{"content":"hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: [DONE]\n';
    const seen: string[] = [];
    const text = await readAiStream(new Response(body), (t) => seen.push(t));
    expect(text).toBe('hello');
    expect(seen).toEqual(['hel', 'lo']);
  });

  it('refuses a stream that never sends a newline past the cap', async () => {
    applyLimits({ 'ai.max_response_kb': 64 }, ['ai.max_response_kb']);
    const body = new ReadableStream({
      pull(controller) { controller.enqueue(new TextEncoder().encode('x'.repeat(32 * 1024))); },
    });
    await expect(readAiStream(new Response(body), undefined)).rejects.toThrow(/response too large/);
  });

  it('refuses an embeddings body past the cap without buffering it whole', async () => {
    applyLimits({ 'ai.max_response_kb': 64 }, ['ai.max_response_kb']);
    await expect(readCappedText(new Response('y'.repeat(200 * 1024)))).rejects.toThrow(/response too large/);
    await expect(readCappedText(new Response('{"ok":true}'))).resolves.toBe('{"ok":true}');
  });
});
