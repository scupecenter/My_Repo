import { describe, expect, it } from 'vitest';
import {
  isCacheGroup, perfRegressionVerdict, pseudonymFor, siemEcsDocument,
  siemSyslogLine, stepUpRequiredForKey,
} from '../src/settings/architecture-ops.rules';

describe('ARC 1E rules', () => {
  it('formats a CEF syslog line and an ECS document', () => {
    const e = { id: 7, stream: 'security' as const, kind: 'sign_in.failed', severity: 'warning' as const, at: '2026-12-28T00:00:00Z', actor: 'a@b.c', detail: 'bad | pipe' };
    expect(siemSyslogLine(e, 'host1')).toContain('CEF:0|TelecomALM|Platform|1|sign_in.failed');
    expect(siemSyslogLine(e, 'host1')).toContain('bad \\| pipe');
    expect(siemEcsDocument(e)['event.action']).toBe('sign_in.failed');
  });
  it('pseudonym is stable and shaped as an invalid address', () => {
    expect(pseudonymFor('abcdef0123456789ffff')).toBe('anon-abcdef0123456789@invalid');
  });
  it('perf regression fails only in enforce mode with a baseline', () => {
    const base = { baselineBytes: 100, currentBytes: 120 };
    expect(perfRegressionVerdict({ mode: 'warn', baselineEstablished: true, ...base }).verdict).toBe('warn');
    expect(perfRegressionVerdict({ mode: 'enforce', baselineEstablished: false, ...base }).verdict).toBe('warn');
    expect(perfRegressionVerdict({ mode: 'enforce', baselineEstablished: true, ...base }).verdict).toBe('fail');
    expect(perfRegressionVerdict({ mode: 'enforce', baselineEstablished: true, baselineBytes: 100, currentBytes: 105 }).verdict).toBe('pass');
  });
  it('step-up key classes match ARC-17', () => {
    for (const k of ['security.api_tokens', 'data_reset.settings', 'integrations.x', 'retention', 'backup.schedule', 'ai.actions.enabled']) {
      expect(stepUpRequiredForKey(k)).toBe(true);
    }
    expect(stepUpRequiredForKey('dashboard.title')).toBe(false);
  });
  it('cache groups are the three NOTIFY groups', () => {
    expect(isCacheGroup('settings')).toBe(true);
    expect(isCacheGroup('nope')).toBe(false);
  });
});
