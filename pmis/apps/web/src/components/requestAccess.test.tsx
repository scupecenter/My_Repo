import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { NoPermission } from '@/components/States';
import { AccessRequestsPanel } from '@/components/AccessRequestsPanel';
import { UnopenableModulesNote } from '@/components/UnopenableModulesNote';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';

/** N-045 option B: the locked-area state writes a request; the admin panel lists it and opens the decision dialog. Nothing is granted by the request. */
describe('Access requests', () => {
  it('NoPermission sends the request once and confirms it', async () => {
    const u = userEvent.setup();
    renderApp(<NoPermission />);
    await u.click(screen.getByTestId('state-no-permission-request'));
    expect(await screen.findByTestId('state-no-permission-sent')).toBeInTheDocument();
    expect(screen.queryByTestId('state-no-permission-request')).toBeNull();
  });
  it('the admin panel lists the open request and opens the approve dialog with profile and module', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<AccessRequestsPanel />);
    const panel = await screen.findByTestId('access-requests');
    expect(panel).toHaveTextContent('/reports/finance');
    await u.click(await screen.findByTestId(/^access-approve-/));
    expect(await screen.findByTestId('access-profile')).toBeInTheDocument();
    expect(screen.getByTestId('access-module')).toHaveValue('reports');
  });
});

const PROFILE = '93000000-0000-4000-8000-000000000001';
const captured = () => {
  const seen = { put: null as null | { url: string; body: { grants: { module_key: string; action: string }[]; reason: string } }, decision: null as null | Record<string, unknown> };
  server.use(
    http.put(`${API_BASE}/permission-profiles/:id`, async ({ request }) => {
      seen.put = { url: request.url, body: (await request.json()) as never };
      return HttpResponse.json({ id: PROFILE, code: 'ENTRY_STD', name_en: 'Data entry standard', name_ar: '', description: null, is_active: true, grants: [], field_rules: [], version: 2, assignment_count: 0 }, { headers: { ETag: '"2"' } });
    }),
    http.post(`${API_BASE}/access-requests/:id/decision`, async ({ request }) => { seen.decision = (await request.json()) as never; return new HttpResponse(null, { status: 204 }); }),
  );
  return seen;
};
const heldBy = (profileIds: string[]) => server.use(http.get(`${API_BASE}/users/:id/effective-access`, ({ params }) => HttpResponse.json({
  user_id: params.id, effective: { grants: [], nav: [] }, assignments: profileIds.length ? [{ id: 'a1', profile_ids: profileIds, is_active_now: true }] : [],
})));

/** N-045G: one click adds View on the requested module to the profile the requester already holds, through the profile PUT, then records the decision. */
describe('Access requests: one-click grant (N-045G)', () => {
  it('adds View on the requested module to the one profile the requester holds, then records the decision with that profile', async () => {
    const u = userEvent.setup();
    const seen = captured();
    heldBy([PROFILE]);
    await signIn('pm');
    renderApp(<AccessRequestsPanel />);
    await u.click(await screen.findByTestId(/^access-grant-/));
    expect(await screen.findByTestId('access-grant-target')).toHaveTextContent('Data entry standard');
    expect(screen.queryByTestId('access-profile')).toBeNull(); // no profile choice
    await u.type(await screen.findByTestId('access-grant-dialog-reason'), 'Needs the reports for the monthly review');
    await u.click(screen.getByTestId('access-grant-dialog-submit'));
    await vi.waitFor(() => expect(seen.decision).not.toBeNull());
    expect(seen.put?.body.grants).toContainEqual({ module_key: 'reports', action: 'view' });
    expect(seen.put?.body.grants).toContainEqual({ module_key: 'sites', action: 'view' }); // what the profile had stays
    expect(seen.put?.body.reason).toBe('Needs the reports for the monthly review');
    expect(seen.decision).toMatchObject({ status: 'granted', profile_id: PROFILE });
  });
  it('a requester without exactly one active profile gets no one-click grant: the dialog says to use Approve and nothing is sent', async () => {
    const u = userEvent.setup();
    const seen = captured();
    heldBy([]);
    await signIn('pm');
    renderApp(<AccessRequestsPanel />);
    await u.click(await screen.findByTestId(/^access-grant-/));
    expect(await screen.findByTestId('access-grant-unresolved')).toBeInTheDocument();
    expect(screen.getByTestId('access-grant-dialog-submit')).toBeDisabled();
    expect(seen.put).toBeNull();
    expect(seen.decision).toBeNull();
  });
  it('the unopenable-modules note offers one click on its suggested profile and sends the same profile PUT; the note empties after the save', async () => {
    const u = userEvent.setup();
    const seen = captured();
    let granted = false; // after the profile PUT the module has its View, so the note's next read is empty
    server.use(http.get(`${API_BASE}/permissions/unopenable-modules`, () => HttpResponse.json({ items: granted ? [] : [{ module_key: 'invoices', name_en: 'Invoices', suggested_profile: { id: PROFILE, code: 'ENTRY_STD', name_en: 'Data entry standard' } }] })));
    await signIn('pm');
    renderApp(<UnopenableModulesNote />);
    await u.click(await screen.findByTestId('unopenable-grant-invoices'));
    expect(await screen.findByTestId('unopenable-grant-note')).toHaveTextContent('Everyone who holds that profile');
    await u.type(await screen.findByTestId('unopenable-grant-dialog-reason'), 'Invoices has no View yet');
    await u.click(screen.getByTestId('unopenable-grant-dialog-submit'));
    await vi.waitFor(() => expect(seen.put).not.toBeNull());
    expect(seen.put?.body.grants).toContainEqual({ module_key: 'invoices', action: 'view' });
    expect(seen.decision).toBeNull(); // no request is involved
    granted = true;
    await vi.waitFor(() => expect(screen.queryByTestId('unopenable-modules')).toBeNull()); // useReplaceProfile refreshes unopenable-modules
  });
});
