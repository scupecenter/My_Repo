// MSW handler of GET /me/pending-decisions (contract 0.15.4385): administrators (pm) see the admin kinds, everyone else sees none, like the real API.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { viewer } from './db';
import { guard } from './handlers';

const B = API_BASE;
const ROWS = [
  { kind: 'access_request', ref: '00000000-0000-4000-8000-0000000007a1', title: 'sites / procurement', requester_id: null as string | null, requester_name: 'Sami Nuri', requested_at: '2026-11-30T08:00:00.000Z', door: '/admin/profiles' },
  { kind: 'email_change', ref: '00000000-0000-4000-8000-0000000007a2', title: 'new.address@example.com', requester_id: null as string | null, requester_name: 'Wael Saadi', requested_at: '2026-12-01T08:00:00.000Z', door: '/admin/users' },
  { kind: 'site_draft', ref: '00000000-0000-4000-8000-0000000007a3', title: 'TRP0001', requester_id: null as string | null, requester_name: 'Sami Nuri', requested_at: '2026-12-02T08:00:00.000Z', door: '/sites/new/00000000-0000-4000-8000-0000000007a3' },
  { kind: 'task_approval', ref: '00000000-0000-4000-8000-0000000007a4', title: 'TRP0001 / T-101 Site survey', requester_id: null as string | null, requester_name: null as string | null, requested_at: '2026-12-02T09:00:00.000Z', door: '/approvals' },
  { kind: 'register_approval', ref: '00000000-0000-4000-8000-0000000007a5', title: 'hlc / TRP0001', requester_id: null as string | null, requester_name: 'Sami Nuri', requested_at: '2026-12-02T10:00:00.000Z', door: '/registers/hlc/records/00000000-0000-4000-8000-0000000007a5' },
  { kind: 'steering_committee', ref: '00000000-0000-4000-8000-0000000007a6', title: 'Gate decision: site go-live date', requester_id: null as string | null, requester_name: 'Sami Nuri', requested_at: '2026-12-02T11:00:00.000Z', door: '/pmo/steering-committee?submission=00000000-0000-4000-8000-0000000007a6' },
];

export const pendingDecisionsHandlers = [
  http.get(`${B}/me/pending-decisions`, ({ request }) => {
    const g = guard(); if (g) return g;
    const kinds = (new URL(request.url).searchParams.get('kind') ?? '').split(',').filter(Boolean);
    const admin = viewer()?.key === 'pm';
    const items = admin ? ROWS.filter((r) => kinds.length === 0 || kinds.includes(r.kind)) : [];
    const counts: Record<string, number> = {};
    for (const i of items) counts[i.kind] = (counts[i.kind] ?? 0) + 1;
    return HttpResponse.json({ items, counts, unavailable: admin && kinds.includes('data_reset') ? ['data_reset'] : [] });
  }),
];
