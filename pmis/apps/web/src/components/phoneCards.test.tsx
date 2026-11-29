import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { CardModesEditor } from './CardModesEditor';
import { CardList, PhoneCard, useCardMode } from './PhoneCards';

let mm: typeof window.matchMedia | undefined;
afterEach(() => { if (mm) window.matchMedia = mm; mm = undefined; });
function narrow(on: boolean) {
  mm = window.matchMedia;
  window.matchMedia = ((q: string) => ({ matches: on, media: q, addEventListener: () => {}, removeEventListener: () => {}, onchange: null, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false })) as typeof window.matchMedia;
}
function Probe() {
  const cm = useCardMode('my-work', ['a', 'b']);
  return (
    <div>
      {cm.toggle}
      {cm.cards
        ? <CardList testid="cards"><PhoneCard testid="c1" title="Site 1" lines={cm.lines.map((id) => ({ id, label: id, node: id }))} /></CardList>
        : <table data-testid="full"><tbody><tr><td>x</td></tr></tbody></table>}
    </div>
  );
}

describe('DS-3 phone cards (0996)', () => {
  it('shows cards on a phone with the default lines, and the toggle opens the full table', async () => {
    await signIn('pm');
    narrow(true);
    const u = userEvent.setup();
    renderApp(<Probe />);
    expect(await screen.findByTestId('cards')).toBeInTheDocument();
    expect(screen.getByTestId('c1').querySelectorAll('[data-col]').length).toBe(2);
    await u.click(screen.getByTestId('my-work-view-toggle'));
    expect(screen.getByTestId('full')).toBeInTheDocument();
  });
  it('shows the table on a wide screen', async () => {
    await signIn('pm');
    narrow(false);
    renderApp(<Probe />);
    expect(await screen.findByTestId('full')).toBeInTheDocument();
    expect(screen.queryByTestId('cards')).toBeNull();
  });
  it('the settings editor turns a screen off and sets its lines', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const onChange = vi.fn();
    renderApp(<CardModesEditor value={{}} onChange={onChange} />);
    await u.click(screen.getByTestId('ui-cards-off-sites'));
    expect(onChange).toHaveBeenCalledWith({ off: ['sites'] });
    await u.type(screen.getByTestId('ui-cards-line-my-work-0'), 'site');
    await u.tab();
    expect(onChange).toHaveBeenLastCalledWith({ lines: { 'my-work': ['site'] } });
  });
});
