import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp } from '@/test/utils';
import { PersonTag } from './PersonTag';

const card = (user_id: string | null) => ({
  employee_id: '1102', name_en: 'Demo', name_ar: 'تجريبي', position: 'Eng', team: 'cw', region: 'Tripoli', status: 'active',
  email: null, phone: null, user_id, hidden_fields: ['email', 'phone'], version: 1,
});

/** ML-08: the staff hover card links to the linked user account only when the server returns user_id. */
describe('PersonTag staff card user link (ML-08)', () => {
  it('links to the account when user_id is present', async () => {
    server.use(http.get(`${API_BASE}/staff-registry/1102`, () => HttpResponse.json(card('11111111-1111-4111-8111-111111111111'))));
    renderApp(<PersonTag name="Demo" employeeId="1102" />);
    await userEvent.setup().hover(screen.getByTestId('person-id-1102'));
    const a = await screen.findByTestId('card-user-link');
    expect(a.getAttribute('href')).toBe('/admin/users/11111111-1111-4111-8111-111111111111');
  });
  it('shows no link when user_id is null', async () => {
    server.use(http.get(`${API_BASE}/staff-registry/1102`, () => HttpResponse.json(card(null))));
    renderApp(<PersonTag name="Demo" employeeId="1102" />);
    await userEvent.setup().hover(screen.getByTestId('person-id-1102'));
    await screen.findByTestId('staff-card');
    await waitFor(() => expect(screen.getByTestId('card-email')).toBeTruthy());
    expect(screen.queryByTestId('card-user-link')).toBeNull();
  });
});
