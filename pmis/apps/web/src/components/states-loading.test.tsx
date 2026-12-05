import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from 'i18next';
import '@/i18n';
import { LoadingSkeleton, QueryFallback } from './States';

/** UX-14: the skeleton shapes, the shimmer level and the loading fallback of the unified loading rule. */

let polish = { enabled: true, countUp: true, skeleton: true, charts: true, subtle: false, countUpMs: 600, shimmer: true };
vi.mock('@/lib/loadingPolish', () => ({ useLoadingPolish: () => polish }));

beforeEach(async () => {
  polish = { enabled: true, countUp: true, skeleton: true, charts: true, subtle: false, countUpMs: 600, shimmer: true };
  await i18n.changeLanguage('en');
});

const busy = { isError: false, error: null, refetch: () => Promise.resolve() };

describe('LoadingSkeleton variants (UX-14)', () => {
  it('list (default), text and table draw their shapes at the final size', () => {
    render(
      <>
        <LoadingSkeleton rows={3} testid="sk-list" />
        <LoadingSkeleton rows={3} variant="text" testid="sk-text" />
        <LoadingSkeleton rows={2} variant="table" testid="sk-table" />
      </>,
    );
    expect(screen.getByTestId('sk-list')).toHaveAttribute('data-variant', 'list');
    expect(screen.getByTestId('sk-list').querySelectorAll('.motion-shimmer').length).toBe(3);
    expect(screen.getByTestId('sk-text')).toHaveAttribute('data-variant', 'text');
    expect(screen.getByTestId('sk-text').querySelectorAll('.motion-shimmer').length).toBe(3);
    const table = screen.getByTestId('sk-table');
    expect(table).toHaveAttribute('data-variant', 'table');
    // a header row plus 2 rows of 4 cells
    expect(table.querySelectorAll('.motion-shimmer').length).toBe(1 + 2 * 4);
  });

  it('chart draws a row of bars of mixed heights, the shape of the chart that is coming', () => {
    render(<LoadingSkeleton variant="chart" testid="sk-chart" />);
    const el = screen.getByTestId('sk-chart');
    expect(el).toHaveAttribute('data-variant', 'chart');
    const barsEls = el.querySelectorAll('.motion-shimmer');
    expect(barsEls.length).toBe(7);
    const heights = Array.from(barsEls).map((b) => (b as HTMLElement).style.height);
    expect(new Set(heights).size).toBeGreaterThan(3);
  });

  it('level subtle (or the switch off) keeps static blocks without the shimmer sweep', () => {
    polish = { enabled: true, countUp: true, skeleton: true, charts: true, subtle: true, countUpMs: 300, shimmer: false };
    render(<LoadingSkeleton rows={2} testid="sk" />);
    expect(screen.getByTestId('sk').querySelectorAll('.motion-shimmer').length).toBe(0);
  });
});

describe('QueryFallback (UX-14)', () => {
  it('shows a short list skeleton while data is on its way', () => {
    render(<QueryFallback queries={[busy]} />);
    const el = screen.getByTestId('state-loading');
    expect(el).toHaveAttribute('data-variant', 'list');
    expect(el).toHaveAttribute('aria-busy', 'true');
  });

  it('with the polish off shows the plain loading line', async () => {
    polish = { enabled: false, countUp: false, skeleton: false, charts: false, subtle: false, countUpMs: 600, shimmer: false };
    render(<QueryFallback queries={[busy]} />);
    const el = screen.getByTestId('state-loading');
    expect(el.tagName).toBe('P');
    expect(el.textContent).toBe(i18n.t('common.loading'));
  });

  it('a failed read still shows the error state, never a skeleton', () => {
    render(<QueryFallback queries={[{ isError: true, error: new Error('x'), refetch: () => Promise.resolve() }]} />);
    expect(screen.getByTestId('state-loading-error')).toHaveAttribute('role', 'alert');
  });
});
