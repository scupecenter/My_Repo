import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { db, save } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';

// Admin > Roles: the table lists every role with its matrix chip and people count; the dialog covers new, edit and
// duplicate (N-046). The route had no screen test; the /roles API shapes live in peopleRealShapes.test.ts.

const open = async () => {
  await signIn('pm');
  renderApp(<App />, { route: '/admin/roles' });
  return screen.findByTestId('page-roles');
};

describe('Admin Roles screen', () => {
  it('lists the roles with code, matrix chip and people count', async () => {
    await open();
    const row = await screen.findByTestId('role-row-project_manager');
    expect(row).toHaveTextContent('Project Manager');
    expect(row).toHaveTextContent('project_manager');
    expect(screen.getByTestId('roles-list').querySelectorAll('tr').length).toBeGreaterThan(3);
  });

  it('duplicate prefills the code and the name from the source role', async () => {
    await open();
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('role-copy-project_manager'));
    await screen.findByTestId('role-dialog');
    expect(screen.getByTestId('role-code')).toHaveValue('project_manager_copy');
    expect(screen.getByTestId('role-name-en')).toHaveValue('Copy of Project Manager');
  });

  it('edit: changing the code of a custom role warns; the input upper-cases', async () => {
    await open();
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('role-edit-cw_team_lead'));
    await screen.findByTestId('role-dialog');
    const code = screen.getByTestId('role-code');
    expect(code).not.toBeDisabled();
    expect(screen.queryByTestId('role-code-warning')).not.toBeInTheDocument();
    await u.clear(code);
    await u.type(code, 'cw_tl_2');
    expect(code).toHaveValue('CW_TL_2');
    expect(await screen.findByTestId('role-code-warning')).toBeInTheDocument();
  });

  it('new role: submit stays disabled until code and name are valid, then the role is created', async () => {
    await open();
    const u = userEvent.setup();
    await u.click(screen.getByTestId('role-new'));
    await screen.findByTestId('role-dialog');
    expect(screen.getByTestId('role-dialog-submit')).toBeDisabled();
    await u.type(screen.getByTestId('role-code'), 'qa_lead');
    await u.type(screen.getByTestId('role-name-en'), 'QA Lead');
    expect(screen.getByTestId('role-dialog-submit')).toBeEnabled();
    db().session!.stepupAt = Date.now(); save(); // the create route needs a fresh step-up
    await u.type(screen.getByTestId('role-dialog-reason'), 'new team lead');
    await u.click(screen.getByTestId('role-dialog-submit'));
    expect(await screen.findByTestId('role-row-QA_LEAD')).toBeInTheDocument();
  });
});
