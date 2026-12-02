import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

const PERSON = '00000000-0000-4000-8000-0000000000c1';

describe('M8 Attendance shifts and holidays', () => {
  it('names a shift in EN and AR, assigns a person, and saves with a reason', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    const u = userEvent.setup();
    fireEvent.change(await screen.findByTestId('atts-shift-en-0'), { target: { value: 'Morning' } });
    fireEvent.change(screen.getByTestId('atts-shift-ar-0'), { target: { value: 'صباحي' } });
    fireEvent.change(screen.getByTestId('atts-assign'), { target: { value: `${PERSON}=day` } });
    fireEvent.change(screen.getByTestId('atts-holiday-mode'), { target: { value: 'flag' } });
    await u.click(screen.getByTestId('atts-shifts-save'));
    await u.type(await screen.findByTestId('atts-shifts-dialog-reason'), 'rota');
    await u.click(screen.getByTestId('atts-shifts-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('atts-shifts-dialog')).toBeNull());
    await waitFor(() => expect((screen.getByTestId('atts-shift-en-0') as HTMLInputElement).value).toBe('Morning'));
    expect((screen.getByTestId('atts-assign') as HTMLTextAreaElement).value).toBe(`${PERSON}=day`);
    expect((screen.getByTestId('atts-holiday-mode') as HTMLSelectElement).value).toBe('flag');
  });

  it('will not save an assignment to a shift that does not exist, or two shifts with one code', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    const u = userEvent.setup();
    fireEvent.change(await screen.findByTestId('atts-assign'), { target: { value: `${PERSON}=night` } });
    expect((screen.getByTestId('atts-shifts-save') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId('atts-assign'), { target: { value: '' } });
    expect((screen.getByTestId('atts-shifts-save') as HTMLButtonElement).disabled).toBe(false);
    await u.click(screen.getByTestId('atts-shift-add'));
    fireEvent.change(screen.getByTestId('atts-shift-code-1'), { target: { value: 'day' } });
    expect((screen.getByTestId('atts-shifts-save') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId('atts-shift-code-1'), { target: { value: 'night' } });
    fireEvent.change(screen.getByTestId('atts-shift-start-1'), { target: { value: '22:00' } });
    fireEvent.change(screen.getByTestId('atts-shift-end-1'), { target: { value: '06:00' } });
    expect(screen.getByTestId('atts-shift-1').textContent).toMatch(/Overnight/);
    expect((screen.getByTestId('atts-shifts-save') as HTMLButtonElement).disabled).toBe(false);
  });

  it('lists the holidays of the calendar for a year and the daily report names a holiday', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    const rows = await screen.findAllByTestId('atts-holiday-row');
    expect(rows[0]!.textContent).toMatch(/Independence Day/);
    fireEvent.change(screen.getByTestId('atts-date'), { target: { value: '2026-12-24' } });
    await waitFor(() => expect(screen.getByTestId('atts-day-kind').textContent).toMatch(/Holiday: Independence Day \(national\)/));
  });
});
