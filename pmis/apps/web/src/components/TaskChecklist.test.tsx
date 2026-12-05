import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { TaskChecklistPanel } from './TaskChecklist';

const TASK = '00000000-0000-4000-8000-0000000000b2';

/** N-067 part 2: the checklist of a task and a tick on each item. */
describe('TaskChecklistPanel', () => {
  it('adds an item, ticks it (who and when show), unticks it and removes it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<TaskChecklistPanel taskId={TASK} />, { locale: 'en' });
    expect(await screen.findByTestId('tchk-none')).toBeInTheDocument();
    await u.type(screen.getByTestId('tchk-label'), 'Check the earthing');
    await u.click(screen.getByTestId('tchk-add'));
    const row = await screen.findByText('Check the earthing');
    expect(screen.getByTestId('tchk-count')).toHaveTextContent('0 of 1 done');
    const box = row.closest('li')!.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await u.click(box);
    await waitFor(() => expect(screen.getByTestId('tchk-count')).toHaveTextContent('1 of 1 done'));
    expect(screen.getByText(/Ticked by/)).toBeInTheDocument();
    await u.click(box);
    await waitFor(() => expect(screen.getByTestId('tchk-count')).toHaveTextContent('0 of 1 done'));
    await u.click(screen.getByLabelText('Remove item'));
    // DAY1-13: the shared confirmation asks first; the row stays before OK
    expect(await screen.findByTestId('confirm')).toBeInTheDocument();
    expect(screen.getByText('Check the earthing')).toBeInTheDocument();
    await u.click(screen.getByTestId('confirm-ok'));
    await waitFor(() => expect(screen.getByTestId('tchk-none')).toBeInTheDocument());
  });

  it('a reader without the edit right sees the list but no add form and no remove button', async () => {
    await signIn('auditor');
    renderApp(<TaskChecklistPanel taskId={TASK} />, { locale: 'ar' });
    expect(await screen.findByTestId('task-checklist')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'قائمة التحقق' })).toBeInTheDocument();
    expect(screen.queryByTestId('tchk-label')).toBeNull();
    expect(screen.queryByLabelText('حذف البند')).toBeNull();
  });
});
