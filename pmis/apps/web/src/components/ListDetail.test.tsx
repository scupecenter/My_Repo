import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { ListDetail } from './ListDetail';

const ITEMS = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }, { id: 'c', title: 'C' }];
function Host({ openFirst = false }: { openFirst?: boolean }) {
  const [sel, setSel] = useState('');
  return <ListDetail testid="ld" items={ITEMS} selected={sel} onSelect={setSel} openFirst={openFirst} detail={(id) => <p data-testid="d">{id}</p>} />;
}

describe('ListDetail', () => {
  it('J and K move, Escape closes', () => {
    render(<Host />);
    const list = screen.getByTestId('ld-list');
    expect(screen.queryByTestId('ld-pane')).toBeNull();
    fireEvent.keyDown(list, { key: 'j' });
    expect(screen.getByTestId('d').textContent).toBe('a');
    fireEvent.keyDown(list, { key: 'j' });
    fireEvent.keyDown(list, { key: 'j' });
    fireEvent.keyDown(list, { key: 'j' });
    expect(screen.getByTestId('d').textContent).toBe('c');
    fireEvent.keyDown(list, { key: 'k' });
    expect(screen.getByTestId('d').textContent).toBe('b');
    fireEvent.keyDown(list, { key: 'Escape' });
    expect(screen.queryByTestId('ld-pane')).toBeNull();
  });
  it('opens the first row when asked, and a click chooses a row', () => {
    render(<Host openFirst />);
    expect(screen.getByTestId('d').textContent).toBe('a');
    fireEvent.click(screen.getByTestId('ld-row-c'));
    expect(screen.getByTestId('d').textContent).toBe('c');
    expect(screen.getByTestId('ld-row-c').getAttribute('aria-selected')).toBe('true');
  });
});
