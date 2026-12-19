import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetQcMocks } from '@/mocks/handlers.qc';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import i18n from '@/i18n';
import { Site } from './Site';

/**
 * Data-entry item 13 (0.15.733): the one-page printable site sheet EN/AR — spec pmis/docs/plans/2026-11-28-site-sheet.md.
 * The mock site 2 is WM103 in WM (region 3), the same fixture as the site-identity tests.
 */
const SITE = siteIdOf(2);
const SiteAt = () => <Routes><Route path="/sites/:siteId" element={<Site />} /></Routes>;

afterEach(async () => { cleanup(); await i18n.changeLanguage('en'); resetQcMocks(); });

describe('item 13: one-page printable site sheet', () => {
  it('stays hidden on screen and prints the site identity, status and open work', async () => {
    await signIn('engineer');
    const spy = vi.spyOn(window, 'print').mockImplementation(() => {});
    renderApp(<SiteAt />, { route: `/sites/${SITE}` });
    const btn = await screen.findByTestId('site-print-sheet');
    const sheet = await screen.findByTestId('site-sheet');
    // the sheet never shows on screen; the print stylesheet (styles/index.css) hides the rest of the page
    expect(sheet.className).toContain('hidden');
    expect(within(sheet).getByTestId('site-sheet-code')).toHaveTextContent('WM103');
    expect(within(sheet).getByTestId('site-sheet-identity')).toBeInTheDocument();
    expect(within(sheet).getByTestId('site-sheet-status')).toBeInTheDocument();
    expect(within(sheet).getByTestId('site-sheet-dates')).toBeInTheDocument();
    expect(within(sheet).getByTestId('site-sheet-open')).toBeInTheDocument();
    expect(within(sheet).getByTestId('site-sheet-footer')).toHaveTextContent('Telecom Site Delivery Workspace');
    expect(within(sheet).getByTestId('site-sheet-footer')).toHaveTextContent('WM103');
    await userEvent.setup().click(btn);
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it('renders every label in Arabic', async () => {
    await signIn('engineer');
    renderApp(<SiteAt />, { route: `/sites/${SITE}` });
    await screen.findByTestId('site-sheet');
    // renderApp applies the stored locale on mount; switch after it, the page re-renders on the language change
    await i18n.changeLanguage('ar');
    const sheet = screen.getByTestId('site-sheet');
    await waitFor(() => expect(within(sheet).getByTestId('site-sheet-title')).toHaveTextContent('ورقة الموقع'));
    expect(within(sheet).getByTestId('site-sheet-code')).toHaveTextContent('WM103');
    expect(screen.getByTestId('site-print-sheet')).toHaveTextContent('طباعة الورقة');
  });
});
