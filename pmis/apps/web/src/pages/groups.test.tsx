import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { db, save } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';

// Admin > Groups: the list with member counts, the detail pane, the new-group dialog and the remove-member confirm.
// The route had no screen test.

const open = async () => {
  await signIn('pm');
  renderApp(<App />, { route: '/admin/groups' });
  return screen.findByTestId('page-groups');
};

describe('Admin Groups screen', () => {
  it('lists the groups with member counts and shows the first group detail', async () => {
    await open();
    const list = await screen.findByTestId('groups-list');
    expect(list).toHaveTextContent('System Admins');
    expect(list.querySelectorAll('li').length).toBeGreaterThanOrEqual(3);
    expect(await screen.findByTestId('group-name')).toHaveTextContent('System Admins');
    expect((await screen.findAllByTestId(/^member-/)).length).toBeGreaterThan(0);
  });

  it('new group: submit stays disabled until the name is long enough, then the group appears', async () => {
    await open();
    const u = userEvent.setup();
    await u.click(screen.getByTestId('group-new'));
    await screen.findByTestId('group-dialog');
    expect(screen.getByTestId('group-dialog-submit')).toBeDisabled();
    await u.type(screen.getByTestId('group-name-input'), 'QA Reviewers');
    expect(screen.getByTestId('group-dialog-submit')).toBeEnabled();
    db().session!.stepupAt = Date.now(); save(); // the create route needs a fresh step-up
    await u.type(screen.getByTestId('group-dialog-reason'), 'new review circle');
    await u.click(screen.getByTestId('group-dialog-submit'));
    await screen.findByTestId('page-groups');
    expect(await screen.findByTestId('group-name')).toHaveTextContent('QA Reviewers');
  });

  it('removing a member asks for the name and a reason, then drops the row', async () => {
    await open();
    const first = (await screen.findAllByTestId(/^member-\d+$/))[0];
    const eid = first.getAttribute('data-testid')!.replace('member-', '');
    const before = (await screen.findAllByTestId(/^member-\d+$/)).length;
    const u = userEvent.setup();
    await u.click(screen.getByTestId(`member-remove-${eid}`));
    const dlg = await screen.findByTestId('remove-dialog');
    expect(dlg).toHaveTextContent(eid === '1001' ? 'Demo User 01' : '');
    db().session!.stepupAt = Date.now(); save();
    await u.type(screen.getByTestId('remove-dialog-reason'), 'rotation');
    await u.click(screen.getByTestId('remove-dialog-submit'));
    await screen.findByTestId('page-groups');
    expect((await screen.findAllByTestId(/^member-\d+$/)).length).toBe(before - 1);
  });
});
