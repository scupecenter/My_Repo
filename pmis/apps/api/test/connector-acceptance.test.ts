import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACCEPTANCE_PHASES,
  CONNECTOR_ACCEPTANCE,
  evaluateAcceptance,
  type AcceptanceEvidence,
} from '../src/integrations/framework/connector-acceptance';

/**
 * Connector acceptance framework: the registry covers every connector
 * surface, the verdict is fail-closed, and the runner script stays in
 * lockstep with the registry. Pure checks, no database, no network.
 */
const root = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const now = new Date('2026-12-23T12:00:00Z');
const evidenceFor = (key: string, ok = true, at = '2026-12-23T10:00:00Z'): AcceptanceEvidence[] =>
  ACCEPTANCE_PHASES.map((phase, i) => ({
    connector: key,
    phase,
    ok,
    at: new Date(Date.parse(at) + i * 60_000).toISOString(),
    detail: 'proved',
    recordedBy: 'test',
  }));

describe('connector acceptance registry', () => {
  it('covers every external-integration kind, mail provider, channel and template', () => {
    const keys = new Set(CONNECTOR_ACCEPTANCE.map((c) => c.key));
    const extService = read('apps/api/src/integrations/external-integrations.service.ts');
    const kinds = /const EXT_KINDS = \[([^\]]+)\]/.exec(extService)?.[1] ?? '';
    for (const kind of kinds.match(/'([a-z_]+)'/g)?.map((s) => s.replaceAll("'", '')) ?? []) {
      expect(keys.has(`ext_${kind}`), `missing ext_${kind}`).toBe(true);
    }
    for (const provider of ['smtp', 'resend', 'sendgrid', 'mailgun']) {
      expect(keys.has(`mail_${provider}`)).toBe(true);
    }
    for (const channel of ['whatsapp', 'sms', 'telegram', 'custom']) {
      expect(keys.has(`channel_${channel}`)).toBe(true);
    }
    const templates = read('apps/api/src/integrations/framework/connector-templates.ts');
    for (const provider of templates.match(/provider: '([a-z_]+)'/g)?.map((s) => s.slice(11, -1)) ?? []) {
      const alias: Record<string, string> = { heartbeat: 'external_monitor', microsoft_teams: 'ext_teams', sharepoint: 'ext_sharepoint', generic: 'ext_esign' };
      const covered = keys.has(alias[provider] ?? '') || [...keys].some((k) => k.endsWith(provider) || k.includes(provider));
      expect(covered, `template provider ${provider} not in acceptance registry`).toBe(true);
    }
    expect(CONNECTOR_ACCEPTANCE.length).toBe(31);
    expect(new Set(CONNECTOR_ACCEPTANCE.map((c) => c.key)).size).toBe(31);
  });

  it('every connector is screen-only: IT data, cold start, live test and round-trip are named', () => {
    for (const c of CONNECTOR_ACCEPTANCE) {
      expect(c.screen.startsWith('Settings'), c.key).toBe(true);
      expect(c.itData.length, c.key).toBeGreaterThan(10);
      expect(c.coldStart.length, c.key).toBeGreaterThan(10);
      expect(c.liveTest.length, c.key).toBeGreaterThan(10);
      expect(c.roundTrip.length, c.key).toBeGreaterThan(10);
      expect(`${c.coldStart} ${c.liveTest} ${c.roundTrip}`).not.toContain('.env');
    }
  });

  it('the runner script carries exactly the registry keys and no .env handling', () => {
    const script = read('tools/acceptance/connector-acceptance.mjs');
    for (const c of CONNECTOR_ACCEPTANCE) expect(script).toContain(`'${c.key}'`);
    expect(script).not.toMatch(/readFileSync\([^)]*\.env|process\.env\.[A-Z_]*KEY/);
    expect(script).toContain('VERDICT: NOT ACCEPTED');
  });
});

describe('connector acceptance verdict (fail-closed)', () => {
  it('accepts only when every connector passed all three phases in order, fresh', () => {
    const all = CONNECTOR_ACCEPTANCE.flatMap((c) => evidenceFor(c.key));
    const verdict = evaluateAcceptance(all, now);
    expect(verdict.accepted).toBe(true);
    expect(verdict.connectors.every((c) => c.accepted && c.blockers.length === 0)).toBe(true);
  });

  it('missing, failed, stale, out-of-order and unknown evidence all block', () => {
    const one = CONNECTOR_ACCEPTANCE[0] as (typeof CONNECTOR_ACCEPTANCE)[number];
    const missing = evaluateAcceptance(evidenceFor(one.key).slice(0, 2), now);
    expect(missing.accepted).toBe(false);
    expect(missing.connectors[0]?.blockers).toContain('round_trip:missing');

    const failed = evidenceFor(one.key);
    (failed[1] as AcceptanceEvidence).ok = false;
    expect(evaluateAcceptance(failed, now).connectors[0]?.blockers).toContain('live_test:failed');

    const stale = evidenceFor(one.key, true, '2026-11-01T10:00:00Z');
    expect(evaluateAcceptance(stale, now).connectors[0]?.blockers).toContain('cold_start:stale');

    const outOfOrder = evidenceFor(one.key);
    (outOfOrder[2] as AcceptanceEvidence).at = '2026-12-23T09:00:00Z';
    expect(evaluateAcceptance(outOfOrder, now).connectors[0]?.blockers).toContain('round_trip:out_of_order');

    const unknown = evaluateAcceptance(
      [...evidenceFor(one.key), { connector: 'nope', phase: 'cold_start', ok: true, at: now.toISOString(), detail: 'x', recordedBy: 'test' }],
      now,
    );
    expect(unknown.accepted).toBe(false);
    expect(unknown.unknownConnectors).toEqual(['nope']);
  });

  it('a later failure supersedes an earlier pass for the same phase', () => {
    const one = CONNECTOR_ACCEPTANCE[0] as (typeof CONNECTOR_ACCEPTANCE)[number];
    const rows = [
      ...evidenceFor(one.key),
      { connector: one.key, phase: 'live_test' as const, ok: false, at: '2026-12-23T11:00:00Z', detail: 'broke', recordedBy: 'test' },
    ];
    expect(evaluateAcceptance(rows, now).connectors[0]?.blockers).toContain('live_test:failed');
  });
});
