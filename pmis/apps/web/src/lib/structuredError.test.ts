import { describe, expect, it, vi } from 'vitest';
import { StructuredError, redactContext, toStructuredError, withSafeRetry } from './structuredError';

/** Behaviour tests for structured errors (ARCH46-35): no silent swallowing. */
describe('structured errors', () => {
  it('wraps unknown failures with code, severity and redacted context', () => {
    const e = toStructuredError(new Error('boom'), { code: 'SAVE_FAILED', context: { token: 'x', id: 7 } });
    expect(e).toBeInstanceOf(StructuredError);
    expect(e.code).toBe('SAVE_FAILED');
    expect(e.context).toEqual({ token: '[redacted]', id: 7 });
    expect(redactContext({ password: 'p' })).toEqual({ password: '[redacted]' });
  });

  it('retries a retryable failure and returns the eventual success', async () => {
    let calls = 0;
    const fn = vi.fn(async () => {
      calls += 1;
      if (calls < 3) throw new Error('flaky');
      return 'ok';
    });
    await expect(withSafeRetry(fn, { attempts: 3, sleep: async () => undefined })).resolves.toBe('ok');
    expect(calls).toBe(3);
  });

  it('rethrows a structured error after exhausting attempts, never a silent fallback', async () => {
    const fn = vi.fn(async () => { throw new Error('down'); });
    await expect(withSafeRetry(fn, { attempts: 2, code: 'API_DOWN', sleep: async () => undefined }))
      .rejects.toMatchObject({ code: 'API_DOWN', message: 'down' });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('does not retry a non-retryable failure', async () => {
    const fn = vi.fn(async () => { throw new StructuredError('bad input', { code: 'VALIDATION', retryable: false }); });
    await expect(withSafeRetry(fn, { attempts: 5, sleep: async () => undefined })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
