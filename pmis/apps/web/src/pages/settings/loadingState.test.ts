import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Loading state consistency: these Settings cards use the shared QueryFallback (role=status, aria-busy, a test id) instead of a bare paragraph.
const FILES = ['DashNumberFormatSettings', 'DashboardScreenSettings', 'DashCompareAllSettings', 'ExpiryRadar', 'DashDefaultFilterSettings', 'DashKeyboardSettings', 'DashEmptyStateSettings', 'DashPrintSettings'];

describe('Settings loading state', () => {
  it.each(FILES)('%s uses QueryFallback', (f) => {
    const s = readFileSync(new URL(`./${f}.tsx`, import.meta.url), 'utf8');
    expect(s).toContain('<QueryFallback queries={[q]}');
    expect(s).not.toContain("<p className=\"text-mute\">{t('common.loading')}</p>");
  });
});
