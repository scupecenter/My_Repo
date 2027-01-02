import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Dialog, Menu, SearchInput, Table, TBody, Td, Th, THead, Tabs, Tr } from '.';
import { DEFAULT_UI_DENSITY, resolveUiDensity, uiDensityFromTableDensity } from './density';

describe('adapted Carbon foundation primitives', () => {
  it('density defaults to comfortable, compact is optional, stored values are only mapped', () => {
    expect(DEFAULT_UI_DENSITY).toBe('comfortable');
    expect(resolveUiDensity(undefined)).toBe('comfortable');
    expect(resolveUiDensity('compact')).toBe('compact');
    expect(resolveUiDensity('bogus')).toBe('comfortable');
    expect(uiDensityFromTableDensity('compact')).toBe('compact');
    expect(uiDensityFromTableDensity('normal')).toBe('comfortable');
    expect(uiDensityFromTableDensity('comfortable')).toBe('comfortable');
    expect(uiDensityFromTableDensity(undefined)).toBe('comfortable');
  });
  it('SearchInput is a search field and clear only reports to the caller', () => {
    const onClear = vi.fn();
    render(<SearchInput aria-label="Search sites" value="abc" onChange={() => {}} onClear={onClear} />);
    expect(screen.getByLabelText('Search sites')).toHaveAttribute('type', 'search');
    fireEvent.click(screen.getByRole('button', { name: /clear/i }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
  it('Tabs select by click and arrow keys, badges kept', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Tabs label="Views" onChange={onChange} items={[{ id: 'a', label: 'Alpha', badge: 3 }, { id: 'b', label: 'Beta' }]} />);
    expect(screen.getByRole('tab', { name: /Alpha/ })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('tab', { name: 'Beta' }));
    expect(onChange).toHaveBeenCalledWith('b');
    screen.getByRole('tab', { name: 'Beta' }).focus();
    await user.keyboard('{ArrowLeft}');
    expect(onChange).toHaveBeenCalledWith('a');
  });
  it('Menu opens, selects, and closes on Escape', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Menu label="Actions" items={[{ id: 'edit', label: 'Edit', onSelect }, { id: 'off', label: 'Off', disabled: true, onSelect: () => {} }]} />);
    await user.click(screen.getByRole('button', { name: /Actions/ }));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Actions/ }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
  });
  it('Dialog is modal, labelled, and Escape asks the caller to close', () => {
    const onClose = vi.fn();
    const { rerender } = render(<Dialog open={false} title="Confirm" onClose={onClose}>Body</Dialog>);
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<Dialog open title="Confirm" onClose={onClose} footer={<span>Foot</span>}>Body</Dialog>);
    const dlg = screen.getByRole('dialog', { name: 'Confirm' });
    expect(dlg).toHaveAttribute('aria-modal', 'true');
    fireEvent.keyDown(dlg, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('Dialog traps Tab inside the panel and returns focus to the opener on close', () => {
    const onClose = vi.fn();
    const { rerender } = render(<><button type="button">Open</button><Dialog open={false} title="Confirm" onClose={onClose}><button type="button">Inside</button></Dialog></>);
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    rerender(<><button type="button">Open</button><Dialog open title="Confirm" onClose={onClose}><button type="button">Inside</button></Dialog></>);
    const dlg = screen.getByRole('dialog', { name: 'Confirm' });
    expect(dlg).toHaveFocus();
    const inside = screen.getByRole('button', { name: 'Inside' });
    inside.focus();
    fireEvent.keyDown(inside, { key: 'Tab' });
    expect(screen.getByRole('button', { name: /close/i })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(inside).toHaveFocus();
    rerender(<><button type="button">Open</button><Dialog open={false} title="Confirm" onClose={onClose}><button type="button">Inside</button></Dialog></>);
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });
  it('Table is semantic, comfortable by default and compact on request', () => {
    const { container, rerender } = render(
      <Table aria-label="Sites"><THead><Tr><Th>Code</Th></Tr></THead><TBody><Tr><Td>TR101</Td></Tr></TBody></Table>,
    );
    expect(screen.getByRole('table', { name: 'Sites' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Code' })).toBeInTheDocument();
    expect(container.querySelector('[data-density]')).toHaveAttribute('data-density', 'comfortable');
    rerender(<Table density="compact" aria-label="Sites"><TBody><Tr><Td>TR101</Td></Tr></TBody></Table>);
    expect(container.querySelector('[data-density]')).toHaveAttribute('data-density', 'compact');
  });
});
