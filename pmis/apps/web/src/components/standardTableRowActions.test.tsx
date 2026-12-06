import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { StandardTable, type StdCol } from './StandardTable';

type R = { id: string; name: string };
const cols: StdCol<R>[] = [{ id: 'name', label: 'Name', w: 120, text: (r) => r.name, cell: (r) => r.name }];
const rows: R[] = [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }];
const table = (extra: object = {}) => <StandardTable<R> screen="t-qa" testid="t" cols={cols} rows={rows} rowId={(r) => r.id} exportName="t" {...extra} />;

describe('StandardTable rowActions (LI-7)', () => {
  it('adds nothing to a row without the prop', async () => {
    await signIn('pm');
    const { container } = renderApp(table());
    expect(container.querySelectorAll('[data-ctx-action]').length).toBe(0);
    expect(container.querySelectorAll('[role="row"] button').length).toBe(0);
  });
  it('renders one control per given action, only for rows that have it, and runs it', async () => {
    await signIn('pm');
    const edit = vi.fn();
    const { container } = renderApp(table({ rowActions: (r: R) => (r.id === 'a' ? { edit, assign: undefined } : {}) }));
    expect(container.querySelectorAll('[data-ctx-action]').length).toBe(1);
    fireEvent.click(screen.getByTestId('t-qa-edit-a'));
    expect(edit).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('t-qa-edit-b')).toBeNull();
  });
  it('a click on the control does not open the row', async () => {
    await signIn('pm');
    const open = vi.fn(); const edit = vi.fn();
    renderApp(table({ onOpen: open, rowActions: () => ({ edit }) }));
    fireEvent.click(screen.getByTestId('t-qa-edit-a'));
    expect(edit).toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });
});
