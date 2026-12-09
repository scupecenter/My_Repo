// MSW handler of GET /me/jobs (contract 0.15.3925): like the real API, own jobs only unless the viewer is an administrator who asks for scope=all.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { viewer } from './db';
import { guard } from './handlers';

const B = API_BASE;
const NOW = '2026-12-03T08:00:00.000Z';
const ROWS = [
  { kind: 'master_export', id: '00000000-0000-4000-8000-0000000006a1', status: 'done', progress: 1, created_at: NOW, finished_at: NOW, expires_at: null, error: null, label: null, owner_id: null as string | null, own: true },
  { kind: 'zip_export', id: '00000000-0000-4000-8000-0000000006a2', status: 'running', progress: 0.4, created_at: NOW, finished_at: null, expires_at: null, error: null, label: null, owner_id: null as string | null, own: true },
  { kind: 'job_run', id: '00000000-0000-4000-8000-0000000006a3', status: 'failed', progress: 1, created_at: NOW, finished_at: NOW, expires_at: null, error: 'mock failure', label: 'daily_digest', owner_id: null as string | null, own: false },
];

export const jobsHandlers = [
  http.get(`${B}/me/jobs`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url);
    const key = viewer()?.key;
    const admin = key === 'pm' || key === 'auditor';
    const all = u.searchParams.get('scope') === 'all' && admin;
    const kinds = (u.searchParams.get('kind') ?? '').split(',').filter(Boolean);
    const items = ROWS.filter((r) => (all || r.own) && (kinds.length === 0 || kinds.includes(r.kind))).map(({ own: _own, ...r }) => r);
    return HttpResponse.json({ items });
  }),
];
