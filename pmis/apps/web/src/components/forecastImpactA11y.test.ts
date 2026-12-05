import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Static check (a11y audit of #2380): the forecast impact box announces its unavailable state and its result.
const s = readFileSync('src/components/ForecastImpact.tsx', 'utf8');

describe('forecast impact a11y', () => {
  it('the unavailable line is a status and the result box is a live region', () => {
    expect(s).toContain('role="status" data-testid="impact-unavailable"');
    expect(s).toContain('aria-live="polite" data-testid="impact-forecast"');
  });
});
