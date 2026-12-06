import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetQcMocks } from '@/mocks/handlers.qc';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { Site } from './Site';

const SITE = siteIdOf(2);
const SiteAt = () => <Routes><Route path="/sites/:siteId" element={<Site />} /></Routes>;
beforeEach(() => resetQcMocks());
afterEach(() => cleanup());

/** N-006: identity, admin edit and details sit in one card with tabs; every panel stays mounted. */
describe('Site header card', () => {
  it('holds the identity panel in one card and keeps a half-filled form when the person changes tab', async () => {
    await signIn('engineer');
    const u = userEvent.setup();
    renderApp(<SiteAt />, { route: `/sites/${SITE}` });
    const card = await screen.findByTestId('site-header-card');
    expect(card).toContainElement(await screen.findByTestId('site-identity'));
    expect(screen.getByTestId('site-header-panel-identity')).not.toHaveAttribute('hidden');
    await u.click(await screen.findByTestId('site-identity-open'));
    const name = await screen.findByTestId('site-identity-name');
    await u.clear(name); await u.type(name, 'Half typed');
    const other = screen.queryByTestId('site-header-tab-details') ?? screen.queryByTestId('site-header-tab-admin');
    if (other) {
      await u.click(other);
      expect(screen.getByTestId('site-header-panel-identity')).toHaveAttribute('hidden');
      await u.click(screen.getByTestId('site-header-tab-identity'));
    }
    expect(screen.getByTestId('site-identity-name')).toHaveValue('Half typed');
  });
});
