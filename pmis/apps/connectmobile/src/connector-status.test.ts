import { describe, expect, it } from 'vitest';
import { connectorMobileStatus, CONNECTOR_MOBILE_DEFAULTS, loadSlackMobileSummary } from './connector-status';
describe('connector mobile status', () => {
  it('all packages OFF by default, ar/en labels, no secret fields', async () => {
    expect(CONNECTOR_MOBILE_DEFAULTS.every((c) => !c.enabled)).toBe(true);
    const ar = connectorMobileStatus({ slack: { enabled: true } }, 'ar');
    expect(ar.find((c) => c.key === 'slack')).toEqual({ key: 'slack', label: 'سلاك', enabled: true });
    expect(JSON.stringify(ar)).not.toMatch(/secret|token|proof/i);
    const seen: string[] = [];
    const view = await loadSlackMobileSummary(async (req) => {
      seen.push(`${req.method} ${req.path}`);
      return { items: [{ key: 'slack', label: 'Slack', enabled: true }] };
    }, 'en');
    expect(seen).toEqual(['GET /settings/integrations/external/slack/mobile-summary']);
    expect(view).toEqual({ key: 'slack', label: 'Slack', enabled: true });
    expect(await loadSlackMobileSummary(async () => ({}), 'ar'))
      .toEqual({ key: 'slack', label: 'سلاك', enabled: false });
  });
});
