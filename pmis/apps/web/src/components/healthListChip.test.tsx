import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { HealthListChip } from '@/components/HealthListChip';
import type { BatchHealthItem } from '@/api/siteHealthBatch';

/** C5-11 (v2): the health badge in a list row — number AND band, the arrow only when the batch carries a direction, nothing when there is no score. */
const site: BatchHealthItem = {
  id: '00000000-0000-0000-0000-000000000001', has_score: true, score: 82, band: 'amber',
  previous_score: null, direction: 'none', delta: null, computed_at: '2026-12-12T00:00:00.000Z',
};
const company: BatchHealthItem = {
  id: '00000000-0000-0000-0000-000000000002', has_score: true, score: 74, band: 'amber',
  previous_score: 71, direction: 'up', delta: 3, period: '2026-11', rank: 3, rank_of: 12,
};
const none: BatchHealthItem = {
  id: '00000000-0000-0000-0000-000000000003', has_score: false, score: null, band: null,
  previous_score: null, direction: 'none', delta: null,
};

const show = (item: BatchHealthItem) =>
  renderApp(<HealthListChip item={item} testid="row-health" />);

describe('HealthListChip', () => {
  it('shows the site score and band with no arrow', () => {
    show(site);
    const chip = screen.getByTestId('row-health');
    expect(chip).toHaveAttribute('data-band', 'amber');
    expect(chip.textContent).toContain('82');
    expect(chip.textContent).not.toContain('▲');
    expect(chip.textContent).not.toContain('▼');
  });

  it('shows the company score with the up arrow and the frozen month in the tooltip', () => {
    show(company);
    const chip = screen.getByTestId('row-health');
    expect(chip.textContent).toContain('74');
    expect(chip.textContent).toContain('▲');
    expect(chip.getAttribute('title')).toContain('2026-11');
    expect(chip.getAttribute('title')).toContain('71');
  });

  it('shows nothing when there is no score', () => {
    show(none);
    expect(screen.queryByTestId('row-health')).toBeNull();
  });
});
