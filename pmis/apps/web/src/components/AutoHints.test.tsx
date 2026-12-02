import '@/i18n';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AutoHints } from './AutoHints';
import { Tip } from './Tip';

describe('AutoHints', () => {
  it('gives an icon-only control its name as a hover hint, and leaves written titles and Tip controls alone', () => {
    render(<><AutoHints />
      <button aria-label="History" data-testid="a">i</button>
      <button aria-label="Named" title="Own words" data-testid="b">i</button>
      <Tip text="Explains"><button aria-label="Tipped" data-testid="c">i</button></Tip></>);
    fireEvent.pointerOver(screen.getByTestId('a'));
    fireEvent.pointerOver(screen.getByTestId('b'));
    fireEvent.pointerOver(screen.getByTestId('c'));
    expect(screen.getByTestId('a')).toHaveAttribute('title', 'History');
    expect(screen.getByTestId('b')).toHaveAttribute('title', 'Own words');
    expect(screen.getByTestId('c')).not.toHaveAttribute('title');
  });

  it('gives a text button and a disabled button their text as a hint, and a long label is cut', async () => {
    render(<><AutoHints />
      <button data-testid="t">Save changes</button>
      <button disabled data-testid="d">Approve</button>
      <button data-testid="l">{'x'.repeat(200)}</button></>);
    await waitFor(() => expect(screen.getByTestId('d')).toHaveAttribute('title', 'Approve (not available now)'));
    expect(screen.getByTestId('t')).toHaveAttribute('title', 'Save changes');
    expect(screen.getByTestId('l').getAttribute('title')!.length).toBe(120);
  });

  it('hints a button added after the first render', async () => {
    const { rerender } = render(<><AutoHints /></>);
    rerender(<><AutoHints /><button data-testid="n">Later</button></>);
    await waitFor(() => expect(screen.getByTestId('n')).toHaveAttribute('title', 'Later'));
  });

  it('adds the state of a switch or a disclosure button to its hint', async () => {
    render(<><AutoHints />
      <button aria-pressed="true" data-testid="p">Pin menu</button>
      <button aria-pressed="false" data-testid="q">Hide menu</button>
      <button aria-expanded="false" data-testid="e">Filters</button></>);
    await waitFor(() => expect(screen.getByTestId('p')).toHaveAttribute('title', 'Pin menu (on)'));
    expect(screen.getByTestId('q')).toHaveAttribute('title', 'Hide menu (off)');
    expect(screen.getByTestId('e')).toHaveAttribute('title', 'Filters (closed)');
  });
});
