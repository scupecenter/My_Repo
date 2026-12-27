import { describe, expect, it } from 'vitest';
import {
  activationProof, activationProofValid, collectPages, connectorPackage, dedupeKey,
  literalHostRefused, nextCursorOf, proofFingerprint, redactForLog, retryDecision,
} from '../src/integrations/framework/connector-package';

const key = Buffer.alloc(32, 7);
describe('connector package 5 (Slack) completion contract', () => {
  it('catalogue entry is OFF by default with sealed fields and native features', () => {
    const p = connectorPackage('slack')!;
    expect(p.packageNo).toBe(5); expect(p.defaultEnabled).toBe(false);
    expect(p.secretFields).toContain('bot_token'); expect(p.pagination).toBe('cursor');
    expect(p.labelAr.length).toBeGreaterThan(0);
  });
  it('test fingerprint proof binds exact config+secret and expires', () => {
    const cfg = { channel: '#general' }; const secret = JSON.stringify({ bot_token: 'xoxb-test' });
    const proof = activationProof(key, 'slack', cfg, secret, Date.now() + 60_000);
    expect(activationProofValid(key, proof, 'slack', cfg, secret)).toBe(true);
    expect(activationProofValid(key, proof, 'slack', { channel: '#other' }, secret)).toBe(false);
    expect(activationProofValid(key, proof, 'slack', cfg, JSON.stringify({ bot_token: 'xoxb-other' }))).toBe(false);
    expect(activationProofValid(key, { ...proof, exp: Date.now() - 1 }, 'slack', cfg, secret)).toBe(false);
    expect(proofFingerprint(proof)).toHaveLength(16);
  });
  it('follows Slack cursor pagination inbound, deduped and loop-safe', async () => {
    const pages: Record<string, { items: { id: string }[]; next: string | null }> = {
      '': { items: [{ id: 'C1' }, { id: 'C2' }], next: 'cur2' },
      cur2: { items: [{ id: 'C2' }, { id: 'C3' }], next: null },
    };
    const r = await collectPages(async (c) => pages[c ?? '']!, (i) => i.id);
    expect(r.items.map((i) => i.id)).toEqual(['C1', 'C2', 'C3']); expect(r.pages).toBe(2);
    expect(nextCursorOf('cursor', { response_metadata: { next_cursor: 'abc' } })).toBe('abc');
    const capped = await collectPages(async (c) => ({ items: [{ id: c ?? 'C0' }], next: `${c ?? ''}x` }), (i) => i.id, 3);
    expect(capped.truncated).toBe(true); expect(capped.pages).toBe(3);
  });
  it('retry/DLQ, dedupe, log redaction and SSRF literal screen', () => {
    expect(retryDecision({ http: 429, attempt: 1, retryAfterSeconds: 12 })).toEqual({ action: 'retry', delaySeconds: 12 });
    expect(retryDecision({ http: 503, attempt: 5 }).action).toBe('dead_letter');
    expect(retryDecision({ http: 400, attempt: 1 }).action).toBe('permanent');
    expect(dedupeKey('slack', 'a')).toBe(dedupeKey('slack', 'a'));
    expect(redactForLog({ bot_token: 'x', channel: '#g', nested: { signing_secret: 'y', ok: 1 } }))
      .toEqual({ channel: '#g', nested: { ok: 1 } });
    expect(literalHostRefused('https://127.0.0.1/hook')).not.toBeNull();
    expect(literalHostRefused('https://hooks.slack.com/services/x')).toBeNull();
  });
});
