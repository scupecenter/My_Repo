import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FilterField, FilterGrid, FilterPills } from './FilterField';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

describe('Filter field (DS-9) and applied-filter pills (LI-5)', () => {
  it('puts the label above the control and keeps More fields in the page', async () => {
    renderApp(<FilterGrid primary={<FilterField label="Stream"><select data-testid="a"><option>x</option></select></FilterField>} secondary={<FilterField label="Compare"><select data-testid="b"><option>y</option></select></FilterField>} />);
    expect(screen.getByLabelText('Stream')).toBe(screen.getByTestId('a'));
    expect(screen.getByTestId('b')).toBeInTheDocument();
    expect(screen.getByTestId('filter-secondary').className).toContain('hidden');
    await userEvent.click(screen.getByTestId('filter-more'));
    expect(screen.getByTestId('filter-secondary').className).toContain('contents');
    await userEvent.click(screen.getByTestId('filter-sheet-open'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('filter-sheet-close'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('shows nothing without filters; with filters, the count, a remove per pill and Clear all', async () => {
    const rm = vi.fn(); const clear = vi.fn();
    const { rerender } = render(<FilterPills pills={[]} onClearAll={clear} />);
    expect(screen.queryByTestId('filter-pills')).toBeNull();
    rerender(<FilterPills pills={[{ key: 'a', label: 'Stream: X', onRemove: rm }, { key: 'b', label: 'View: Y', onRemove: rm }]} onClearAll={clear} />);
    expect(screen.getByTestId('filter-pills-count')).toHaveTextContent('2');
    await userEvent.click(screen.getByTestId('filter-pill-remove-a'));
    expect(rm).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByTestId('filter-pills-clear'));
    expect(clear).toHaveBeenCalledTimes(1);
  });
  it('the dashboard shows a pill for an applied filter and removes it', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/dashboard?project_phase=P1' });
    expect(await screen.findByTestId('filter-pill-phase')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('filter-pill-remove-phase'));
    expect(screen.queryByTestId('filter-pill-phase')).toBeNull();
  });
});
