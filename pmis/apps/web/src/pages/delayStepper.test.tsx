import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { DelayPeriodsPanel } from '@/components/DelayPeriods';
import { renderApp, signIn } from '@/test/utils';

const TASK = '00000000-0000-4000-8000-0000000000b2';
const panel = () => renderApp(<DelayPeriodsPanel taskId={TASK} />, { locale: 'en' });

describe('UX-5 stepper on the delay-period proposal form', () => {
  beforeEach(() => localStorage.clear());
  it('off by default: the one-page form is unchanged', async () => {
    await signIn('engineer');
    panel();
    await screen.findByTestId('delayp-form');
    expect(screen.queryByTestId('delayp-stepper')).toBeNull();
    expect(screen.getByTestId('delayp-add')).toBeInTheDocument();
  });
  it('on: two steps, the add button is on the last one, and a draft can be resumed', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    await api.put<UiFeaturesSetting>('/settings/ui-features', { version: 0, body: { sections: { stepper: { enabled: true, save_draft: true } }, reason: 'Stepper' } });
    await signIn('engineer');
    const a = panel();
    await screen.findByTestId('delayp-stepper');
    expect(screen.queryByTestId('delayp-add')).toBeNull();
    await u.type(screen.getByTestId('delayp-from'), '2026-09-25');
    await waitFor(() => expect(localStorage.length).toBeGreaterThan(0));
    await u.click(screen.getByTestId('delayp-stepper-next'));
    expect(screen.getByTestId('delayp-add')).toBeInTheDocument();
    a.unmount();
    panel();
    await screen.findByTestId('delayp-draft');
    await u.click(screen.getByTestId('delayp-draft-resume'));
    expect(screen.getByTestId('delayp-from')).toHaveValue('2026-09-25');
  });
});
