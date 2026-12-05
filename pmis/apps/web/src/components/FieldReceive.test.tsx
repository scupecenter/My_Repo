import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from 'i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { FieldReceive, matchReceiveItem } from './FieldReceive';

const ITEMS = [{ id: 'i1', code: 'TW-100', name: 'Tower' }, { id: 'i2', code: 'CB-7', name: null }];
const ORDERS = [{ id: 'o1', label: 'PO-9 · Cabling' }];
afterEach(async () => { await i18n.changeLanguage('en'); });

describe('FieldReceive', () => {
  it('matches the code exactly, ignoring case, then by its start', () => {
    expect(matchReceiveItem(ITEMS, 'tw-100')?.id).toBe('i1');
    expect(matchReceiveItem(ITEMS, 'CB')?.id).toBe('i2');
    expect(matchReceiveItem(ITEMS, 'zz')).toBeNull();
  });

  it('needs an order and a quantity above zero; queues the lines with the order', async () => {
    const onQueue = vi.fn(async () => true);
    render(<FieldReceive items={ITEMS} orders={ORDERS} onQueue={onQueue} />);
    const u = userEvent.setup();
    expect(screen.getByTestId('field-receive-save')).toBeDisabled();
    await u.type(screen.getByTestId('field-receive-code'), 'nope{Enter}');
    expect(screen.getByTestId('field-receive-miss')).toBeInTheDocument();
    await u.clear(screen.getByTestId('field-receive-code'));
    await u.type(screen.getByTestId('field-receive-code'), 'tw-100{Enter}');
    expect(screen.getAllByTestId('field-receive-line')).toHaveLength(1);
    expect(screen.getByTestId('field-receive-save')).toBeDisabled();
    await u.selectOptions(screen.getByTestId('field-receive-order'), 'o1');
    await u.clear(screen.getByTestId('field-receive-qty-0'));
    await u.type(screen.getByTestId('field-receive-qty-0'), '0');
    expect(screen.getByTestId('field-receive-save')).toBeDisabled();
    await u.clear(screen.getByTestId('field-receive-qty-0'));
    await u.type(screen.getByTestId('field-receive-qty-0'), '12');
    await u.type(screen.getByTestId('field-receive-doc'), 'DN-1');
    await u.click(screen.getByTestId('field-receive-save'));
    expect(onQueue).toHaveBeenCalledWith({ orderId: 'o1', docNo: 'DN-1', lines: [{ item_id: 'i1', qty: 12, item_label: 'TW-100' }] }, 'PO-9 · Cabling');
    expect(screen.queryAllByTestId('field-receive-line')).toHaveLength(0);
  });

  it('speaks Arabic', async () => {
    await i18n.changeLanguage('ar');
    render(<FieldReceive items={ITEMS} orders={[]} onQueue={async () => true} />);
    expect(screen.getByText('استلام مقابل أمر')).toBeInTheDocument();
    expect(screen.getByTestId('field-receive-no-orders')).toBeInTheDocument();
  });
});
