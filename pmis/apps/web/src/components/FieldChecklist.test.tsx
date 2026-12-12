import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import i18n from 'i18next';
import { FieldChecklist } from './FieldChecklist';

afterEach(async () => { await i18n.changeLanguage('en'); });
const items = [{ id: 'i1', label: 'Rebar', done: false }, { id: 'i2', label: 'Formwork', done: true }];

describe('FieldChecklist', () => {
  it('speaks English and Arabic', async () => {
    const { unmount } = render(<FieldChecklist items={items} canEdit pending={new Map()} onTick={() => {}} />);
    expect(screen.getByText(/Checklist: 1 of 2 done/)).toBeInTheDocument();
    unmount();
    await i18n.changeLanguage('ar');
    render(<FieldChecklist items={items} canEdit pending={new Map()} onTick={() => {}} />);
    expect(screen.getByText(/قائمة التحقق: تم 1 من 2/)).toBeInTheDocument();
  });

  it('a click asks to queue the new state; a waiting tick shows its state and a waiting mark', async () => {
    const onTick = vi.fn();
    render(<FieldChecklist items={items} canEdit pending={new Map([['i1', true]])} onTick={onTick} />);
    const boxes = screen.getAllByTestId('field-checklist-item') as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([true, true]);
    expect(screen.getByText('waiting to send')).toBeInTheDocument();
    await userEvent.setup().click(boxes[1]!);
    expect(onTick).toHaveBeenCalledWith(items[1], false);
  });

  it('is read only when the person cannot edit the checklist', () => {
    render(<FieldChecklist items={items} canEdit={false} pending={new Map()} onTick={() => {}} />);
    for (const b of screen.getAllByTestId('field-checklist-item')) expect(b).toBeDisabled();
    expect(screen.getByText('You cannot change this checklist.')).toBeInTheDocument();
  });
});
