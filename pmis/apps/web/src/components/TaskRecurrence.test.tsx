import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { TaskRecurrencePanel } from './TaskRecurrence';

const TASK = '00000000-0000-4000-8000-0000000000c3';
const plus = (n: number): string => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** FT-04 (0.15.4265): "Repeat this task" in the task drawer: make it repeat, reset now, change, stop. */
describe('TaskRecurrencePanel', () => {
  it('makes a task repeat weekly, resets it now once, refuses a second reset, and stops repeating', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<TaskRecurrencePanel taskId={TASK} canEdit />, { locale: 'en' });
    expect(await screen.findByTestId('recur-none')).toBeInTheDocument();
    await u.click(screen.getByTestId('recur-edit'));
    expect(await screen.findByTestId('recur-dow-1')).toBeChecked();
    await u.click(screen.getByTestId('recur-dow-3'));
    await u.type(screen.getByTestId('recur-next-run'), plus(2));
    await u.type(await screen.findByTestId('recur-dialog-reason'), 'Weekly meter check');
    await u.click(screen.getByTestId('recur-dialog-submit'));
    expect(await screen.findByTestId('recur-summary')).toHaveTextContent('Repeats every 1 week(s) on Mon, Wed.');
    expect(screen.getByTestId('recur-next')).toHaveTextContent(`Next reset: ${plus(2)}`);

    await u.click(screen.getByTestId('recur-run'));
    await waitFor(() => expect(screen.getByTestId('recur-next')).toHaveTextContent(`Next reset: ${plus(9)}`));
    await u.click(screen.getByTestId('recur-run'));
    expect(await screen.findByTestId('recur-error')).toBeInTheDocument();

    await u.click(screen.getByTestId('recur-remove'));
    await u.type(await screen.findByTestId('recur-remove-dialog-reason'), 'No longer needed');
    await u.click(screen.getByTestId('recur-remove-dialog-submit'));
    expect(await screen.findByTestId('recur-none')).toBeInTheDocument();
  }, 30_000);

  it('a reader without the edit right sees the rule but no buttons', async () => {
    await signIn('pm');
    renderApp(<TaskRecurrencePanel taskId={TASK} canEdit={false} />, { locale: 'en' });
    expect(await screen.findByTestId('task-recurrence')).toBeInTheDocument();
    expect(screen.queryByTestId('recur-edit')).toBeNull();
  });
});
