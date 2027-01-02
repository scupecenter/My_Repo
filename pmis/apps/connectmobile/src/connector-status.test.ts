import { describe, expect, it } from 'vitest';
import { loadSlackMobileSummary } from './connector-status';
describe('connector mobile status', () => {
  it('all packages OFF by default, ar/en labels, no secret fields', async () => {
    const seen: string[] = [];
    const view = await loadSlackMobileSummary(async (req) => {
      seen.push(`${req.method} ${req.path}`);
      return { items: [{ key: 'slack', label: 'Slack', enabled: true }] };
    }, 'en');
    expect(seen).toEqual(['GET /settings/integrations/external/slack/mobile-summary']);
    expect(view).toEqual({ key: 'slack', label: 'Slack', enabled: true });
    expect(JSON.stringify(view)).not.toMatch(/secret|token|proof/i);
    expect(await loadSlackMobileSummary(async () => ({}), 'ar'))
      .toEqual({ key: 'slack', label: 'سلاك', enabled: false });
  });
});
