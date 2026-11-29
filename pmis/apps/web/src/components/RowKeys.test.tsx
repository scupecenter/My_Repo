import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { RowActions } from './RowActions';
import { setExtra } from '@/lib/uiExtras';

function Grid({ onOpen, onEdit, onNew }: { onOpen: (n: string) => void; onEdit: () => void; onNew: () => void }) {
  return (
    <div>
      <RowActions />
      <button type="button" data-testid="item-new" onClick={onNew}>new</button>
      <div role="list">
        {['a', 'b'].map((n) => (
          <div key={n} role="listitem" tabIndex={0} className="gx-row" data-testid={`r-${n}`} onClick={() => onOpen(n)}>
            <input type="checkbox" aria-label={`sel-${n}`} onClick={(e) => e.stopPropagation()} />
            <div data-col="code">code {n}</div>
            {n === 'a' && <button type="button" data-testid="item-edit" onClick={(e) => { e.stopPropagation(); onEdit(); }}>edit</button>}
          </div>
        ))}
      </div>
    </div>
  );
}

describe('N-071 row key set', () => {
  it('Enter opens, x selects, e edits (only when the row has it), n adds, Space peeks', async () => {
    const u = userEvent.setup();
    const open = vi.fn(), edit = vi.fn(), add = vi.fn();
    render(<Grid onOpen={open} onEdit={edit} onNew={add} />);
    await u.keyboard('j');
    await u.keyboard('x');
    expect(screen.getByLabelText('sel-a')).toBeChecked();
    await u.keyboard('e');
    expect(edit).toHaveBeenCalledTimes(1);
    await u.keyboard('{Enter}');
    expect(open).toHaveBeenCalledWith('a');
    await u.keyboard(' ');
    expect(screen.getByTestId('row-peek')).toHaveTextContent('code a');
    await u.keyboard('{Escape}');
    expect(screen.queryByTestId('row-peek')).toBeNull();
    await u.keyboard('n');
    expect(add).toHaveBeenCalledTimes(1);
    await u.keyboard('j');
    await u.keyboard('e');
    expect(edit).toHaveBeenCalledTimes(1);
  });

  it('with the switch "peek_keys" off the extra keys and the peek do nothing, J and K still move', async () => {
    const u = userEvent.setup();
    const open = vi.fn(), edit = vi.fn(), add = vi.fn();
    setExtra('peek_keys', false);
    try {
      render(<Grid onOpen={open} onEdit={edit} onNew={add} />);
      await u.keyboard('j');
      expect(screen.getByTestId('r-a')).toHaveFocus();
      await u.keyboard('x');
      expect(screen.getByLabelText('sel-a')).not.toBeChecked();
      await u.keyboard('e');
      await u.keyboard(' ');
      await u.keyboard('n');
      expect(edit).not.toHaveBeenCalled();
      expect(add).not.toHaveBeenCalled();
      expect(screen.queryByTestId('row-peek')).toBeNull();
    } finally { setExtra('peek_keys', true); }
  });
});

