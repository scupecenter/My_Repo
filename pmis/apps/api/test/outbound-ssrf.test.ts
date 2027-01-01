import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkWebhookUrl, isBlockedAddress, pinnedLookup, resolveWebhookUrl } from '../src/integrations/pinned-https';

/** OWASP SSRF: a webhook/chat destination must never reach a non-public address, in any written form, and the checked address must be the connected address (no DNS rebinding between check and connect). */
describe('outbound SSRF guard', () => {
  it('blocks IPv4-mapped IPv6 in dotted, hex and expanded forms', () => {
    for (const addr of [
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '::ffff:7f00:0001',
      '0:0:0:0:0:ffff:7f00:1',
      '::ffff:a00:1', // 10.0.0.1
      '::ffff:c0a8:101', // 192.168.1.1
      '::ffff:a9fe:a9fe', // 169.254.169.254 metadata
      '::7f00:1', // v4-compatible loopback
      '64:ff9b::a9fe:a9fe', // NAT64 embedding the metadata address
      '64:ff9b:1::1', // NAT64 local-use
      '2002:7f00:1::', // 6to4 embedding loopback
    ]) expect(isBlockedAddress(addr), addr).toBe(true);
  });

  it('blocks loopback, private, link-local, unique-local, multicast, documentation and garbage', () => {
    for (const addr of [
      '127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.0.1', '169.254.169.254', '100.64.0.1',
      '0.0.0.0', '224.0.0.1', '198.18.0.1', '192.0.2.1', '198.51.100.1', '203.0.113.1',
      '::', '::1', 'fe80::1', 'fd00::1', 'fc00::1', 'ff02::1', 'fec0::1',
      '2001:db8::1', '2001::1', '2001:2::1', '2001:20::1', '3fff::1',
      'not-an-address', '999.1.1.1', '::ffff:zzzz', 'fe80::1%eth0', '',
    ]) expect(isBlockedAddress(addr), addr).toBe(true);
  });

  it('allows public addresses, including mapped/NAT64/6to4 forms embedding a public IPv4', () => {
    for (const addr of ['8.8.8.8', '1.1.1.1', '::ffff:808:808', '::ffff:8.8.8.8', '64:ff9b::808:808', '2002:808:808::', '2606:4700:4700::1111', '2001:4860:4860::8888']) {
      expect(isBlockedAddress(addr), addr).toBe(false);
    }
  });

  it('refuses a hex-mapped loopback URL literal without needing DNS', async () => {
    await expect(checkWebhookUrl('https://[::ffff:7f00:1]/hook')).resolves.toBe('address not allowed');
    await expect(checkWebhookUrl('https://[::ffff:a9fe:a9fe]/latest/meta-data')).resolves.toBe('address not allowed');
    await expect(checkWebhookUrl('https://127.0.0.1/hook')).resolves.toBe('address not allowed');
    await expect(checkWebhookUrl('https://localhost./hook')).resolves.toBe('address not allowed');
    await expect(checkWebhookUrl('http://8.8.8.8/hook')).resolves.toBe('https only');
  });

  it('resolves a public literal once and pins exactly that address', async () => {
    const r = await resolveWebhookUrl('https://8.8.8.8:8443/hook?x=1');
    if (!('target' in r)) throw new Error(`expected a target, got ${JSON.stringify(r)}`);
    expect(r.target.host).toBe('8.8.8.8');
    expect(r.target.addresses).toEqual([{ address: '8.8.8.8', family: 4 }]);
  });

  it('pinned lookup answers only the validated addresses, whatever name is asked (rebinding cannot steer it)', () => {
    const lookup = pinnedLookup([{ address: '93.184.216.34', family: 4 }, { address: '2606:2800:21f:cb07:6820:80da:af6b:8b2c', family: 6 }]);
    const calls: unknown[] = [];
    lookup('rebound.example', { all: true }, (err, address) => calls.push([err, address]));
    lookup('rebound.example', {}, (err, address, family) => calls.push([err, address, family]));
    lookup('rebound.example', { family: 6, all: true }, (err, address) => calls.push([err, address]));
    lookup('rebound.example', { family: 5 as never, all: true }, (err) => calls.push([err?.code]));
    expect(calls).toEqual([
      [null, [{ address: '93.184.216.34', family: 4 }, { address: '2606:2800:21f:cb07:6820:80da:af6b:8b2c', family: 6 }]],
      [null, '93.184.216.34', 4],
      [null, [{ address: '2606:2800:21f:cb07:6820:80da:af6b:8b2c', family: 6 }]],
      ['ENOTFOUND'],
    ]);
  });

  it('ARC-18: the four former bare-fetch callers are pinned (or deleted) and lint bans a new bare fetch', () => {
    const read = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');
    for (const rel of [
      'src/automation-suite/automation-suite.service.ts',
      'src/jira-sync/jira-sync.service.ts',
      'src/integrations/external-integrations.service.ts',
      'src/settings/support-centre.service.ts',
    ]) {
      const s = read(rel);
      expect(s, rel).not.toMatch(/(^|[^.\w])fetch\s*\(/m);
    }
    expect(read('src/automation-suite/automation-suite.service.ts')).toContain('requestPinnedHttpsBody(resolved.target');
    expect(read('src/jira-sync/jira-sync.service.ts')).toContain('requestPinnedHttpsBody(resolved.target');
    expect(read('src/settings/support-centre.service.ts')).toContain('requestPinnedHttps(resolved.target');
    // The dead duplicate is gone; slackPost stays the one pinned Slack path.
    const ext = read('src/integrations/external-integrations.service.ts');
    expect(ext).not.toContain('slackWebhookPost');
    expect(ext).toContain('this.pinnedFetch(webhookUrl');
    const lint = read('eslint.config.mjs');
    expect(lint).toContain("'no-restricted-globals'");
    expect(lint).toContain("name: 'fetch'");
    // P1: the fixed-host allowlist is gone; those callers use egress now.
    expect(lint).not.toContain("'no-restricted-globals': 'off'");
    for (const rel of [
      'src/weather/weather.service.ts',
      'src/security-completion/security-completion.service.ts',
      'src/maps/maps-google.service.ts',
      'src/mailbox/providers.ts',
      'src/integrations/m365-files.service.ts',
      'src/integrations/channels.ts',
      'src/notifications/sms.adapter.ts',
      'src/connect-mobile/mobile-push.service.ts',
      'src/connect-mobile/connect-mobile.service.ts',
    ]) {
      const body = read(rel);
      expect(body, rel).not.toMatch(/\bawait fetch\s*\(/);
      expect(body, rel).toMatch(/egress(Request|Fetch)/);
    }
  });

  it('delivery never re-resolves by name: the service has no unpinned request path left', () => {
    const s = readFileSync(join(__dirname, '..', 'src', 'integrations', 'pinned-https.ts'), 'utf8');
    expect(s).not.toMatch(/\bfetch\s*\(/);
    expect(s).toContain('lookup: pinnedLookup(addresses)');
    expect(s).toContain('servername: isIP(host) ? undefined : host');
    expect(s).toContain('agent: false');
    expect(s).toContain('rejectUnauthorized: true');
  });
});
