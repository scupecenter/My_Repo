import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Profiles } from './Profiles';

describe('N-049 preview before saving a profile used by assignments', () => {
  it('asks for a look at the change when assignments use the profile', async () => {
    await signIn('pm'); await api.post('/__mock/step-up');
    const u = userEvent.setup();
    const base = { name_en: 'Used', is_active: true, grants: [], field_rules: [], version: 1 };
    server.use(http.get(`${API_BASE}/permission-profiles`, () => HttpResponse.json({ items: [
      { ...base, id: 'b0000000-0000-4000-8000-000000000001', code: 'USED_ONE', assignment_count: 4 },
      { ...base, id: 'b0000000-0000-4000-8000-000000000002', code: 'FREE_ONE', name_en: 'Free', assignment_count: 0 },
    ] })));
    renderApp(<Profiles />);
    await screen.findByTestId('profile-row-USED_ONE');
    await u.click(screen.getByTestId('profile-edit-USED_ONE'));
    const dlg = await screen.findByTestId('profile-dialog');
    await within(dlg).findByTestId('grant-quality-view');
    expect(within(dlg).queryByTestId('profile-preview')).toBeNull();
    await u.click(within(dlg).getByTestId('grant-quality-view'));
    expect(within(dlg).getByTestId('profile-preview')).toHaveTextContent(/4/);
    await u.type(within(dlg).getByTestId('profile-dialog-reason'), 'Widen');
    expect(within(dlg).getByTestId('profile-dialog-submit')).toBeDisabled();
    await u.click(within(dlg).getByTestId('profile-preview-seen'));
    expect(within(dlg).getByTestId('profile-dialog-submit')).not.toBeDisabled();
  });

  it('does not ask when no assignment uses the profile', async () => {
    await signIn('pm'); await api.post('/__mock/step-up');
    const u = userEvent.setup();
    const base = { name_en: 'Used', is_active: true, grants: [], field_rules: [], version: 1 };
    server.use(http.get(`${API_BASE}/permission-profiles`, () => HttpResponse.json({ items: [
      { ...base, id: 'b0000000-0000-4000-8000-000000000001', code: 'USED_ONE', assignment_count: 4 },
      { ...base, id: 'b0000000-0000-4000-8000-000000000002', code: 'FREE_ONE', name_en: 'Free', assignment_count: 0 },
    ] })));
    renderApp(<Profiles />);
    await screen.findByTestId('profile-row-FREE_ONE');
    await u.click(await screen.findByTestId('profile-edit-FREE_ONE'));
    const dlg = await screen.findByTestId('profile-dialog');
    await within(dlg).findByTestId('grant-quality-view');
    await u.click(within(dlg).getByTestId('grant-quality-view'));
    expect(within(dlg).queryByTestId('profile-preview')).toBeNull();
  });
});
