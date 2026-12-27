import { describe, expect, it } from 'vitest';
import {
  activationProof, activationProofValid, collectPages, connectorMobileStatus,
  connectorPackage, connectorReportRows, nextCursorOf,
} from '../src/integrations/framework/connector-package';
const key = Buffer.alloc(32, 3);
describe('connector packages 2/3/4/51 (Teams/Zoom/Meet/extra messaging)', () => {
  it('catalogue OFF by default with native pagination styles', () => {
    expect(connectorPackage('teams')!.pagination).toBe('nextLink');
    expect(connectorPackage('zoom')!.pagination).toBe('next_page_token');
    expect(connectorPackage('google_meet')!.pagination).toBe('nextPageToken');
    expect(connectorPackage('extra_messaging')!.packageNo).toBe(51);
    for (const k of ['teams', 'zoom', 'google_meet', 'extra_messaging']) {
      expect(connectorPackage(k)!.defaultEnabled).toBe(false);
      expect(connectorPackage(k)!.labelAr.length).toBeGreaterThan(0);
    }
  });
  it('native pagination tokens are extracted per provider and followed deduped', async () => {
    expect(nextCursorOf('nextLink', { '@odata.nextLink': 'https://graph.microsoft.com/v1.0/x?$skiptoken=2' })).toContain('skiptoken');
    expect(nextCursorOf('next_page_token', { next_page_token: 'z2' })).toBe('z2');
    expect(nextCursorOf('nextPageToken', { nextPageToken: 'g2' })).toBe('g2');
    const r = await collectPages(async (c) => c
      ? { items: [{ id: 'b' }], next: null }
      : { items: [{ id: 'a' }, { id: 'b' }], next: 'n2' }, (i) => i.id);
    expect(r.items.map((i) => i.id)).toEqual(['a', 'b']);
  });
  it('test fingerprint proof binds exact config+secret; report/mobile carry no secret', () => {
    const cfg = { channel: '#general' };
    const proof = activationProof(key, 'teams', cfg, 'sealed-envelope', Date.now() + 60_000);
    expect(activationProofValid(key, proof, 'teams', cfg, 'sealed-envelope')).toBe(true);
    expect(activationProofValid(key, proof, 'teams', cfg, 'other')).toBe(false);
    const rows = connectorReportRows({ teams: { enabled: true, lastTestOk: true, deadLetters: 1 } });
    expect(rows.find((r) => r.key === 'teams')!.dead_letters).toBe(1);
    expect(JSON.stringify(connectorMobileStatus({}, 'ar'))).not.toMatch(/secret|token|proof/i);
  });
});
