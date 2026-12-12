import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { FieldStock, matchItem } from './FieldStock';

const ITEMS = [{ id: 'i1', code: 'CAB-100', name: 'Cable' }, { id: 'i2', code: 'ANT-5', name: 'Antenna' }];
const SITES = [{ id: 's1', code: 'TRP-001' }];

describe('matchItem', () => {
  it('matches the code exactly, then ignoring case, then by its start', () => {
    expect(matchItem(ITEMS, 'ANT-5')?.id).toBe('i2');
    expect(matchItem(ITEMS, ' cab-100 ')?.id).toBe('i1');
    expect(matchItem(ITEMS, 'CAB')?.id).toBe('i1');
    expect(matchItem(ITEMS, 'zzz')).toBeNull();
    expect(matchItem(ITEMS, '')).toBeNull();
  });
});

describe('FieldStock', () => {
  it('builds a note from typed codes and hands it to the queue; an unknown code is said, not added', async () => {
    const onQueue = vi.fn(async () => true);
    const u = userEvent.setup();
    render(<I18nextProvider i18n={i18n}><FieldStock items={ITEMS} sites={SITES} onQueue={onQueue} /></I18nextProvider>);
    expect(screen.getByTestId('field-stock-save')).toBeDisabled();
    await u.type(screen.getByTestId('field-stock-code'), 'nope{Enter}');
    expect(screen.getByTestId('field-stock-miss')).toBeInTheDocument();
    await u.clear(screen.getByTestId('field-stock-code'));
    await u.type(screen.getByTestId('field-stock-code'), 'CAB-100{Enter}');
    await u.selectOptions(screen.getByTestId('field-stock-site'), 's1');
    await u.clear(screen.getByTestId('field-stock-qty-0'));
    await u.type(screen.getByTestId('field-stock-qty-0'), '3');
    await u.click(screen.getByTestId('field-stock-save'));
    await waitFor(() => expect(onQueue).toHaveBeenCalledTimes(1));
    expect(onQueue).toHaveBeenCalledWith({ record_type: 'te_dn', site_id: 's1', lines: [{ item_id: 'i1', qty: 3, item_label: 'CAB-100' }] }, 'TE_DN TRP-001');
    await waitFor(() => expect(screen.queryAllByTestId('field-stock-line')).toHaveLength(0));
  });
});
