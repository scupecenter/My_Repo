import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Empty states: editors with zero rows show a hint, in both languages.
const CASES: [string, string][] = [['DeriveRules', 'derive-empty'], ['GecolOrderWarnings', 'gow-empty'], ['StartChecklist', 'sc-empty']];

describe('empty-state hints', () => {
  it.each(CASES)('%s shows %s', (f, id) => {
    const s = readFileSync(new URL(`./${f}.tsx`, import.meta.url), 'utf8');
    expect(s).toContain(`data-testid="${id}"`);
  });
  it.each(['en', 'ar'])('%s has the keys', (l) => {
    const j = JSON.parse(readFileSync(new URL(`../../i18n/${l}.json`, import.meta.url), 'utf8'));
    expect(j.deriveRules.none).toBeTruthy();
    expect(j.gecolOrder.none).toBeTruthy();
    expect(j.settings.startChecklist_none).toBeTruthy();
  });
});
