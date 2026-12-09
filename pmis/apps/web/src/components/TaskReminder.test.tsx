import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { TaskReminderPanel } from './TaskReminder';

const TASK = '00000000-0000-4000-8000-0000000000b2';

const futureLocal = (hours: number) => {
  const d = new Date(Date.now() + hours * 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Features review C7 (0.15.9581): the personal reminder on a task — the caller's alone, never approval-blocking. */
describe('TaskReminderPanel', () => {
  it('sets a reminder, shows it waiting, moves it and removes it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<TaskReminderPanel taskId={TASK} />, { locale: 'en' });
    expect(await screen.findByTestId('trem-none')).toBeInTheDocument();
    await u.type(screen.getByTestId('trem-input-at'), futureLocal(4));
    await u.type(screen.getByTestId('trem-input-note'), 'Ask the contractor about the duct');
    await u.click(screen.getByTestId('trem-save'));
    expect(await screen.findByTestId('trem-current')).toBeInTheDocument();
    expect(screen.getByTestId('trem-waiting')).toBeInTheDocument();
    expect(screen.getByTestId('trem-note')).toHaveTextContent('Ask the contractor about the duct');
    // moving the time keeps the note (the form is prefilled)
    await u.clear(screen.getByTestId('trem-input-at'));
    await u.type(screen.getByTestId('trem-input-at'), futureLocal(8));
    await u.click(screen.getByTestId('trem-save'));
    await waitFor(() => expect(screen.getByTestId('trem-note')).toHaveTextContent('Ask the contractor about the duct'));
    await u.click(screen.getByTestId('trem-clear'));
    expect(await screen.findByTestId('trem-none')).toBeInTheDocument();
  });

  it('rejects a time in the past with a validation error', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<TaskReminderPanel taskId={TASK} />, { locale: 'en' });
    await screen.findByTestId('trem-none');
    await u.type(screen.getByTestId('trem-input-at'), '2020-01-01T10:00');
    await u.click(screen.getByTestId('trem-save'));
    expect(await screen.findByTestId('trem-error-msg')).toBeInTheDocument();
    expect(screen.getByTestId('trem-none')).toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    await signIn('pm');
    renderApp(<TaskReminderPanel taskId={TASK} />, { locale: 'ar' });
    expect(await screen.findByRole('heading', { name: 'تذكيري' })).toBeInTheDocument();
  });
});
