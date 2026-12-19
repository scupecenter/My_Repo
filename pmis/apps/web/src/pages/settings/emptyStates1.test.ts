import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Empty states: editors with zero rows show a hint, in both languages.
const CASES: [string, string][] = [['DeriveRules', 'derive-empty'], ['GecolOrderWarnings', 'gow-empty'], ['StartChecklist', 'sc-empty']];

describe('empty-state hints', () => {
  it.each(CASES)('%s shows %s', (f, id) => {
    const s = readFileSync(join(__dirname, `${f}.tsx`), 'utf8');
    expect(s).toContain(`data-testid="${id}"`);
  });
  it.each(['en', 'ar'])('%s has the keys', (l) => {
    const j = JSON.parse(readFileSync(join(__dirname, '../../i18n', `${l}.json`), 'utf8'));
    expect(j.deriveRules.none).toBeTruthy();
    expect(j.gecolOrder.none).toBeTruthy();
    expect(j.settings.startChecklist_none).toBeTruthy();
  });
});
