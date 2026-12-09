import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { db } from '@/mocks/db';
import { StatusUpdates } from './StatusUpdates';

/**
 * Features review C5 (migration 9567): the optional leader questions of the weekly status update. The questions are the
 * StatusUpdateQuestion list (Settings > Registers > Lists, seeded: next priority, expected blockers, support needed); the
 * post/edit form answers any of them and the card shows the saved answers with the question label.
 */
describe('Leader questions on the weekly status update (C5)', () => {
  it('the card shows the saved answers under the summary, labelled by the question', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/status-updates" element={<StatusUpdates />} /></Routes>, { route: '/status-updates' });
    const block = await screen.findByTestId('status-answers-40000000-0000-4000-8000-000000000001');
    expect(within(block).getByTestId('status-answer-40000000-0000-4000-8000-000000000001-next_priority')).toHaveTextContent('Top priority next week');
    expect(within(block).getByTestId('status-answer-40000000-0000-4000-8000-000000000001-next_priority')).toHaveTextContent('CW PAC of the three Tripoli sites');
    expect(within(block).getByTestId('status-answer-40000000-0000-4000-8000-000000000001-blockers')).toHaveTextContent('None this week');
  });

  it('a lead answers the questions on the post form and the update saves them', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/status-updates" element={<StatusUpdates />} /></Routes>, { route: '/status-updates' });
    await screen.findByTestId('status-answers-40000000-0000-4000-8000-000000000001');
    await userEvent.click(screen.getByTestId('status-new'));
    expect(await screen.findByTestId('status-dialog')).toBeInTheDocument();
    await screen.findByTestId('status-answer-next_priority');
    await userEvent.selectOptions(screen.getByTestId('status-region'), '2');
    await userEvent.type(screen.getByTestId('status-summary'), 'Middle: three pours done.');
    await userEvent.type(screen.getByTestId('status-answer-support_needed'), 'Need a survey crew for WM.');
    await userEvent.click(screen.getByTestId('status-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('status-dialog')).toBeNull());
    const saved = db().x.statuses.find((u) => u.summary === 'Middle: three pours done.')!;
    expect(saved.answers).toEqual([{ code: 'support_needed', answer: 'Need a survey crew for WM.' }]);
    expect(await screen.findByTestId(`status-answer-${saved.id}-support_needed`)).toHaveTextContent('Need a survey crew for WM.');
  }, 30_000);

  it('the edit form loads the saved answers and replaces them; a question left empty drops out', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/status-updates" element={<StatusUpdates />} /></Routes>, { route: '/status-updates' });
    await screen.findByTestId('status-answers-40000000-0000-4000-8000-000000000001');
    // post an own update first (editable until the week ends)
    await userEvent.click(screen.getByTestId('status-new'));
    const dlg = await screen.findByTestId('status-dialog');
    await userEvent.selectOptions(within(dlg).getByTestId('status-region'), '2');
    await userEvent.type(within(dlg).getByTestId('status-summary'), 'Middle: on plan.');
    await userEvent.type(within(dlg).getByTestId('status-answer-next_priority'), 'Start the WM duct');
    await userEvent.type(within(dlg).getByTestId('status-answer-blockers'), 'Access permit late');
    await userEvent.click(within(dlg).getByTestId('status-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('status-dialog')).toBeNull());
    const mine = db().x.statuses.find((x) => x.summary === 'Middle: on plan.')!;
    await userEvent.click(await screen.findByTestId(`status-edit-${mine.id}`));
    const edit = await screen.findByTestId('status-dialog');
    const next = within(edit).getByTestId('status-answer-next_priority');
    expect(next).toHaveValue('Start the WM duct');
    await userEvent.clear(within(edit).getByTestId('status-answer-blockers'));
    await userEvent.type(within(edit).getByTestId('status-answer-support_needed'), 'Two inspectors on Friday');
    await userEvent.click(within(edit).getByTestId('status-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('status-dialog')).toBeNull());
    const after = db().x.statuses.find((x) => x.id === mine.id)!;
    expect(after.answers).toEqual([
      { code: 'next_priority', answer: 'Start the WM duct' },
      { code: 'support_needed', answer: 'Two inspectors on Friday' },
    ]);
  }, 30_000);
});
