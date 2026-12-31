import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { pickerOptions } from '@/api/pmoFeatureBoards';
import { renderApp } from '@/test/utils';
import { PmoPicker } from './PmoPicker';

/** DOM-01: picker labels follow the UI language and the picker is fed by
 * GET /pmo/pickers records (the mock derives them from seeded portfolios). */
describe('DOM-01 PmoPicker', () => {
  it('pickerOptions prefers Arabic under ar and English otherwise', () => {
    const rows = [{ id: '1', code: 'PF-1', name_en: 'Portfolio One', name_ar: 'المحفظة الأولى' }];
    expect(pickerOptions(rows, 'ar')).toEqual([{ id: '1', label: 'PF-1 — المحفظة الأولى' }]);
    expect(pickerOptions(rows, 'en')).toEqual([{ id: '1', label: 'PF-1 — Portfolio One' }]);
    expect(pickerOptions(undefined, 'en')).toEqual([]);
  });

  it('lists seeded portfolios from /pmo/pickers and reports the pick', async () => {
    const onChange = vi.fn();
    renderApp(<PmoPicker kind="portfolios" value="" onChange={onChange} testId="pf-picker" />);
    await waitFor(() => expect(screen.getByRole('option', { name: /Foundation portfolio/ })).toBeInTheDocument());
    const select = screen.getByTestId('pf-picker') as HTMLSelectElement;
    const value = [...select.options].find((o) => o.textContent?.includes('Foundation portfolio'))!.value;
    fireEvent.change(select, { target: { value } });
    expect(onChange).toHaveBeenCalledWith(value);
  });

  it('search narrows the list through the q parameter', async () => {
    renderApp(<PmoPicker kind="projects" value="" onChange={() => undefined} testId="pr-picker" />);
    await waitFor(() => expect(screen.getByRole('option', { name: /First project/ })).toBeInTheDocument());
    fireEvent.change(screen.getByTestId('pr-picker-search'), { target: { value: 'Second' } });
    await waitFor(() => expect(screen.queryByRole('option', { name: /First project/ })).toBeNull());
    expect(screen.getByRole('option', { name: /Second project/ })).toBeInTheDocument();
  });
});
