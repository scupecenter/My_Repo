import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// The runner is the one registry/verdict; there is no second copy in the API.
// @ts-expect-error plain .mjs runner without type declarations
import { CONNECTOR_KEYS, PHASES, evaluate } from '../../../tools/acceptance/connector-acceptance.mjs';

/**
 * Connector acceptance runner: the registry covers every connector surface
 * and the verdict is fail-closed. Pure checks, no database, no network.
 */
const root = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const now = new Date('2026-12-23T12:00:00Z');
const evidenceFor = (key: string, ok = true, at = '2026-12-23T10:00:00Z') =>
  (PHASES as string[]).map((phase, i) => ({
    connector: key,
    phase,
    ok,
    at: new Date(Date.parse(at) + i * 60_000).toISOString(),
    detail: 'proved',
    recordedBy: 'test',
  }));

describe('connector acceptance registry (runner)', () => {
  it('covers every external-integration kind, mail provider, channel and template', () => {
    const keys = new Set<string>(CONNECTOR_KEYS as string[]);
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
      const alias: Record<string, string> = { microsoft_teams: 'ext_teams', sharepoint: 'ext_sharepoint', generic: 'ext_esign' };
      const covered = keys.has(alias[provider] ?? '') || [...keys].some((k) => k.endsWith(provider) || k.includes(provider));
      expect(covered, `template provider ${provider} not in acceptance registry`).toBe(true);
    }
    expect((CONNECTOR_KEYS as string[]).length).toBe(31);
    expect(keys.size).toBe(31);
    const script = read('tools/acceptance/connector-acceptance.mjs');
    expect(script).not.toMatch(/readFileSync\([^)]*\.env|process\.env\.[A-Z_]*KEY/);
    expect(script).toContain('VERDICT: NOT ACCEPTED');
    expect(script).not.toContain('/settings/external-monitor/ping');
  });
});

describe('connector acceptance verdict (fail-closed)', () => {
  it('accepts only when every connector passed all three phases in order, fresh', () => {
    const all = (CONNECTOR_KEYS as string[]).flatMap((k) => evidenceFor(k));
    const verdict = evaluate(all, now);
    expect(verdict.accepted).toBe(true);
    expect(verdict.connectors.every((c: { accepted: boolean; blockers: string[] }) => c.accepted && c.blockers.length === 0)).toBe(true);
  });

  it('missing, failed, stale, out-of-order and unknown evidence all block', () => {
    const one = (CONNECTOR_KEYS as string[])[0] as string;
    const missing = evaluate(evidenceFor(one).slice(0, 2), now);
    expect(missing.accepted).toBe(false);
    expect(missing.connectors[0]?.blockers).toContain('round_trip:missing');

    const failed = evidenceFor(one);
    (failed[1] as { ok: boolean }).ok = false;
    expect(evaluate(failed, now).connectors[0]?.blockers).toContain('live_test:failed');

    const stale = evidenceFor(one, true, '2026-11-01T10:00:00Z');
    expect(evaluate(stale, now).connectors[0]?.blockers).toContain('cold_start:stale');

    const outOfOrder = evidenceFor(one);
    (outOfOrder[2] as { at: string }).at = '2026-12-23T09:00:00Z';
    expect(evaluate(outOfOrder, now).connectors[0]?.blockers).toContain('round_trip:out_of_order');

    const unknown = evaluate(
      [...evidenceFor(one), { connector: 'nope', phase: 'cold_start', ok: true, at: now.toISOString(), detail: 'x', recordedBy: 'test' }],
      now,
    );
    expect(unknown.accepted).toBe(false);
    expect(unknown.unknown).toEqual(['nope']);
  });

  it('a later failure supersedes an earlier pass for the same phase', () => {
    const one = (CONNECTOR_KEYS as string[])[0] as string;
    const rows = [
      ...evidenceFor(one),
      { connector: one, phase: 'live_test', ok: false, at: '2026-12-23T11:00:00Z', detail: 'broke', recordedBy: 'test' },
    ];
    expect(evaluate(rows, now).connectors[0]?.blockers).toContain('live_test:failed');
  });
});
