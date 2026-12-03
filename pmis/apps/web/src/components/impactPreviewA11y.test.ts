import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Static check (a11y audit of the setting impact previews): the unavailable line is announced, the result
// containers are live regions, and the WIP preview names the empty case (no column crosses the limit).
const s = readFileSync('src/components/ImpactPreview.tsx', 'utf8');

describe('impact preview a11y', () => {
  it('every impact-unavailable line is a status', () => {
    const all = s.split('data-testid="impact-unavailable"').length - 1;
    const announced = s.split('role="status" data-testid="impact-unavailable"').length - 1;
    expect(all).toBeGreaterThan(0);
    expect(announced).toBe(all);
  });
  it('the three result containers are polite live regions', () => {
    for (const id of ['impact-idle', 'impact-wip', 'impact-contractors']) {
      expect(s).toContain(`aria-live="polite" data-testid="${id}"`);
    }
  });
  it('the WIP preview says when nothing crosses the limit', () => {
    expect(s).toContain("t('impact.wip_none_changed')");
    expect(s).toContain('data-testid="impact-wip-none"');
  });
});
