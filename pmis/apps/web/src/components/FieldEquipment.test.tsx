import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from 'i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { FieldEquipment, matchEquipment } from './FieldEquipment';

const ITEMS = [
  { id: 'r1', equipment_no: 'EQ-001', name: 'Total station', serial_no: 'SN-77', custodian: null },
  { id: 'r2', equipment_no: 'EQ-002', name: 'Drill', serial_no: null, custodian: 'me' },
  { id: 'r3', equipment_no: 'EQ-003', name: 'Ladder', serial_no: null, custodian: 'other' },
];
afterEach(async () => { await i18n.changeLanguage('en'); });

describe('FieldEquipment', () => {
  it('finds by equipment number or serial number, exact first, then by start', () => {
    expect(matchEquipment(ITEMS, 'eq-002')?.id).toBe('r2');
    expect(matchEquipment(ITEMS, 'sn-77')?.id).toBe('r1');
    expect(matchEquipment(ITEMS, 'EQ-00')?.id).toBe('r1');
    expect(matchEquipment(ITEMS, 'zz')).toBeNull();
    expect(matchEquipment(ITEMS, '  ')).toBeNull();
  });

  it('finds an item, says who holds it, and queues a check-out then a check-in', async () => {
    const onQueue = vi.fn(async () => true);
    render(<FieldEquipment items={ITEMS} me="me" onQueue={onQueue} />);
    const u = userEvent.setup();
    await u.type(screen.getByTestId('field-equip-code'), 'nope{Enter}');
    expect(screen.getByTestId('field-equip-miss')).toBeInTheDocument();
    await u.clear(screen.getByTestId('field-equip-code'));
    await u.type(screen.getByTestId('field-equip-code'), 'eq-003{Enter}');
    expect(screen.getByTestId('field-equip-state')).toHaveTextContent('someone else');
    await u.click(screen.getByTestId('field-equip-out'));
    expect(onQueue).toHaveBeenCalledWith(ITEMS[2], 'out');
    expect(screen.queryByTestId('field-equip-found')).not.toBeInTheDocument();
    await u.type(screen.getByTestId('field-equip-code'), 'EQ-002{Enter}');
    expect(screen.getByTestId('field-equip-state')).toHaveTextContent('Held by you');
    await u.click(screen.getByTestId('field-equip-in'));
    expect(onQueue).toHaveBeenLastCalledWith(ITEMS[1], 'in');
  });

  it('speaks Arabic and says when the device has no equipment', async () => {
    await i18n.changeLanguage('ar');
    render(<FieldEquipment items={[]} me="me" onQueue={async () => true} />);
    expect(screen.getByText('تسليم أداة أو إعادتها')).toBeInTheDocument();
    expect(screen.getByTestId('field-equip-none')).toBeInTheDocument();
  });
});
