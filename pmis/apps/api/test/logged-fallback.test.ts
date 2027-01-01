import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { loggedFallback } from '../src/common/logged-fallback';

/**
 * P1 (swallowed errors, API slice): the fallback is preserved exactly, but the
 * failure is no longer silent — one warn line with the call-site context and
 * the error name, never the message.
 */
describe('loggedFallback (P1)', () => {
  it('returns the fallback unchanged and logs context + error name', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      await expect(Promise.reject(new TypeError('secret-bearing message')).catch(loggedFallback('erp-sync:erpConnection', null))).resolves.toBeNull();
      const rows: unknown[] = [];
      await expect(Promise.reject(new Error('boom')).catch(loggedFallback('trust-conditional:trust_secret_read', rows))).resolves.toBe(rows);
      await expect(Promise.reject(new Error('boom')).catch(loggedFallback('jobs:automation_emit_event', undefined))).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(3);
      expect(warn.mock.calls[0]?.[0]).toBe('erp-sync:erpConnection failed (TypeError); using fallback');
      expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-bearing message');
    } finally {
      warn.mockRestore();
    }
  });

  it('does not log on success and names non-Error rejections by type', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      await expect(Promise.resolve(7).catch(loggedFallback('x:y', 0))).resolves.toBe(7);
      expect(warn).not.toHaveBeenCalled();
      await expect(Promise.reject('plain string').catch(loggedFallback('x:y', false))).resolves.toBe(false);
      expect(warn.mock.calls[0]?.[0]).toBe('x:y failed (string); using fallback');
    } finally {
      warn.mockRestore();
    }
  });
});
