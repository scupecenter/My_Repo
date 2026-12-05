import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { renderApp, signIn } from '@/test/utils';
import { Absence } from './Absence';

const page = () => renderApp(<Routes><Route path="/absence" element={<Absence />} /></Routes>, { route: '/absence', locale: 'en' });

describe('UX-5 stepper on the absence form', () => {
  beforeEach(() => localStorage.clear());
  it('off by default: the one-page form is unchanged', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('absence-form');
    expect(screen.getByTestId('absence-submit')).toBeInTheDocument();
    expect(screen.queryByTestId('absence-stepper')).toBeNull();
  });
  it('on: three steps, Next needs the dates, and a draft can be resumed', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    await api.put<UiFeaturesSetting>('/settings/ui-features', { version: 0, body: { sections: { stepper: { enabled: true, save_draft: true } }, reason: 'Stepper' } });
    const a = page();
    await screen.findByTestId('absence-stepper');
    await u.click(screen.getByTestId('absence-stepper-next'));
    expect(screen.getByTestId('absence-stepper-next')).toBeDisabled();
    await u.type(screen.getByTestId('absence-from'), '2026-12-01');
    await u.type(screen.getByTestId('absence-to'), '2026-12-03');
    await waitFor(() => expect(screen.getByTestId('absence-stepper-next')).toBeEnabled());
    a.unmount();
    page();
    await screen.findByTestId('absence-draft');
    await u.click(screen.getByTestId('absence-draft-resume'));
    await u.click(screen.getByTestId('absence-stepper-next'));
    expect((screen.getByTestId('absence-from') as HTMLInputElement).value).toBe('2026-12-01');
  });
});
