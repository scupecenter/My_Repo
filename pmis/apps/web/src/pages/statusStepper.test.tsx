import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { renderApp, signIn } from '@/test/utils';
import { StatusUpdates } from './StatusUpdates';

const page = () => renderApp(<Routes><Route path="/status" element={<StatusUpdates />} /></Routes>, { route: '/status', locale: 'en' });

describe('UX-5 stepper on the weekly status update form', () => {
  beforeEach(() => localStorage.clear());
  it('off by default: the one-page form is unchanged', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    await u.click(await screen.findByTestId('status-new'));
    await screen.findByTestId('status-summary');
    expect(screen.queryByTestId('status-stepper')).toBeNull();
  });
  it('on: two steps for a new update, and a draft can be resumed', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    await api.put<UiFeaturesSetting>('/settings/ui-features', { version: 0, body: { sections: { stepper: { enabled: true, save_draft: true } }, reason: 'Stepper' } });
    const a = page();
    await u.click(await screen.findByTestId('status-new'));
    await screen.findByTestId('status-stepper');
    await u.click(screen.getByTestId('status-stepper-next'));
    await u.type(screen.getByTestId('status-summary'), 'Slab poured');
    await waitFor(() => expect(localStorage.length).toBeGreaterThan(0));
    a.unmount();
    page();
    await u.click(await screen.findByTestId('status-new'));
    await screen.findByTestId('status-draft');
    await u.click(screen.getByTestId('status-draft-resume'));
    await u.click(screen.getByTestId('status-stepper-next'));
    expect((screen.getByTestId('status-summary') as HTMLTextAreaElement).value).toBe('Slab poured');
  });
});
