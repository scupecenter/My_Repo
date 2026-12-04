import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { recPinKey } from '@/lib/pinKeys';
import { resetRecordMemory } from '@/lib/recordMemory';
import { db, save } from '@/mocks/db';
import { siteIdOf, siteMeta } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { App } from '@/App';
import { Site } from '@/pages/Site';

/**
 * ENG pin item 2: a record pin lives in the profile pin list (key rec.site.<id>), so it follows the person to every device; the browser keeps only the
 * name, path and last-seen signature of what it has seen. The button on a record page writes the whole list back (version checked, cap 20).
 */
const SITE = siteIdOf(3);
const KEY = recPinKey(SITE);
const SiteAt = () => <Routes><Route path="/sites/:siteId" element={<Site />} /></Routes>;

const seedPins = (pins: string[]) => {
  db().profiles.pm = { ...(db().profiles.pm ?? { version: 1 }), ui_prefs: { sidebar: { pins } }, version: db().profiles.pm?.version ?? 1 };
  save();
};
const profilePins = () => ((db().profiles.pm?.ui_prefs?.sidebar as { pins?: string[] } | undefined)?.pins ?? []);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetRecordMemory();
  seedPins([]);
});

describe('Record pins in the profile (pin item 2)', () => {
  it('pins a site into the profile pin list and unpins it again', async () => {
    await signIn('pm');
    renderApp(<SiteAt />, { route: `/sites/${SITE}` });
    const btn = await screen.findByTestId('record-pin');
    await waitFor(() => expect(btn).not.toBeDisabled());
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    await userEvent.setup().click(btn);
    await waitFor(() => expect(profilePins()).toContain(KEY));
    await waitFor(() => expect(btn).toHaveAttribute('aria-pressed', 'true'));
    await userEvent.setup().click(btn);
    await waitFor(() => expect(profilePins()).not.toContain(KEY));
  });

  it('shows as pinned from the profile even on a browser that never pinned it', async () => {
    seedPins([KEY]);
    await signIn('pm');
    renderApp(<SiteAt />, { route: `/sites/${SITE}` });
    const btn = await screen.findByTestId('record-pin');
    await waitFor(() => expect(btn).toHaveAttribute('aria-pressed', 'true'));
  });

  it('is disabled with a reason while the record pins or the list are full', async () => {
    seedPins(Array.from({ length: 8 }, (_, i) => recPinKey(siteIdOf(10 + i))));
    await signIn('pm');
    renderApp(<SiteAt />, { route: `/sites/${SITE}` });
    const btn = await screen.findByTestId('record-pin');
    await waitFor(() => expect(btn).toBeDisabled());
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    expect(btn).toHaveAttribute('title');
  });

  it('never writes past the 20-pin server cap', async () => {
    seedPins(Array.from({ length: 20 }, (_, i) => `rec.site.${String(i).padStart(32, '0')}`));
    await signIn('pm');
    renderApp(<SiteAt />, { route: `/sites/${SITE}` });
    const btn = await screen.findByTestId('record-pin');
    await waitFor(() => expect(btn).toBeDisabled());
    expect(btn).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('Sidebar records from the profile (pin item 2)', () => {
  it('shows a pinned site this browser has not seen, filled in from the live read', async () => {
    seedPins([KEY]);
    await signIn('pm');
    renderApp(<App />, { route: '/my-work' });
    const link = await screen.findByTestId(`rec-pin-${siteMeta(3).code}`);
    expect(link).toHaveTextContent(siteMeta(3).name);
  });

  it('unpinning from the sidebar takes the key out of the profile', async () => {
    seedPins([KEY]);
    await signIn('pm');
    renderApp(<App />, { route: '/my-work' });
    const unpin = await screen.findByTestId(`rec-unpin-${siteMeta(3).code}`);
    await userEvent.setup().click(unpin);
    await waitFor(() => expect(profilePins()).not.toContain(KEY));
    await waitFor(() => expect(screen.queryByTestId(`rec-pin-${siteMeta(3).code}`)).toBeNull());
  });
});
