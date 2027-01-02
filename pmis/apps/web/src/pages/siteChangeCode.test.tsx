import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db, mockExtraGrants } from '@/mocks/db';
import { resetQcMocks, siteCodeChanges } from '@/mocks/handlers.qc';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { Site } from './Site';

/** Contract 0.15.1504 (migration 1591): a System Admin with the right sites.edit_site_code changes the Site ID (reason + step-up); without the right the form is not offered. */
const SITE = siteIdOf(2);
const GRANT = { module_key: 'sites.edit_site_code', action: 'administer' as const, region_ids: 'all' as const };
const SiteAt = () => <Routes><Route path="/sites/:siteId" element={<Site />} /></Routes>;

beforeEach(() => { resetQcMocks(); mockExtraGrants.length = 0; });
afterEach(() => cleanup());

describe('Change Site ID on the site page', () => {
  it('is not offered without the right, also not to a System Admin', async () => {
    await signIn('pm');
    renderApp(<SiteAt />, { route: `/sites/${SITE}` });
    await screen.findByTestId('site-identity');
    expect(screen.queryByTestId('site-change-code')).toBeNull();
  });

  it('is not offered to a non-admin who holds the right', async () => {
    mockExtraGrants.push(GRANT);
    await signIn('engineer');
    renderApp(<SiteAt />, { route: `/sites/${SITE}` });
    await screen.findByTestId('site-identity');
    expect(screen.queryByTestId('site-change-code')).toBeNull();
  });

  it('changes the Site ID with a reason and a step-up', async () => {
    mockExtraGrants.push(GRANT);
    await signIn('pm');
    db().session!.stepupAt = Date.now();
    const u = userEvent.setup();
    renderApp(<SiteAt />, { route: `/sites/${SITE}` });
    await u.click(await screen.findByTestId('site-change-code-open'));
    const form = await screen.findByTestId('site-change-code-form');
    expect(within(form).getByTestId('site-change-code-apply')).toBeDisabled();
    await u.type(within(form).getByTestId('site-change-code-new'), 'trp-207');
    expect(within(form).getByTestId('site-change-code-apply')).toBeDisabled();      // a reason is required
    await u.type(within(form).getByTestId('site-change-code-reason'), 'Client renumbered the site');
    await u.click(within(form).getByTestId('site-change-code-apply'));
    await waitFor(() => expect(siteCodeChanges).toHaveLength(1));
    expect(siteCodeChanges[0]).toMatchObject({ site_id: SITE, new_code: 'TRP-207', reason: 'Client renumbered the site' });
  });
});
