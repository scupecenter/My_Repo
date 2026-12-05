import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { RegisterTimeline } from './RegisterViews';

/** Item 28 of decision 13 (DAY1-49): the dependency overlay of the register timeline. */
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o ? `${k}:${JSON.stringify(o)}` : k), i18n: { language: 'en' } }) }));
vi.mock('@/api/p4c', () => ({
  useRegisterLinks: () => ({ data: [{ field: 'advance_id', target_register: 'financial_advances', same_site: true, enforce: false }] }),
}));

const def = {
  register_key: 'financial_advances', name_en: 'Advances', name_ar: 'السلف', module_key: 'finance',
  fields: [{ code: 'request_date', type: 'date', name_en: 'Request date', name_ar: 'تاريخ الطلب' }],
} as never;

const rec = (id: string, data: Record<string, unknown>, approved: string | null, entity?: string) => ({
  id, entity_id: entity ?? null, register_key: 'financial_advances', site_code: id.toUpperCase(), state: approved ? 'approved' : 'entry',
  data, approved_at: approved, created_at: '2026-01-02T08:00:00Z', version: 1,
}) as never;

const records = [
  rec('v1', { request_date: '2026-01-08' }, '2026-01-10', 'e1'),
  rec('v2', { request_date: '2026-01-15', advance_id: 'v1' }, '2026-01-20'),
  rec('v3', { request_date: '2026-01-12', advance_id: 'e1' }, '2026-01-25'),
  rec('v4', { request_date: '2026-01-19', advance_id: 'off-screen' }, null),
];

const show = (route: string) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[route]}><RegisterTimeline def={def} records={records} onOpen={() => {}} /></MemoryRouter>
  </QueryClientProvider>,
);

describe('RegisterTimeline dependency lines (DAY1-49)', () => {
  it('stays off until the button is pressed', () => {
    show('/');
    expect(screen.getByTestId('register-timeline-deps').getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByTestId('register-timeline-deps-svg')).toBeNull();
    expect(screen.queryByTestId('register-timeline-dep-v1-v2')).toBeNull();
  });
  it('draws a line for each declared link whose target is on the screen, matched by version id or entity id', () => {
    show('/?deps=1');
    expect(screen.getByTestId('register-timeline-deps').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('register-timeline-dep-v1-v2').getAttribute('data-backwards')).toBe('false');
    expect(screen.getByTestId('register-timeline-dep-v1-v3')).toBeTruthy();
    expect(screen.queryByTestId('register-timeline-dep-v1-v4')).toBeNull(); // target not on the screen
    expect(screen.queryByTestId('register-timeline-deps-empty')).toBeNull();
  });
  it('the button switches the overlay on and off through the deps parameter', async () => {
    show('/');
    await userEvent.click(screen.getByTestId('register-timeline-deps'));
    expect(screen.getByTestId('register-timeline-dep-v1-v2')).toBeTruthy();
    await userEvent.click(screen.getByTestId('register-timeline-deps'));
    expect(screen.queryByTestId('register-timeline-deps-svg')).toBeNull();
  });
  it('says when nothing on the screen is linked', () => {
    const loners = [rec('a1', { request_date: '2026-01-08' }, '2026-01-10'), rec('a2', { request_date: '2026-01-09', advance_id: 'gone' }, null)];
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/?deps=1']}><RegisterTimeline def={def} records={loners} onOpen={() => {}} /></MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('register-timeline-deps-empty')).toBeTruthy();
  });
});
