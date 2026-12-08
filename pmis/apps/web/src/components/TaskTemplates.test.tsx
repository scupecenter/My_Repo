import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { TaskChecklistPanel } from './TaskChecklist';

const TASK = '10000000-0000-4000-8000-000000000001'; // mock task 1, code D14
const CODE = 'D14';

/** FT-21: save a task as a reusable template and apply it back, with the import options picking what carries over. */
describe('TaskChecklistPanel templates (FT-21)', () => {
  it('saves the checklist as a template, removes the item, applies the template and the item comes back', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<TaskChecklistPanel taskId={TASK} taskCode={CODE} />, { locale: 'en' });
    expect(await screen.findByTestId('tchk-none')).toBeInTheDocument();
    expect(await screen.findByTestId('ttpl-none')).toBeInTheDocument();

    await u.type(screen.getByTestId('tchk-label'), 'Check the earthing');
    await u.click(screen.getByTestId('tchk-add'));
    expect(await screen.findByText('Check the earthing')).toBeInTheDocument();

    await u.type(screen.getByTestId('ttpl-name'), 'Commissioning');
    await u.click(screen.getByTestId('ttpl-save'));
    const item = await screen.findByTestId(/ttpl-item-/);
    expect(within(item).getByText('Commissioning')).toBeInTheDocument();
    expect(within(item).getByText('1 items')).toBeInTheDocument();

    // the same name twice is a duplicate
    await u.type(screen.getByTestId('ttpl-name'), 'Commissioning');
    await u.click(screen.getByTestId('ttpl-save'));
    expect(await screen.findByTestId('tchk-error-msg')).toBeInTheDocument();

    // take the item off, then apply the template: it comes back
    await u.click(screen.getByLabelText('Remove item'));
    await waitFor(() => expect(screen.getByTestId('tchk-none')).toBeInTheDocument());
    await u.click(within(item).getByTestId(/ttpl-apply-/));
    expect(await screen.findByText('Check the earthing')).toBeInTheDocument();
    expect(screen.getByTestId('ttpl-applied')).toHaveTextContent('1 checklist items added');

    // a replayed apply adds nothing twice
    await u.click(within(item).getByTestId(/ttpl-apply-/));
    await waitFor(() => expect(screen.getByTestId('ttpl-applied')).toHaveTextContent('0 checklist items added'));

    // hide the template: it leaves the list
    await u.click(within(item).getByTestId(/ttpl-hide-/));
    await waitFor(() => expect(screen.getByTestId('ttpl-none')).toBeInTheDocument());
  });

  it('the include options pick what carries over: checklist off applies nothing to the list', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<TaskChecklistPanel taskId={TASK} taskCode={CODE} />, { locale: 'en' });
    await u.type(await screen.findByTestId('tchk-label'), 'Check the earthing');
    await u.click(screen.getByTestId('tchk-add'));
    expect(await screen.findByText('Check the earthing')).toBeInTheDocument();
    await u.type(screen.getByTestId('ttpl-name'), 'Commissioning');
    await u.click(screen.getByTestId('ttpl-save'));
    const item = await screen.findByTestId(/ttpl-item-/);
    await u.click(screen.getByLabelText('Remove item'));
    await waitFor(() => expect(screen.getByTestId('tchk-none')).toBeInTheDocument());
    await u.click(screen.getByTestId('ttpl-include-checklist'));
    await u.click(within(item).getByTestId(/ttpl-apply-/));
    expect(await screen.findByTestId('ttpl-applied')).toHaveTextContent('0 checklist items added');
    expect(screen.queryByText('Check the earthing')).toBeNull();
  });
});
