import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Loading state consistency: these Settings cards use the shared QueryFallback (role=status, aria-busy, a test id) instead of a bare paragraph
// or a blank gap (the last four returned null while the query settled, hiding errors too).
const FILES = ['DashNumberFormatSettings', 'DashboardScreenSettings', 'DashCompareAllSettings', 'ExpiryRadar', 'DashDefaultFilterSettings', 'DashKeyboardSettings', 'DashEmptyStateSettings', 'DashPrintSettings', 'FinanceReadersPanel', 'OtherReminders', 'CustomWidgets', 'TargetPolicyPanel'];

describe('Settings loading state', () => {
  it.each(FILES)('%s uses QueryFallback', (f) => {
    const s = readFileSync(join(__dirname, `${f}.tsx`), 'utf8');
    expect(s).toContain('<QueryFallback queries={[q]}');
    expect(s).not.toContain("<p className=\"text-mute\">{t('common.loading')}</p>");
  });
});
