import { describe, expect, it } from 'vitest';
import { callModel } from '../src/ask/ask-model';
import { askModelHostAllowlisted, setAskModelHostsFromSettings } from '../src/common/host-allowlist';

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

describe('SET-18 Ask model hosts from settings_registry', () => {
  it('the stored list is the only allowlist; metadata stays refused', async () => {
    setAskModelHostsFromSettings(['LLM.Internal.', '169.254.169.254', 'metadata.google.internal']);
    expect(askModelHostAllowlisted('llm.internal')).toBe(true);
    expect(askModelHostAllowlisted('169.254.169.254')).toBe(false);
    expect(askModelHostAllowlisted('metadata.google.internal')).toBe(false);
    expect(askModelHostAllowlisted('other.internal')).toBe(false);
    await expect(callModel('https://169.254.169.254/latest/meta-data', { task: 'x' }))
      .rejects.toThrow('ask model: host not allowed');
    setAskModelHostsFromSettings([]);
    expect(askModelHostAllowlisted('llm.internal')).toBe(false);
  });
});
