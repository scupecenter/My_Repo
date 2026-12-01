import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ActivityReport } from '@/pages/logs/ActivityReport';
import { AnnouncementResults } from '@/pages/AnnouncementResults';

const A1 = '99000000-0000-4000-8000-000000000001';

/** FR-12 export corrective: a screen with an established export keeps exactly that export - the shared table adds no second,
 *  browser-built CSV path next to it. ActivityReport: own CSV/XLSX buttons, gated by the org lock. AnnouncementResults: the
 *  server-route export, enforced server-side. */
describe('Established exports preserved, no duplicate toolbar exporter', () => {
  it('ActivityReport keeps its own CSV/XLSX buttons and gains no toolbar exporter', async () => {
    await signIn('pm');
    renderApp(<ActivityReport />);
    expect(await screen.findByTestId('report-csv')).toBeInTheDocument();
    expect(screen.getByTestId('report-xlsx')).toBeInTheDocument();
    expect(await screen.findByTestId('report-toolbar')).toBeInTheDocument();
    expect(screen.queryByTestId('report-export')).not.toBeInTheDocument();
  });
  it('AnnouncementResults keeps the server-route export and gains no browser CSV', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/announcements/:id" element={<AnnouncementResults />} /></Routes>, { route: `/admin/announcements/${A1}` });
    expect(await screen.findByTestId('ann-export')).toBeInTheDocument();
    expect(await screen.findByTestId('annr-toolbar')).toBeInTheDocument();
    expect(screen.queryByTestId('annr-export')).not.toBeInTheDocument();
  });
});
