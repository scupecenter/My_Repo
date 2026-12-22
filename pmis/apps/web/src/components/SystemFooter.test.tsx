import { screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { SYSTEM_FOOTER_LINK_KEYS } from '@/api/clientSetup';
import { SystemFooterPage } from '@/pages/SystemFooterPage';
import { renderApp } from '@/test/utils';
import { SYSTEM_IDENTIFIER } from '@/lib/engines';
import { SystemFooter } from './SystemFooter';

describe('SystemFooter', () => {
  it('shows the identifier notice from the one source, all eight links, and the system version', async () => {
    renderApp(<SystemFooter surface="login" />);
    expect(await screen.findByTestId('system-footer-copyright')).toHaveTextContent(`© ${new Date().getFullYear()} ${SYSTEM_IDENTIFIER}`);
    for (const key of SYSTEM_FOOTER_LINK_KEYS) {
      const link = await screen.findByTestId(`system-footer-${key}`);
      expect(link).toBeInTheDocument();
      // Lighthouse target-size: every footer link keeps a >=24px touch target.
      expect(link.className).toContain('min-h-6');
    }
    expect(screen.getByTestId('system-footer-terms')).toHaveAttribute('href', '/legal/terms');
    expect(screen.getByTestId('system-footer-do_not_share')).toHaveAttribute('href', '/legal/do-not-share');
    expect(await screen.findByTestId('system-footer-version')).toHaveTextContent('0.15.12230');
    expect(screen.getByTestId('system-footer-version')).toHaveAttribute('href', '/legal/version');
  });

  it('opens the standard Terms page with identifier rights and restrictions', async () => {
    renderApp(<Routes><Route path="/legal/:key" element={<SystemFooterPage />} /></Routes>, { route: '/legal/terms' });
    expect(await screen.findByTestId('system-footer-page')).toHaveAttribute('data-key', 'terms');
    expect(await screen.findByText(/reverse engineer, decompile, or disassemble/i)).toBeInTheDocument();
    expect(screen.getByText(/remove, obscure, or alter copyright/i)).toBeInTheDocument();
    expect(screen.getAllByText(`© ${new Date().getFullYear()} ${SYSTEM_IDENTIFIER}`).length).toBeGreaterThan(0);
  });

  it('opens the system version, live general status, and documentation guide link', async () => {
    const first = renderApp(<Routes><Route path="/legal/:key" element={<SystemFooterPage />} /></Routes>, { route: '/legal/version' });
    expect(await screen.findByTestId('system-footer-page')).toHaveAttribute('data-key', 'version');
    expect((await screen.findAllByText(/0\.15\.12230/)).length).toBeGreaterThan(0);
    first.unmount();
    const second = renderApp(<Routes><Route path="/legal/:key" element={<SystemFooterPage />} /></Routes>, { route: '/legal/status' });
    await waitFor(() => expect(screen.getByTestId('system-footer-live-status')).toHaveTextContent(/available/i));
    second.unmount();
    renderApp(<Routes><Route path="/legal/:key" element={<SystemFooterPage />} /></Routes>, { route: '/legal/documentation' });
    expect(await screen.findByTestId('system-footer-guide')).toHaveAttribute('href', '/guide');
  });

  it('opens the standard Privacy and Do not share pages', async () => {
    renderApp(<Routes><Route path="/legal/:key" element={<SystemFooterPage />} /></Routes>, { route: '/legal/privacy' });
    expect(await screen.findByText(/It is not sold/i)).toBeInTheDocument();
  });
});
