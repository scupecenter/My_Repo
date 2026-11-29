import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RelatedRecords } from './RelatedRecords';

describe('RelatedRecords: one-click new linked record (L6)', () => {
  it('offers a new record of each register that declares a link to this one, with the link and site in the address', async () => {
    await signIn('pm');
    server.use(
      http.get(`${API_BASE}/registers/incidents/e1/related`, () => HttpResponse.json({ groups: [] })),
      http.get(`${API_BASE}/settings/register-links`, () => HttpResponse.json({ version: 1, can_edit: false, links: [
        { from_register: 'lessons_learned', field: 'incident_id', to_register: 'incidents', enabled: true },
        { from_register: 'issues', field: 'x_id', to_register: 'incidents', enabled: false },
        { from_register: 'incidents', field: 'permit_id', to_register: 'permits_hse', enabled: true },
      ] })),
    );
    renderApp(<RelatedRecords registerKey="incidents" entityId="e1" siteId="s1" siteCode="TRP-001" />);
    const a = await screen.findByTestId('reg-related-new-lessons_learned-incident_id');
    const href = a.getAttribute('href') ?? '';
    expect(href).toContain('/registers/lessons_learned?');
    expect(href).toContain('record=new');
    expect(href).toContain('link_field=incident_id');
    expect(href).toContain('link_to=e1');
    expect(href).toContain('link_site=s1');
    expect(screen.queryByTestId('reg-related-new-issues-x_id')).toBeNull();
    expect(screen.queryByTestId('reg-related-new-incidents-permit_id')).toBeNull();
  });
});
