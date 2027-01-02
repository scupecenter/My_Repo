import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { SelectionStatusBar } from './SelectionStatusBar';
import { renderApp } from '@/test/utils';

const columns = [
  { code: 'probability', label: 'Probability', type: 'number' },
  { code: 'impact', label: 'Impact', type: 'number' },
  { code: 'statement', label: 'Statement', type: 'text' },
];
const rows = [
  { data: { probability: 3, impact: 4, statement: 'a' } },
  { data: { probability: 2, impact: 5, statement: 'b' } },
];

describe('selection status bar (C3-4)', () => {
  beforeEach(() => localStorage.clear());

  it('shows the five functions live, declares the local scope, and names the server figure as the PMO reference', () => {
    renderApp(
      <SelectionStatusBar
        registerKey="risks" columns={columns} rows={rows} loaded={10} filtered={40}
        server={{ key: 'risks', filtered: 40, columns: [{ code: 'probability', count: 40, sum: 100, avg: 2.5, min: 1, max: 5 }] }}
      />,
    );
    expect(screen.getByTestId('selection-status-bar')).toBeTruthy();
    expect(screen.getByTestId('status-bar-probability-sum').textContent).toContain('5');
    expect(screen.getByTestId('status-bar-probability-avg').textContent).toContain('2.5');
    expect(screen.getByTestId('status-bar-probability-min').textContent).toContain('2');
    expect(screen.getByTestId('status-bar-probability-max').textContent).toContain('3');
    expect(screen.getByTestId('status-bar-probability-sum-server').textContent).toContain('100');
    // text takes count only, never an average
    expect(screen.queryByTestId('status-bar-statement-avg')).toBeNull();
    expect(screen.getByTestId('status-bar-statement-count')).toBeTruthy();
    // PMO headline: total exposure 12 + 10
    expect(screen.getByTestId('status-bar-pmo').textContent).toContain('22');
    expect(screen.getByTestId('status-bar-scope').textContent).toMatch(/local|محلي/i);
    expect(screen.getByTestId('status-bar-reference').textContent).toMatch(/PMO/);
  });

  it('the displayed functions are a per-device choice', () => {
    renderApp(<SelectionStatusBar registerKey="procurement" columns={columns} rows={rows} loaded={2} filtered={2} />);
    fireEvent.click(screen.getByTestId('status-bar-fn-avg'));
    expect(screen.queryByTestId('status-bar-probability-avg')).toBeNull();
    expect(JSON.parse(localStorage.getItem('workspace.statusbar.fns')!)).not.toContain('avg');
  });

  it('stays hidden with no selection and when totals_row is off on this device', () => {
    const { rerender } = renderApp(<SelectionStatusBar registerKey="risks" columns={columns} rows={[]} loaded={10} filtered={10} />);
    expect(screen.queryByTestId('selection-status-bar')).toBeNull();
    localStorage.setItem('workspace.extra.totals_row', 'false');
    rerender(<SelectionStatusBar registerKey="risks" columns={columns} rows={rows} loaded={10} filtered={10} />);
    expect(screen.queryByTestId('selection-status-bar')).toBeNull();
  });
});
