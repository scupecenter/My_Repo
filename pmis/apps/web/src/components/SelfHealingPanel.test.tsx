import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** 12702 panel contract: mounted on both screens, full settings, reasoned actions. */
const here = join(__dirname);
const panel = readFileSync(join(here, 'SelfHealingPanel.tsx'), 'utf8');
const outbound = readFileSync(join(here, '..', 'pages', 'settings', 'OutboundSettings.tsx'), 'utf8');
const intfw = readFileSync(join(here, '..', 'pages', 'settings', 'IntegrationFramework.tsx'), 'utf8');

describe('SelfHealingPanel (12702)', () => {
  it('is mounted on the outbound and connections screens', () => {
    expect(outbound).toContain('<SelfHealingPanel />');
    expect(intfw).toContain('<SelfHealingPanel />');
  });
  it('carries the full settings and audited actions', () => {
    for (const id of ['sh-suppression-enabled', 'sh-feedback-secret', 'sh-oauth-auto',
      'sh-adaptive', 'sh-probe', 'sh-dlq-replay', 'sh-run', 'sh-manual-add', 'sh-reason']) {
      expect(panel).toContain(id);
    }
    expect(panel).toContain('/settings/integrations/self-healing');
  });
});
