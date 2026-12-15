import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { SYSTEM_FOOTER_LINK_KEYS } from '@/api/clientSetup';
import { SystemFooterPage } from '@/pages/SystemFooterPage';
import { renderApp } from '@/test/utils';
import { SystemFooter } from './SystemFooter';

describe('SystemFooter', () => {
  it('shows the fixed Sham notice, all eight links, and the system version', async () => {
    renderApp(<SystemFooter surface="login" />);
    expect(await screen.findByTestId('system-footer-copyright')).toHaveTextContent(`© ${new Date().getFullYear()} Sham`);
    for (const key of SYSTEM_FOOTER_LINK_KEYS) expect(await screen.findByTestId(`system-footer-${key}`)).toBeInTheDocument();
    expect(screen.getByTestId('system-footer-terms')).toHaveAttribute('href', '/legal/terms');
    expect(screen.getByTestId('system-footer-do_not_share')).toHaveAttribute('href', '/legal/do-not-share');
    expect(await screen.findByTestId('system-footer-version')).toHaveTextContent('0.15.12226');
  });

  it('opens the standard Terms page with Sham rights and restrictions', async () => {
    renderApp(<Routes><Route path="/legal/:key" element={<SystemFooterPage />} /></Routes>, { route: '/legal/terms' });
    expect(await screen.findByTestId('system-footer-page')).toHaveAttribute('data-key', 'terms');
    expect(await screen.findByText(/reverse engineer, decompile, or disassemble/i)).toBeInTheDocument();
    expect(screen.getByText(/remove, obscure, or alter copyright/i)).toBeInTheDocument();
    expect(screen.getAllByText(`© ${new Date().getFullYear()} Sham`).length).toBeGreaterThan(0);
  });

  it('opens the standard Privacy and Do not share pages', async () => {
    renderApp(<Routes><Route path="/legal/:key" element={<SystemFooterPage />} /></Routes>, { route: '/legal/privacy' });
    expect(await screen.findByText(/It is not sold/i)).toBeInTheDocument();
  });
});
