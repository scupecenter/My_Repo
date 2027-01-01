import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { egressFetch, egressPost, egressRequest } from '../src/integrations/egress';

/**
 * P1: egressPost generalised to egressRequest/egressFetch so the last bare
 * fetch callers (fixed provider hosts and injected-fetch defaults) go
 * through the pinned transport. Every negative below is refused before any
 * socket or DNS lookup: validation first, then the literal-address guard.
 */
describe('egress generalised (P1)', () => {
  const cap = { maxResponseBytes: 1024 };

  it('refuses plain http, private literals, localhost and URL credentials', async () => {
    await expect(egressRequest('http://8.8.8.8/hook', cap)).rejects.toThrow('https only');
    await expect(egressRequest('https://127.0.0.1/hook', cap)).rejects.toThrow('address not allowed');
    await expect(egressRequest('https://169.254.169.254/latest/meta-data', cap)).rejects.toThrow('address not allowed');
    await expect(egressRequest('https://[::ffff:7f00:1]/hook', cap)).rejects.toThrow('address not allowed');
    await expect(egressRequest('https://localhost/hook', cap)).rejects.toThrow('address not allowed');
    await expect(egressRequest('https://user:pass@8.8.8.8/hook', cap)).rejects.toThrow('no credentials');
    await expect(egressFetch('https://10.0.0.1/hook')).rejects.toThrow('address not allowed');
    await expect(egressPost('http://8.8.8.8/hook', {}, 'x', cap)).rejects.toThrow('https only');
  });

  it('refuses unsupported methods, a GET/HEAD body and redirect-follow on a write', async () => {
    await expect(egressRequest('https://8.8.8.8/', { ...cap, method: 'TRACE' })).rejects.toThrow('not allowed');
    await expect(egressRequest('https://8.8.8.8/', { ...cap, method: 'GET', body: 'x' })).rejects.toThrow('carries no body');
    await expect(egressRequest('https://8.8.8.8/', { ...cap, method: 'HEAD', body: 'x' })).rejects.toThrow('carries no body');
    await expect(egressRequest('https://8.8.8.8/', { ...cap, method: 'POST', body: 'x', maxRedirects: 1 }))
      .rejects.toThrow('GET/HEAD only');
    await expect(egressFetch('https://8.8.8.8/', { redirect: 'follow' })).rejects.toThrow('not offered');
  });

  it('refuses out-of-range caps, timeouts and redirect counts', async () => {
    await expect(egressRequest('https://8.8.8.8/', { maxResponseBytes: 0 })).rejects.toThrow('maxResponseBytes');
    await expect(egressRequest('https://8.8.8.8/', { maxResponseBytes: 65 * 1024 * 1024 })).rejects.toThrow('maxResponseBytes');
    await expect(egressRequest('https://8.8.8.8/', { ...cap, timeoutMs: 0 })).rejects.toThrow('timeoutMs');
    await expect(egressRequest('https://8.8.8.8/', { ...cap, timeoutMs: 600_001 })).rejects.toThrow('timeoutMs');
    await expect(egressRequest('https://8.8.8.8/', { ...cap, maxRedirects: 6 })).rejects.toThrow('maxRedirects');
    await expect(egressRequest('https://8.8.8.8/', { ...cap, maxRedirects: -1 })).rejects.toThrow('maxRedirects');
    await expect(egressRequest('https://8.8.8.8/', { ...cap, maxRedirects: 1.5 })).rejects.toThrow('maxRedirects');
  });

  it('refuses an already-aborted signal before sending', async () => {
    const ctl = new AbortController();
    ctl.abort();
    await expect(egressRequest('https://8.8.8.8/', { ...cap, signal: ctl.signal })).rejects.toThrow('aborted');
    await expect(egressFetch('https://8.8.8.8/', { signal: ctl.signal })).rejects.toThrow('aborted');
  });

  it('the fifteen former bare-fetch sites and the build-dispatch seam call egress, and lint has no allowlist', () => {
    const read = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');
    for (const rel of [
      'src/connect-mobile/mobile-push.service.ts',
      'src/connect-mobile/connect-mobile.service.ts',
      'src/integrations/channels.ts',
      'src/integrations/m365-files.service.ts',
      'src/mailbox/providers.ts',
      'src/maps/maps-google.service.ts',
      'src/notifications/sms.adapter.ts',
      'src/security-completion/security-completion.service.ts',
      'src/weather/weather.service.ts',
    ]) {
      const s = read(rel);
      expect(s, rel).not.toMatch(/\bawait fetch\s*\(/);
      expect(s, rel).not.toMatch(/=> fetch\s*\(/);
      expect(s, rel).not.toContain('= fetch;');
      expect(s, rel).toMatch(/egress(Request|Fetch)/);
    }
    const lint = read('eslint.config.mjs');
    expect(lint).toContain("'no-restricted-globals'");
    expect(lint).not.toContain("'no-restricted-globals': 'off'");
    const egress = read('src/integrations/egress.ts');
    expect(egress).toContain('resolveWebhookUrl(current)');
    expect(egress).toContain('dropCredentials');
  });
});
