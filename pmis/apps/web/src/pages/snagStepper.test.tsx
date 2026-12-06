import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { resetQcMocks } from '@/mocks/handlers.qc';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { Site } from './Site';

const SITE = siteIdOf(2);
const open = () => renderApp(<Routes><Route path="/sites/:siteId" element={<Site />} /></Routes>, { route: `/sites/${SITE}?tab=snags` });

describe('UX-5 stepper on the raise-a-snag form', () => {
  beforeEach(() => { localStorage.clear(); resetQcMocks(); });
  it('off by default: the one-page form is unchanged', async () => {
    await signIn('engineer');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('snag-raise'));
    await screen.findByTestId('snag-raise-form');
    expect(screen.queryByTestId('snag-raise-stepper')).toBeNull();
    expect(screen.getByTestId('snag-raise-send')).toBeVisible();
  });
  it('on: two steps, the submit is on the last one, and a draft can be resumed', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    await api.put<UiFeaturesSetting>('/settings/ui-features', { version: 0, body: { sections: { stepper: { enabled: true, save_draft: true } }, reason: 'Stepper' } });
    const a = open();
    await u.click(await screen.findByTestId('snag-raise'));
    await screen.findByTestId('snag-raise-stepper');
    expect(screen.queryByTestId('snag-raise-send')).toBeNull();
    await u.click(screen.getByTestId('snag-raise-stepper-next'));
    expect(screen.getByTestId('snag-raise-send')).toBeInTheDocument();
    await u.type(screen.getByTestId('snag-raise-title'), 'Crack at plinth');
    await waitFor(() => expect(localStorage.length).toBeGreaterThan(0));
    a.unmount();
    open();
    await u.click(await screen.findByTestId('snag-raise'));
    await screen.findByTestId('snag-raise-draft');
    await u.click(screen.getByTestId('snag-raise-draft-resume'));
    await u.click(screen.getByTestId('snag-raise-stepper-next'));
    expect((screen.getByTestId('snag-raise-title') as HTMLInputElement).value).toBe('Crack at plinth');
  });
});
