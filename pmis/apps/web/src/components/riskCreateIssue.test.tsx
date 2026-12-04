import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RiskIssues } from './P4cPanels';

/** AUD-RG-RSK-CREATE-ISSUE (migration 5139): the "Create issue" button of a Materialized risk. */
describe('Create issue on the risk page', () => {
  it('shows the button only for a Materialized risk and posts the create call once', async () => {
    await signIn('pm');
    let posted = 0;
    server.use(
      http.get(`${API_BASE}/registers/risks/r1/issues`, () => HttpResponse.json({ items: [] })),
      http.post(`${API_BASE}/registers/risks/r1/create-issues`, () => { posted += 1; return HttpResponse.json({ created: [{ entity_id: 'i1', record_id: 'i1', site_id: 's1', site_code: 'S1' }], existing: [] }, { status: 201 }); }),
    );
    const { unmount } = renderApp(<RiskIssues entityId="r1" />);
    await screen.findByTestId('reg-risk-issues-empty');
    expect(screen.queryByTestId('reg-risk-create-issue')).toBeNull();
    unmount();
    renderApp(<RiskIssues entityId="r1" materialized />);
    await userEvent.click(await screen.findByTestId('reg-risk-create-issue'));
    await waitFor(() => expect(posted).toBe(1));
  });

  it('shows the refusal of the server', async () => {
    await signIn('pm');
    server.use(
      http.get(`${API_BASE}/registers/risks/r2/issues`, () => HttpResponse.json({ items: [] })),
      http.post(`${API_BASE}/registers/risks/r2/create-issues`, () => HttpResponse.json({ type: 'x', title: 'Validation failed', status: 422, code: 'validation_failed', detail: 'The risk names no affected site.' }, { status: 422 })),
    );
    renderApp(<RiskIssues entityId="r2" materialized />);
    await userEvent.click(await screen.findByTestId('reg-risk-create-issue'));
    expect(await screen.findByTestId('reg-risk-create-issue-error')).toBeInTheDocument();
  });
});
