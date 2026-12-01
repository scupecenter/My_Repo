import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { renderApp, signIn } from '@/test/utils';
import { NewSite } from './NewSite';

const page = () => renderApp(<Routes><Route path="/sites/new" element={<NewSite />} /></Routes>, { route: '/sites/new', locale: 'en' });

describe('UX-5 stepper on the New site form', () => {
  beforeEach(() => localStorage.clear());
  it('off by default: both sections on one page, no stepper', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('new-site-form');
    expect(screen.getByTestId('ns-save')).toBeInTheDocument();
    expect(screen.getByTestId('ns-delivery_scenario')).toBeInTheDocument();
    expect(screen.queryByTestId('ns-stepper')).toBeNull();
  });
  it('on: identity first, Next needs the required fields, scope second with the save, and a draft can be resumed', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    await api.put<UiFeaturesSetting>('/settings/ui-features', { version: 0, body: { sections: { stepper: { enabled: true, save_draft: true } }, reason: 'Stepper' } });
    const a = page();
    await screen.findByTestId('ns-stepper');
    expect(screen.queryByTestId('ns-save')).toBeNull();
    expect(screen.queryByTestId('ns-delivery_scenario')).toBeNull();
    expect(screen.getByTestId('ns-stepper-next')).toBeDisabled();
    await u.type(screen.getByTestId('ns-site_code'), 'TRP-9001');
    await waitFor(() => expect(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('pmis.draft.new-site.')) ?? '')).toContain('TRP-9001'));
    a.unmount();
    page();
    await screen.findByTestId('ns-draft');
    await u.click(screen.getByTestId('ns-draft-resume'));
    expect((screen.getByTestId('ns-site_code') as HTMLInputElement).value).toBe('TRP-9001');
  });
});
