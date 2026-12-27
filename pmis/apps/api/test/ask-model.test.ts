import { describe, expect, it } from 'vitest';
import { callModel } from '../src/ask/ask-model';
import { checkAiEndpoint } from '../src/ai/ai.client';

describe('Ask model outbound SSRF guard', () => {
  it('refuses a non-https, private, metadata, credentialled or non-443 endpoint before any request', async () => {
    const payload = { task: 'sham_ask_query' };
    await expect(callModel('http://llm.example/ask', payload)).rejects.toThrow('ask model: url not allowed');
    await expect(callModel('https://127.0.0.1/ask', payload)).rejects.toThrow('ask model: host not allowed');
    await expect(callModel('https://169.254.169.254/latest/meta-data', payload)).rejects.toThrow('ask model: host not allowed');
    await expect(callModel('https://[::1]/ask', payload)).rejects.toThrow('ask model: host not allowed');
    await expect(callModel('https://localhost/ask', payload)).rejects.toThrow('ask model: host not allowed');
    await expect(callModel('https://user:pass@llm.example/ask', payload)).rejects.toThrow('ask model: url not allowed');
    await expect(callModel('https://llm.example:8443/ask', payload)).rejects.toThrow('ask model: port not allowed');
  });
});

describe('Ask model host allowlist from Settings (item 253)', () => {
  it('an allowlisted private host passes the port/host gate; without the list it is refused; env is not read', async () => {
    const payload = { task: 'sham_ask_query' };
    process.env.ASK_MODEL_HOST_ALLOWLIST = '127.0.0.1';
    try {
      await expect(callModel('https://127.0.0.1:8443/ask', payload)).rejects.toThrow('ask model: port not allowed');
    } finally {
      delete process.env.ASK_MODEL_HOST_ALLOWLIST;
    }
    // allowlisted: the gate passes and the connection itself fails (nothing listens), never a gate refusal
    await expect(callModel('https://127.0.0.1:8443/ask', payload, ['127.0.0.1'])).rejects.not.toThrow(/not allowed/);
  });

  it('the live AI endpoint guard honours the same Settings list for an external private host, exact match only', async () => {
    await expect(checkAiEndpoint('external', 'https://127.0.0.1:8443/v1')).resolves.toBe('address not allowed');
    await expect(checkAiEndpoint('external', 'https://127.0.0.1:8443/v1', ['127.0.0.1'])).resolves.toBeNull();
    await expect(checkAiEndpoint('external', 'https://127.0.0.2:8443/v1', ['127.0.0.1'])).resolves.toBe('address not allowed');
    // https is still mandatory for an allowlisted external host
    await expect(checkAiEndpoint('external', 'http://127.0.0.1:8443/v1', ['127.0.0.1'])).resolves.toBe('https only');
  });
});
