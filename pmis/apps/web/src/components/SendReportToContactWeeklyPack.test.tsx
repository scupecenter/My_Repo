import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SendReportToContact } from './SendReportToContact';

/** m166: the weekly pack is offered as a send button named after the report, and only when the settings list it. */
const options = (reports: string[]) => http.get(`${API_BASE}/reports/company-contacts/options`, () => HttpResponse.json({
  enabled: true, reports, text_enabled: true, attachments_enabled: true, allowed_types: ['pdf', 'xlsx'], allow_upload: false, pdf_available: true,
  contacts: [{ id: '5a3d0c10-0000-4000-8000-000000000001', name: 'Sara Contact', role: 'Manager', email: 'sara@contractor.example', is_primary: true }],
}));

describe('SendReportToContact weekly pack', () => {
  it('names the button after the report when the settings list the weekly pack', async () => {
    await signIn('pm');
    server.use(options(['company_score', 'weekly_pack']));
    renderApp(<SendReportToContact partyId="p1" report="weekly_pack" />);
    const b = await screen.findByTestId('report-contact-open');
    expect(b.getAttribute('aria-label')).toMatch(/weekly pack/i);
  });
  it('shows nothing when the weekly pack is not in the settings list', async () => {
    await signIn('pm');
    server.use(options(['company_score']));
    renderApp(<SendReportToContact partyId="p1" report="weekly_pack" />);
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByTestId('report-contact-open')).toBeNull();
  });
});
