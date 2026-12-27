import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  activationProof, activationProofValid, collectPages, connectorPackage, dedupeKey,
  literalHostRefused, mapSlackInbound, nextCursorOf, proofFingerprint, redactForLog,
  retryDecision, validSlackFieldMap,
} from '../src/integrations/framework/connector-package';
import { slackGateConfig } from '../src/integrations/external-integrations.service';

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

describe('Slack completion: OAuth fingerprint, inbound mapping, one outbox', () => {
  it('fingerprint binds OAuth fields, field map and conflict policy', () => {
    const base = { channel: '#g', base_url: 'https://slack.com/api',
      oauth_client_id: '1.2', oauth_redirect_uri: 'https://x.test/cb',
      oauth_scopes: 'chat:write', slack_conflict_policy: 'manual' };
    const secret = JSON.stringify({ bot_token: 'xoxb-t', client_secret: 'cs' });
    const proof = activationProof(key, 'slack', slackGateConfig(base), secret, Date.now() + 60_000);
    expect(activationProofValid(key, proof, 'slack', slackGateConfig(base), secret)).toBe(true);
    for (const changed of [
      { ...base, oauth_client_id: '9.9' },
      { ...base, oauth_redirect_uri: 'https://evil.test/cb' },
      { ...base, oauth_scopes: 'chat:write,admin' },
      { ...base, slack_field_map: { local_id: 'event.ref' } },
      { ...base, slack_conflict_policy: 'external_wins' },
    ]) {
      expect(activationProofValid(key, proof, 'slack', slackGateConfig(changed), secret)).toBe(false);
    }
  });
  it('inbound custom field map with conflict policies', () => {
    const native = { channel: 'C1', entity_type: 'task', local_id: 't-1',
      event_type: 'message', text: 'hi', workspace_name: null };
    const source = { event: { ref: 't-2', kind: 'record' } };
    const map = { local_id: 'event.ref', entity_type: 'event.kind' };
    const manual = mapSlackInbound(native, source, map, 'manual');
    expect(manual.mapped.local_id).toBe('t-1');
    expect(manual.conflict).toHaveLength(2);
    const external = mapSlackInbound(native, source, map, 'external_wins');
    expect(external.mapped.local_id).toBe('t-2');
    expect(external.mapped.entity_type).toBe('record');
    const local = mapSlackInbound(native, source, map, 'local_wins');
    expect(local.mapped.local_id).toBe('t-1');
    expect(local.conflict).toHaveLength(0);
    expect(validSlackFieldMap({ local_id: '__proto__.x' })).toBe(false);
  });
  it('migration abolishes slack_messages into automation_event_outbox', () => {
    const migration = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
      '999988_cleanup_ask_proposal_slack', 'migration.sql'), 'utf8');
    const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql',
      '999988_cleanup_ask_proposal_slack.sql'), 'utf8');
    expect(mirror).toBe(migration);
    expect(migration).toContain('DROP TABLE IF EXISTS public.slack_messages');
    expect(migration).toContain('automation_event_outbox');
    expect(migration).toContain('slack_connection_delete');
    expect(migration).toContain('FORCE ROW LEVEL SECURITY');
    expect(migration).toContain('integrations.connector.slack');
    expect(migration).toContain('"tab": 2');
    expect(migration).not.toContain('INSERT INTO public.slack_messages');
    // Full delete removes every Slack outbox row, and OAuth strips any
    // earlier Test proof so enabling needs a fresh fingerprint Test.
    expect(migration).not.toContain("AND status IN ('pending', 'dead')");
    expect(migration).toContain("config - '_slack_activation_proof'");
  });
});
