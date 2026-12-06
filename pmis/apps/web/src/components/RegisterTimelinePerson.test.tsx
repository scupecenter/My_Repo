import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { RegisterDefinition, RegisterRecord } from '@/api/types';
import { RegisterTimeline } from './RegisterViews';

const F = (code: string, type: string) => ({ code, type, label_en: code, label_ar: code, in_list: true });
const def = { register_key: 'jobs', name_en: 'Jobs', name_ar: 'Jobs', site_scoped: false, fields: [F('start', 'date'), F('finish', 'date'), F('owner', 'user')] } as unknown as RegisterDefinition;
const rec = (id: string, data: Record<string, unknown>) => ({ id, state: 'entry', data, version: 1, refs: { users: { u1: { display_name: 'Amy' }, u2: { display_name: 'Zed' } } } }) as unknown as RegisterRecord;
const rows = [
  rec('r1', { start: '2026-03-01', finish: '2026-03-10', owner: 'u2' }),
  rec('r2', { start: '2026-03-05', finish: '2026-03-20', owner: 'u2' }),
  rec('r3', { start: '2026-03-02', finish: '2026-03-04', owner: 'u1' }),
  rec('r4', { start: '2026-03-02', finish: '2026-03-04' }),
];
const show = (url: string) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[url]}><RegisterTimeline def={def} records={rows} onOpen={() => undefined} /></MemoryRouter>
  </QueryClientProvider>,
);

describe('R2-7 timeline by person', () => {
  it('draws the plain timeline until a person field is chosen', () => {
    show('/?layout=timeline');
    expect(screen.getByTestId('register-timeline-person')).toBeInTheDocument();
    expect(screen.queryByTestId('register-timeline-person-u1')).toBeNull();
    expect(screen.getAllByTestId(/^register-timeline-row-/)).toHaveLength(4);
  });
  it('groups the rows under each person, those without a person last', () => {
    show('/?layout=timeline&tlp=owner');
    const heads = screen.getAllByTestId(/^register-timeline-person-(u1|u2|none)$/).map((e) => e.getAttribute('data-testid'));
    expect(heads).toEqual(['register-timeline-person-u1', 'register-timeline-person-u2', 'register-timeline-person-none']);
    expect(screen.getAllByTestId(/^register-timeline-row-/)).toHaveLength(4);
  });
  it('ignores a person field the register does not have, and the picker switches it on', () => {
    show('/?layout=timeline&tlp=nope');
    expect(screen.queryByTestId('register-timeline-person-u1')).toBeNull();
    fireEvent.change(screen.getByTestId('register-timeline-person'), { target: { value: 'owner' } });
    expect(screen.getByTestId('register-timeline-person-u2')).toBeInTheDocument();
  });
});
