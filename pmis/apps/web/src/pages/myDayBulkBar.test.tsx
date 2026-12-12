import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { MyDayBulkBar, type MyDayBulkBarBox, type MyDayBulkItem } from '@/components/MyDayBulkBar';

/** C5-14 (0.15.10561): bulk actions from inside the My Day page — the preview, mark as read, snooze, postpone. */
const items: MyDayBulkItem[] = [
  { id: '11111111-1111-4111-8111-111111111111', label: 'First' },
  { id: '22222222-2222-4222-8222-222222222222', label: 'Second' },
];
const bar = (box: MyDayBulkBarBox) =>
  renderApp(<Routes><Route path="/x" element={<MyDayBulkBar box={box} items={items} onDone={() => {}} />} /></Routes>, { route: '/x' });

describe('C5-14: the My Day bulk bar', () => {
  it('shows the preview and marks the selected mentions read', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    bar('mentions');
    expect(await screen.findByTestId('my-day-bulk-bar')).toBeInTheDocument();
    expect(screen.getByTestId('my-day-bulk-count').textContent).toMatch(/2/);
    await u.click(screen.getByTestId('my-day-bulk-apply'));
    expect(await screen.findByTestId('my-day-bulk-result')).toBeInTheDocument();
  });
  it('snoozes the selected followed changes until the chosen date', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    bar('followed');
    await screen.findByTestId('my-day-bulk-bar');
    await u.selectOptions(screen.getByTestId('my-day-bulk-op'), 'snooze');
    const until = screen.getByTestId('my-day-bulk-until');
    expect(until).toBeInTheDocument();
    await u.type(until, '2027-01-15');
    await u.click(screen.getByTestId('my-day-bulk-apply'));
    expect(await screen.findByTestId('my-day-bulk-result')).toBeInTheDocument();
  });
  it('offers postpone, never approve or start, on the task boxes', async () => {
    await signIn('pm');
    bar('late');
    await screen.findByTestId('my-day-bulk-bar');
    expect(screen.getByTestId('my-day-bulk-apply')).toHaveTextContent(/Postpone|تأجيل/);
    expect(screen.queryByTestId('my-day-bulk-op')).not.toBeInTheDocument();
  });
});
