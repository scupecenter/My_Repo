import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Shell } from './Shell';

const Routed = () => <Routes><Route element={<Shell />}><Route path="/some-list" element={<h1>Some list</h1>} /><Route path="/no-title" element={<p>x</p>} /></Route></Routes>;

/** E15 rollout: every screen of the shell prints or saves as PDF from the top bar, with the page title in the print head. */
describe('Print / Save as PDF from the top bar', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it('prints the screen being shown with its title', async () => {
    await signIn('pm');
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderApp(<Routed />, { route: '/some-list', locale: 'en' });
    await userEvent.setup().click(await screen.findByTestId('topbar-print'));
    expect(print).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-print-title]')?.textContent).toBe('Some list');
  });
  it('a screen with no title still prints, under the product name', async () => {
    await signIn('pm');
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderApp(<Routed />, { route: '/no-title', locale: 'en' });
    await userEvent.setup().click(await screen.findByTestId('topbar-print'));
    expect(print).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-print-title]')?.textContent?.length).toBeGreaterThan(0);
  });
});
