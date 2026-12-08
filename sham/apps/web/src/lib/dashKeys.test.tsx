import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { dashCards, nextCard, useDashCardKeys, useDashStill } from './dashKeys';
import { motionReduced } from './motion';

function Page({ keys, still }: { keys: boolean; still: boolean }) {
  useDashCardKeys(keys);
  useDashStill(still);
  return (
    <div data-testid="page-dashboard">
      <section className="card" aria-label="A" data-testid="a">a</section>
      <input data-testid="in" />
      <section className="card" aria-label="B" data-testid="b">b</section>
    </div>
  );
}
Element.prototype.scrollIntoView = () => undefined;
describe('dashboard keyboard and still page (DB-P14)', () => {
  afterEach(() => document.documentElement.removeAttribute('data-motion'));
  it('steps from card to card and stops at the ends', () => {
    expect(nextCard(-1, 3, 1)).toBe(0);
    expect(nextCard(-1, 3, -1)).toBe(2);
    expect(nextCard(2, 3, 1)).toBe(2);
    expect(nextCard(0, 3, -1)).toBe(0);
    expect(nextCard(0, 0, 1)).toBe(-1);
  });
  it('does nothing while the option is off', () => {
    render(<Page keys={false} still={false} />);
    fireEvent.keyDown(document.body, { key: 'j' });
    expect(document.activeElement).toBe(document.body);
  });
  it('J and K move the focus between the cards, but not while typing', () => {
    render(<Page keys still={false} />);
    expect(dashCards().length).toBe(2);
    fireEvent.keyDown(document.body, { key: 'j' });
    expect(document.activeElement).toBe(screen.getByTestId('a'));
    fireEvent.keyDown(document.activeElement as Element, { key: 'j' });
    expect(document.activeElement).toBe(screen.getByTestId('b'));
    fireEvent.keyDown(document.activeElement as Element, { key: 'k' });
    expect(document.activeElement).toBe(screen.getByTestId('a'));
    screen.getByTestId('in').focus();
    fireEvent.keyDown(screen.getByTestId('in'), { key: 'j' });
    expect(document.activeElement).toBe(screen.getByTestId('in'));
  });
  it('a still page turns the reduced-motion rule on while it is open and off after', () => {
    const { unmount } = render(<Page keys={false} still />);
    expect(document.documentElement.getAttribute('data-motion')).toBe('reduced');
    expect(motionReduced()).toBe(true);
    unmount();
    expect(document.documentElement.getAttribute('data-motion')).toBeNull();
  });
  it('leaves the person\'s own reduced-motion choice in place', () => {
    document.documentElement.setAttribute('data-motion', 'reduced');
    const { unmount } = render(<Page keys={false} still />);
    unmount();
    expect(document.documentElement.getAttribute('data-motion')).toBe('reduced');
  });
});
