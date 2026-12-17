// MSW handlers for /qr-labels/* (signed QR labels, contract 0.15.12522).
// The mock keeps issued labels in memory; issuing supersedes the previous
// active label of the same family and reference, revoking keeps the row.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { guard, problem } from './handlers';

const B = API_BASE;
const FAMILIES = ['register_record', 'warehouse_item', 'warehouse_serial', 'library_form', 'site_sign', 'asset', 'document'];
interface MockLabel {
  jti: string; family: string; ref_id: string; code: string; status: string; kid: string;
  issued_at: string; expires_at: string | null; revoked_at: string | null;
  superseded_by: string | null; updated_at: string;
}
const LABELS: MockLabel[] = [];

const verdict = (token: string) => {
  const label = LABELS.find((l) => token.includes(l.jti));
  if (!label) return { integrity: 'malformed', status: 'unknown', revocation_fresh: true, family: null, code: null, updated_at: null };
  return {
    integrity: 'valid', status: label.status, revocation_fresh: true, family: label.family,
    code: label.code, issued_at: label.issued_at, updated_at: label.updated_at,
    revoked_at: label.revoked_at, superseded_by: label.superseded_by,
  };
};

export const trustHandlers = [
  http.post(`${B}/qr-labels/issue`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { family?: string; ref_id?: string; code?: string };
    if (!FAMILIES.includes(b.family ?? '') || !b.ref_id || !b.code)
      return problem(422, 'validation_failed', 'Validation failed');
    const now = new Date().toISOString();
    const label: MockLabel = {
      jti: crypto.randomUUID(), family: b.family!, ref_id: b.ref_id, code: b.code, status: 'active',
      kid: 'mock', issued_at: now, expires_at: null, revoked_at: null, superseded_by: null, updated_at: now,
    };
    for (const old of LABELS)
      if (old.family === label.family && old.ref_id === label.ref_id && old.status === 'active') {
        old.status = 'superseded'; old.superseded_by = label.jti; old.updated_at = now;
      }
    LABELS.push(label);
    const token = `qr1.mock.${label.jti}`;
    return HttpResponse.json({ ...label, token, verify_path: `/api/v1/qr-labels/verify?token=${token}` });
  }),
  http.get(`${B}/qr-labels/verify`, ({ request }) => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(verdict(new URL(request.url).searchParams.get('token') ?? ''));
  }),
  http.get(`${B}/qr-labels/public-verify`, () =>
    problem(403, 'action_forbidden', 'Public QR verification is turned off for this family.')),
  http.post(`${B}/qr-labels/scan`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { family?: string; scanned?: string };
    if (!FAMILIES.includes(b.family ?? '') || !b.scanned)
      return problem(422, 'validation_failed', 'Validation failed');
    if (b.scanned.startsWith('qr1.')) {
      const v = verdict(b.scanned);
      if (v.family !== b.family) return problem(422, 'validation_failed', 'This label belongs to another family.');
      return HttpResponse.json({ signed: true, ...v });
    }
    return HttpResponse.json({ signed: false, integrity: 'unsigned', status: 'unknown', revocation_fresh: false, family: b.family, code: b.scanned.slice(0, 120), updated_at: null });
  }),
  http.post(`${B}/qr-labels/:jti/revoke`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { reason?: string };
    if (String(b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'Validation failed');
    const label = LABELS.find((l) => l.jti === params.jti && l.status === 'active');
    if (!label) return problem(404, 'not_found', 'No active signed QR label with that id.');
    label.status = 'revoked'; label.revoked_at = new Date().toISOString(); label.updated_at = label.revoked_at;
    return HttpResponse.json(label);
  }),
];
