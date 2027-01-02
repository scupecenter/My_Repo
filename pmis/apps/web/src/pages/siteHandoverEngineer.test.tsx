import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetQcMocks } from '@/mocks/handlers.qc';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { Site } from './Site';

/** Contract 0.15.9613 (migration 9613, dismantle plan 2d): the site page carries the handover engineer; the TE lead delegates through the reason dialog. */
const SITE = siteIdOf(2);
const SiteAt = () => <Routes><Route path="/sites/:siteId" element={<Site />} /></Routes>;

beforeEach(() => resetQcMocks());
afterEach(() => cleanup());

describe('Handover engineer on the site page', () => {
  it('starts with the TE lead keeping HOTO, then delegates to a picked user', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<SiteAt />, { route: `/sites/${SITE}` });
    expect(await screen.findByTestId('hoto-eng-current')).toHaveTextContent('TE Team Lead keeps HOTO');
    await u.type(screen.getByTestId('hoto-eng-search'), 'Demo User 02');
    await u.click(await screen.findByTestId(/hoto-eng-pick-/));
    await u.type(await screen.findByTestId('hoto-eng-dialog-reason'), 'Field engineer takes HOTO');
    await u.click(screen.getByTestId('hoto-eng-dialog-submit'));
    expect(await screen.findByTestId('hoto-eng-current')).toHaveTextContent('Delegated to');
  });
});
