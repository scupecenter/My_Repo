import { cleanup, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { SignoffPanel } from '@/components/SignoffPanel';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** ENG-15: electronic sign-off of documents, stamped on a copy. A draft: off by default. */
const stepUpDone = () => api.post('/__mock/step-up');
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const REF = '11111111-2222-3333-4444-555555555555';
const SETTING = { enabled: true, steps: 2, corner: 'bottom_right', page: 'last', reason: 'Switch on the sign-off' };
const switchOn = async () => {
  const cur = await api.get<{ enabled: boolean; version: number }>('/settings/document-signoff');
  await stepUpDone();
  if (!cur.enabled) await api.put('/settings/document-signoff', { version: cur.version, body: SETTING });
};
afterEach(() => cleanup());

describe('document sign-off setting (off by default)', () => {
  it('is off until an admin switches it on with step-up, a reason and the version', async () => {
    await signIn('pm');
    const cur = await api.get<{ enabled: boolean; version: number }>('/settings/document-signoff');
    expect(cur).toMatchObject({ enabled: false });
    expect(await api.get('/signoff-settings')).toMatchObject({ enabled: false });
    expect(await errCode(api.put('/settings/document-signoff', { version: cur.version, body: SETTING }))).toBe('401:step_up_required');
    await stepUpDone();
    expect(await errCode(api.put('/settings/document-signoff', { version: cur.version, body: { ...SETTING, steps: 3 } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/document-signoff', { version: cur.version + 5, body: SETTING }))).toBe('412:precondition_failed');
    expect(await errCode(api.put('/settings/document-signoff', { version: cur.version, body: { ...SETTING, reason: 'no' } }))).toBe('422:validation_failed');
    await api.put('/settings/document-signoff', { version: cur.version, body: SETTING });
    expect(await api.get('/signoff-settings')).toMatchObject({ enabled: true, steps: 2 });
  });

  it('shows the Settings screen', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/documents/signoff' });
    expect(await screen.findByTestId('page-signoff')).toBeInTheDocument();
    expect(screen.getByTestId('signoff-save')).toBeDisabled();
    expect(await screen.findByTestId('trust-channel-in-app')).toBeInTheDocument();
    expect(screen.getByTestId('trust-channel-email')).toBeInTheDocument();
    expect(screen.getByTestId('trust-activation-test')).toBeInTheDocument();
    expect(screen.getByTestId('trust-activation-exception-days')).toBeInTheDocument();
    expect(screen.getByTestId('trust-activation-anchor')).toBeInTheDocument();
    expect(screen.getByTestId('trust-activation-wipe')).toBeInTheDocument();
  });
});

describe('signing and revoking', () => {
  it('signs level 1, refuses a second level 1 and the same person at level 2, revokes with a reason', async () => {
    await signIn('pm');
    await switchOn();
    expect(await errCode(api.post('/documents/signoffs', { body: { doc_kind: 'file', doc_ref: REF, level: 2 } }))).toBe('409:invalid_transition');
    const l1 = await api.post<{ id: string; level: number; signer_name: string; copy_kind: string }>('/documents/signoffs', { body: { doc_kind: 'file', doc_ref: REF, level: 1 } });
    expect(l1).toMatchObject({ level: 1, copy_kind: 'stamped' });
    expect(l1.signer_name.length).toBeGreaterThan(0);
    expect(await errCode(api.post('/documents/signoffs', { body: { doc_kind: 'file', doc_ref: REF, level: 1 } }))).toBe('409:invalid_transition');
    expect(await errCode(api.post('/documents/signoffs', { body: { doc_kind: 'file', doc_ref: REF, level: 2 } }))).toBe('409:invalid_transition'); // the same person
    expect(await errCode(api.post('/documents/signoffs/revocations', { body: { signoff_id: l1.id, reason: 'no' } }))).toBe('422:validation_failed');
    const rev = await api.post<{ event: string; revokes_id: string }>('/documents/signoffs/revocations', { body: { signoff_id: l1.id, reason: 'Signed too early' } });
    expect(rev).toMatchObject({ event: 'revoke', revokes_id: l1.id });
    const list = await api.get<{ enabled: boolean; next_level: number | null; signoffs: { id: string; revoked: boolean }[] }>('/documents/signoffs', { query: { kind: 'file', ref: REF } });
    expect(list.enabled).toBe(true);
    expect(list.signoffs.find((r) => r.id === l1.id)?.revoked).toBe(true);
    expect(list.next_level).toBe(1); // level 1 is free again
  });
});

describe('the shared panel', () => {
  it('shows the sign-offs of a document; the copy button has an aria-label; level 2 is not offered to the same person', async () => {
    await signIn('pm');
    await switchOn();
    const before = await api.get<{ signoffs: { id: string; event: string; revoked: boolean }[] }>('/documents/signoffs', { query: { kind: 'file', ref: REF } });
    const l1 = before.signoffs.find((r) => r.event === 'sign' && !r.revoked)
      ?? await api.post<{ id: string; event: string }>('/documents/signoffs', { body: { doc_kind: 'file', doc_ref: REF, level: 1 } }).then((r) => ({ ...r, event: 'sign', revoked: false }));
    renderApp(<SignoffPanel kind="file" docRef={REF} testid="sp" />);
    expect(await screen.findByTestId('sp')).toBeInTheDocument();
    expect(await screen.findByTestId(`sp-row-${l1?.id}`)).toBeInTheDocument();
    expect(screen.getByTestId(`sp-copy-${l1?.id}`)).toHaveAttribute('aria-label');
    expect(screen.queryByTestId('sp-sign')).not.toBeInTheDocument(); // level 2 needs another person
  });

  it('lists the sign-offs of an older version read-only, with the revoke available', async () => {
    await signIn('pm');
    await switchOn();
    const OLD = '99999999-0000-4000-8000-000000000001';
    const l1 = await api.post<{ id: string }>('/documents/signoffs', { body: { doc_kind: 'file', doc_ref: OLD, level: 1 } });
    const list = await api.get<{ current?: boolean; can_sign: boolean; next_level: number | null; signoffs: { id: string; may_revoke: boolean }[] }>('/documents/signoffs', { query: { kind: 'file', ref: OLD } });
    expect(list).toMatchObject({ current: false, can_sign: false, next_level: null });
    expect(list.signoffs.find((r) => r.id === l1.id)?.may_revoke).toBe(true);
    renderApp(<SignoffPanel kind="file" docRef={OLD} testid="sp-old" />);
    expect(await screen.findByTestId('sp-old-old')).toBeInTheDocument();
    expect(await screen.findByTestId(`sp-old-row-${l1.id}`)).toBeInTheDocument();
    expect(screen.getByTestId(`sp-old-revoke-${l1.id}`)).toBeInTheDocument();
    expect(screen.queryByTestId('sp-old-sign')).not.toBeInTheDocument();
  });

  it('shows nothing while the switch is off', async () => {
    await signIn('pm');
    const cur = await api.get<{ enabled: boolean; version: number }>('/settings/document-signoff');
    await stepUpDone();
    if (cur.enabled) await api.put('/settings/document-signoff', { version: cur.version, body: { ...SETTING, enabled: false, reason: 'Switch it off again' } });
    renderApp(<SignoffPanel kind="file" docRef={REF} testid="sp-off" />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('sp-off')).not.toBeInTheDocument();
    await api.put('/settings/document-signoff', { version: cur.version + (cur.enabled ? 1 : 0), body: { ...SETTING, reason: 'Back on for later tests' } }).catch(() => undefined);
  });
});
