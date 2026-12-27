import { describe, expect, it } from 'vitest';
import { connectorMobileStatus, CONNECTOR_MOBILE_DEFAULTS, SLACK_MOBILE_SUMMARY, slackMobileSummaryView } from './connector-status';
describe('connector mobile status', () => {
  it('all packages OFF by default, ar/en labels, no secret fields', () => {
    expect(CONNECTOR_MOBILE_DEFAULTS.every((c) => !c.enabled)).toBe(true);
    const ar = connectorMobileStatus({ slack: { enabled: true } }, 'ar');
    expect(ar.find((c) => c.key === 'slack')).toEqual({ key: 'slack', label: 'سلاك', enabled: true });
    expect(JSON.stringify(ar)).not.toMatch(/secret|token|proof/i);
    expect(SLACK_MOBILE_SUMMARY.path).toBe('/settings/integrations/external/slack/mobile-summary');
    expect(slackMobileSummaryView({ items: [{ key: 'slack', label: 'Slack', enabled: true }] }, 'en'))
      .toEqual({ key: 'slack', label: 'Slack', enabled: true });
    expect(slackMobileSummaryView({}, 'ar')).toEqual({ key: 'slack', label: 'سلاك', enabled: false });
  });
});
