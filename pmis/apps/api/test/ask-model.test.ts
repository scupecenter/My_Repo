import { describe, expect, it } from 'vitest';
import { checkAiEndpoint } from '../src/ai/ai.client';

describe('Ask model host allowlist from Settings (item 253)', () => {
  it('the live AI endpoint guard honours the Settings list for an external private host, exact match only; env is not read', async () => {
    process.env.ASK_MODEL_HOST_ALLOWLIST = '127.0.0.1';
    try {
      await expect(checkAiEndpoint('external', 'https://127.0.0.1:8443/v1')).resolves.toBe('address not allowed');
    } finally {
      delete process.env.ASK_MODEL_HOST_ALLOWLIST;
    }
    await expect(checkAiEndpoint('external', 'https://127.0.0.1:8443/v1', ['127.0.0.1'])).resolves.toBeNull();
    await expect(checkAiEndpoint('external', 'https://127.0.0.2:8443/v1', ['127.0.0.1'])).resolves.toBe('address not allowed');
    // https is still mandatory for an allowlisted external host
    await expect(checkAiEndpoint('external', 'http://127.0.0.1:8443/v1', ['127.0.0.1'])).resolves.toBe('https only');
  });
});
