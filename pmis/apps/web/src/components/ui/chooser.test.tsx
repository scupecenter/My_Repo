import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Chooser, type ChooserOption } from './Chooser';

const OPTS: ChooserOption[] = [
  { id: 'a', label: 'Alpha', group: 'Letters' }, { id: 'b', label: 'Beta', group: 'Letters', hint: 'second' }, { id: 'c', label: 'Gamma', group: 'More' }, { id: 'd', label: 'Delta', disabled: true },
];

function Multi({ onCreate }: { onCreate?: (t: string) => void }) {
  const [sel, setSel] = useState<ChooserOption[]>([]);
  return <Chooser testid="ch" label="Pick" placeholder="Pick" emptyText="None" options={OPTS} selected={sel} multiple maxChips={2} recentsKey="t" onCreate={onCreate}
    onPick={(o) => setSel([...sel, o])} onRemove={(o) => setSel(sel.filter((x) => x.id !== o.id))} />;
}

describe('Chooser', () => {
  beforeEach(() => localStorage.clear());
  it('filters as you type, groups, and picks with the keyboard', async () => {
    const u = userEvent.setup();
    render(<Multi />);
    await u.click(screen.getByTestId('ch'));
    expect(screen.getByText('Letters')).toBeInTheDocument();
    await u.type(screen.getByTestId('ch'), 'gam');
    expect(screen.queryByTestId('ch-opt-a')).toBeNull();
    fireEvent.keyDown(screen.getByTestId('ch'), { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'common.remove' })).toBeInTheDocument();
  });
  it('shows chips with +N past the limit and expands', async () => {
    const u = userEvent.setup();
    render(<Multi />);
    for (const id of ['a', 'b', 'c']) { await u.click(screen.getByTestId('ch')); await u.click(await screen.findByTestId(`ch-opt-${id}`)); }
    expect(screen.getByTestId('ch-more')).toHaveTextContent('+1');
    await u.click(screen.getByTestId('ch-more'));
    expect(screen.getAllByRole('button', { name: 'common.remove' })).toHaveLength(3);
  });
  it('does not pick a disabled option, remembers recents, offers create', async () => {
    const u = userEvent.setup();
    const create = vi.fn();
    render(<Multi onCreate={create} />);
    await u.click(screen.getByTestId('ch'));
    expect(screen.getByTestId('ch-opt-d')).toBeDisabled();
    await u.click(screen.getByTestId('ch-opt-b'));
    await u.click(screen.getByTestId('ch'));
    expect(screen.getByText('ui.recent')).toBeInTheDocument();
    await u.type(screen.getByTestId('ch'), 'Zeta');
    await u.click(screen.getByTestId('ch-create'));
    expect(create).toHaveBeenCalledWith('Zeta');
  });

  it('disabled blocks the input; invalid and inputId reach the input', async () => {
    const u = userEvent.setup();
    const pick = vi.fn();
    const { rerender } = render(<Chooser testid="ch" label="Pick" placeholder="Pick" emptyText="None" options={OPTS} selected={[]} onPick={pick} disabled invalid inputId="field-x" />);
    const input = screen.getByTestId('ch');
    expect(input).toBeDisabled();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('id', 'field-x');
    await u.click(input);
    expect(screen.queryByTestId('ch-opt-a')).toBeNull();
    rerender(<Chooser testid="ch" label="Pick" placeholder="Pick" emptyText="None" options={OPTS} selected={[]} onPick={pick} />);
    expect(screen.getByTestId('ch')).toBeEnabled();
    expect(screen.getByTestId('ch')).not.toHaveAttribute('aria-invalid');
  });
});
