import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { orderCreatable } from '@/lib/quickCreate';
import { renderApp, signIn } from '@/test/utils';

describe('quick create lists the registers (shell 3)', () => {
  it('orders recents first, then the catalogue order, and keeps only the registers the person can open', () => {
    const defs = [{ register_key: 'a' }, { register_key: 'b' }, { register_key: 'c' }, { register_key: 'd' }];
    expect(orderCreatable(defs, new Set(['a', 'c', 'd']), ['d', 'b']).map((x) => x.register_key)).toEqual(['d', 'a', 'c']);
    expect(orderCreatable(defs, new Set(), ['d'])).toEqual([]);
  });
  it('the + and the palette offer a New form of a register that opens its page', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/my-work' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('topbar-quick-create'));
    const regs = await screen.findAllByTestId(/^qc-reg-/);
    expect(regs.length).toBeGreaterThan(0);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await u.click(screen.getByTestId('topbar-search'));
    expect(await screen.findByTestId('palette-section-create')).toBeInTheDocument();
    expect((await screen.findAllByTestId(/^palette-create-/)).length).toBeGreaterThan(0);
  });
});
