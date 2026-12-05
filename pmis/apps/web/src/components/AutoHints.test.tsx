import '@/i18n';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from 'i18next';
import { afterEach, describe, expect, it } from 'vitest';
import { AutoHints } from './AutoHints';
import { Tip } from './Tip';

describe('AutoHints', () => {
  afterEach(async () => { await i18n.changeLanguage('en'); });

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

  it('skips a title that only repeats the visible label, unless a state is added', async () => {
    render(<><AutoHints />
      <button data-testid="t">Save changes</button>
      <button aria-label="Save changes" data-testid="s">Save changes</button>
      <button disabled data-testid="d">Approve</button></>);
    await waitFor(() => expect(screen.getByTestId('d')).toHaveAttribute('title', 'Approve (not available now)'));
    expect(screen.getByTestId('t')).not.toHaveAttribute('title');
    expect(screen.getByTestId('s')).not.toHaveAttribute('title');
  });

  it('cuts a long name', async () => {
    render(<><AutoHints /><button aria-label={'x'.repeat(200)} data-testid="l">i</button></>);
    await waitFor(() => expect(screen.getByTestId('l')).toHaveAttribute('title'));
    expect(screen.getByTestId('l').getAttribute('title')!.length).toBe(120);
  });

  it('hints a control added after the first render', async () => {
    const { rerender } = render(<><AutoHints /></>);
    rerender(<><AutoHints /><button aria-label="Add row" data-testid="n">+</button></>);
    await waitFor(() => expect(screen.getByTestId('n')).toHaveAttribute('title', 'Add row'));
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

  it('refreshes its own hint when the state or the availability changes, and drops it when nothing is left to say', async () => {
    render(<><AutoHints />
      <button aria-pressed="false" data-testid="p">Pin menu</button>
      <button aria-label="Approve" disabled data-testid="d">i</button></>);
    await waitFor(() => expect(screen.getByTestId('p')).toHaveAttribute('title', 'Pin menu (off)'));
    await waitFor(() => expect(screen.getByTestId('d')).toHaveAttribute('title', 'Approve (not available now)'));
    screen.getByTestId('p').setAttribute('aria-pressed', 'true');
    await waitFor(() => expect(screen.getByTestId('p')).toHaveAttribute('title', 'Pin menu (on)'));
    screen.getByTestId('d').removeAttribute('disabled');
    await waitFor(() => expect(screen.getByTestId('d')).toHaveAttribute('title', 'Approve'));
    screen.getByTestId('p').removeAttribute('aria-pressed');
    await waitFor(() => expect(screen.getByTestId('p')).not.toHaveAttribute('title'));
  });

  it('refreshes the state words of its hints when the language changes, and never touches a written title', async () => {
    render(<><AutoHints />
      <button aria-pressed="true" data-testid="p">Pin menu</button>
      <button aria-pressed="true" title="Own words" data-testid="o">Keep</button></>);
    await waitFor(() => expect(screen.getByTestId('p')).toHaveAttribute('title', 'Pin menu (on)'));
    await i18n.changeLanguage('ar');
    await waitFor(() => expect(screen.getByTestId('p')).toHaveAttribute('title', 'Pin menu (مفعّل)'));
    expect(screen.getByTestId('o')).toHaveAttribute('title', 'Own words');
  });
});
