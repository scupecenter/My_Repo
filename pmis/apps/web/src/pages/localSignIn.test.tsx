import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { api, API_BASE, ApiError, setCsrfToken } from '@/api/client';
import { REAL_API_AUTH_USERS, realApiHandlers } from '@/mocks/realApi';
import { ruleKey } from '@/lib/passwordRules';
import { DEMO_PASSWORDS } from '@/mocks/db';
import { passwordRules } from '@/mocks/handlers.auth';
import { uid } from '@/mocks/ids';
import { server } from '@/mocks/server';
import { renderApp } from '@/test/utils';
import { UserDetailPage } from './UserDetail';
import { Users } from './Users';

/** Signs in through the local endpoint, like the login screen does. */
async function localSignIn(identifier = '1001', password = DEMO_PASSWORDS.pm) {
  const s = await api.post<{ csrf_token: string }>('/auth/local/login', { body: { identifier, password } });
  setCsrfToken(s.csrf_token);
}
/** Resolves with the ApiError of a call that must fail. */
const fail = (p: Promise<unknown>) => p.then(() => { throw new Error('expected the call to fail'); }, (e: ApiError) => e);
const fillLogin = async (u: ReturnType<typeof userEvent.setup>, id: string, pw: string) => {
  await u.type(screen.getByTestId('login-identifier'), id);
  await u.type(screen.getByTestId('login-password'), pw);
  await u.click(screen.getByTestId('login-submit'));
};

describe('login errors', () => {
  it('shows the same message for an unknown ID and a wrong password', async () => {
    const u = userEvent.setup();
    renderApp(<App />, { route: '/login' });
    await fillLogin(u, '9999', 'whatever-password');
    const unknown = (await screen.findByTestId('login-error')).textContent;
    await u.clear(screen.getByTestId('login-identifier'));
    await fillLogin(u, '1001', 'not-the-password');
    await waitFor(() => expect(screen.getByTestId('login-password')).toHaveValue(''));
    expect(screen.getByTestId('login-error').textContent).toBe(unknown);
    expect(unknown).not.toMatch(/unknown|not found|no such|locked/i);
    expect(screen.queryByTestId('page-my-work')).toBeNull();
  });

  it('says to wait a minute on 429', async () => {
    server.use(http.post(`${API_BASE}/auth/local/login`, () => HttpResponse.json({ type: 'x', title: 'Slow down', status: 429, code: 'rate_limited' }, { status: 429 })));
    const u = userEvent.setup();
    renderApp(<App />, { route: '/login' });
    await fillLogin(u, '1001', 'x-password-x');
    expect(await screen.findByTestId('login-error')).toHaveTextContent(/wait a minute/i);
  });

  it('locks the account after 5 failures, even for the right password, with the same 401', async () => {
    const bad = () => fail(api.post('/auth/local/login', { body: { identifier: '1001', password: 'wrong-password-1' } }));
    const first = await bad();
    for (let i = 0; i < 4; i++) await bad();
    const locked = await fail(api.post('/auth/local/login', { body: { identifier: '1001', password: DEMO_PASSWORDS.pm } }));
    expect(locked.status).toBe(401);
    expect(locked.problem.code).toBe('invalid_credentials');
    expect(locked.problem.title).toBe(first.problem.title);
  });

  it('signs in with an email, an employee ID or a phone, and lands on My Work', async () => {
    const u = userEvent.setup();
    renderApp(<App />, { route: '/login' });
    await fillLogin(u, '+218 90 000 0001', DEMO_PASSWORDS.pm);
    expect(await screen.findByTestId('page-my-work')).toBeInTheDocument();
  });
});

describe('must change password', () => {
  it('routes to the change-password screen and nothing else is reachable', async () => {
    const u = userEvent.setup();
    renderApp(<App />, { route: '/login' });
    await fillLogin(u, 'new.employee@example.com', DEMO_PASSWORDS.newbie);
    expect(await screen.findByTestId('change-password-forced')).toBeInTheDocument();
    expect(screen.queryByTestId('sidebar')).toBeNull();
    // A weak password is refused by the server and shown on the field.
    await u.type(screen.getByTestId('cp-current'), DEMO_PASSWORDS.newbie);
    await u.type(screen.getByTestId('cp-new'), 'password12345');
    await u.type(screen.getByTestId('cp-confirm'), 'password12345');
    await u.click(screen.getByTestId('cp-submit'));
    expect(await screen.findByTestId('cp-new-error')).toHaveTextContent(/too common/i);
    // The mismatch is caught before sending.
    await u.clear(screen.getByTestId('cp-confirm'));
    await u.type(screen.getByTestId('cp-confirm'), 'other');
    await u.click(screen.getByTestId('cp-submit'));
    expect(await screen.findByTestId('cp-confirm-error')).toBeInTheDocument();
    // A good one lets the user in (the first sign-in account then asks for the employee ID).
    await u.clear(screen.getByTestId('cp-new'));
    await u.clear(screen.getByTestId('cp-confirm'));
    await u.type(screen.getByTestId('cp-new'), 'A-fresh-long-passphrase-7');
    await u.type(screen.getByTestId('cp-confirm'), 'A-fresh-long-passphrase-7');
    await u.click(screen.getByTestId('cp-submit'));
    expect(await screen.findByTestId('employee-id-input')).toBeInTheDocument();
  });

  it('the mock API refuses other calls with 403 password_change_required until the change', async () => {
    await localSignIn('new.employee@example.com', DEMO_PASSWORDS.newbie);
    const err = await fail(api.get('/notifications'));
    expect(err.status).toBe(403);
    expect(err.code).toBe('password_change_required');
    expect((await api.get<{ user: unknown }>('/me')).user).toBeTruthy();
  });

  it('any 403 password_change_required sends the user to the change-password screen', async () => {
    await localSignIn();
    server.use(http.get(`${API_BASE}/me/tasks`, () => HttpResponse.json({ type: 'x', title: 'Change it', status: 403, code: 'password_change_required' }, { status: 403 })));
    renderApp(<App />, { route: '/my-work' });
    expect(await screen.findByTestId('change-password-form')).toBeInTheDocument();
    expect(screen.getByTestId('change-password-forced')).toBeInTheDocument();
  });

  it('a voluntary change is reachable from the user menu', async () => {
    await localSignIn();
    const u = userEvent.setup();
    renderApp(<App />, { route: '/my-work' });
    await u.click(await screen.findByTestId('topbar-user'));
    await u.click(await screen.findByTestId('user-menu-change-password'));
    expect(await screen.findByTestId('page-change-password')).toBeInTheDocument();
    expect(screen.queryByTestId('change-password-forced')).toBeNull();
    await u.type(screen.getByTestId('cp-current'), 'wrong-current-pass');
    await u.type(screen.getByTestId('cp-new'), 'A-fresh-long-passphrase-7');
    await u.type(screen.getByTestId('cp-confirm'), 'A-fresh-long-passphrase-7');
    await u.click(screen.getByTestId('cp-submit'));
    expect(await screen.findByTestId('cp-current-error')).toBeInTheDocument();
  });
});

describe('step-up by password', () => {
  it('asks for the password, stays open on a wrong one, then resumes the call', async () => {
    await localSignIn();
    const u = userEvent.setup();
    renderApp(<div />);
    const call = api.post<{ temporary_password: string }>(`/users/${uid('1204')}/password-reset`, { body: { reason: 'Forgot it' } });
    const dlg = await screen.findByTestId('stepup-dialog');
    expect(within(dlg).getByTestId('stepup-password')).toBeInTheDocument();
    await u.type(screen.getByTestId('stepup-password'), 'not-my-password');
    await u.click(screen.getByTestId('stepup-continue'));
    expect(await screen.findByTestId('stepup-error')).toBeInTheDocument();
    expect(screen.getByTestId('stepup-dialog')).toBeInTheDocument();
    await u.type(screen.getByTestId('stepup-password'), DEMO_PASSWORDS.pm);
    await u.click(screen.getByTestId('stepup-continue'));
    const r = await call;
    expect(r.temporary_password).toHaveLength(16);
    await waitFor(() => expect(screen.queryByTestId('stepup-dialog')).toBeNull());
  });

  it('cancel rejects the call', async () => {
    await localSignIn();
    const u = userEvent.setup();
    renderApp(<div />);
    const call = fail(api.post(`/users/${uid('1204')}/password-reset`, { body: { reason: 'Forgot it' } }));
    await u.click(await screen.findByTestId('stepup-cancel'));
    expect((await call).code).toBe('step_up_required');
  });
});

describe('create user', () => {
  it('shows the temporary password once, then it is gone', async () => {
    await localSignIn();
    const u = userEvent.setup();
    renderApp(<Users />);
    await u.click(await screen.findByTestId('users-new'));
    await u.type(screen.getByTestId('new-user-name'), 'Demo Test');
    await u.type(screen.getByTestId('new-user-email'), 'sara.test@example.com');
    await u.type(screen.getByTestId('new-user-employee-id'), '4821');
    await u.type(screen.getByTestId('new-user-phone'), '+218 91 555 0100');
    await u.type(screen.getByTestId('new-user-dialog-reason'), 'New site engineer');
    await u.click(screen.getByTestId('new-user-dialog-submit'));
    const pw = (await screen.findByTestId('temp-password')).textContent!;
    expect(pw).toHaveLength(16);
    expect(screen.getByTestId('temp-password-warning')).toHaveTextContent(/only once/i);
    expect(screen.getByTestId('temp-password-copy')).toBeInTheDocument();
    await u.click(screen.getByTestId('temp-password-done'));
    await waitFor(() => expect(screen.queryByTestId('temp-password-dialog')).toBeNull());
    expect(document.body.textContent).not.toContain(pw);
    // The new row carries the badges.
    const row = await screen.findByTestId('user-row-4821');
    expect(within(row).getByTestId('local-badge-4821')).toBeInTheDocument();
    expect(within(row).getByTestId('must-change-badge-4821')).toBeInTheDocument();
    // The temporary password works once, then must be changed.
    await api.post('/auth/logout');
    await localSignIn('4821', pw);
    expect((await api.get<{ must_change_password: boolean }>('/auth/session')).must_change_password).toBe(true);
  });

  it('maps a 409 duplicate to the field', async () => {
    await localSignIn();
    const u = userEvent.setup();
    renderApp(<Users />);
    await u.click(await screen.findByTestId('users-new'));
    await u.type(screen.getByTestId('new-user-name'), 'Copy Cat');
    await u.type(screen.getByTestId('new-user-email'), 'demo.user.01@example.com');
    await u.type(screen.getByTestId('new-user-employee-id'), '1001');
    await u.type(screen.getByTestId('new-user-dialog-reason'), 'Testing duplicates');
    await u.click(screen.getByTestId('new-user-dialog-submit'));
    expect(await screen.findByTestId('new-user-email-error')).toHaveTextContent(/already used/i);
    expect(screen.getByTestId('new-user-employee_id-error')).toBeInTheDocument();
    expect(screen.queryByTestId('temp-password-dialog')).toBeNull();
  });

  it('maps 422 weak_password for a typed temporary password', async () => {
    await localSignIn();
    const u = userEvent.setup();
    renderApp(<Users />);
    await u.click(await screen.findByTestId('users-new'));
    await u.type(screen.getByTestId('new-user-name'), 'Weak Pw');
    await u.type(screen.getByTestId('new-user-email'), 'weak.pw@example.com');
    await u.click(screen.getByTestId('new-user-mode-type'));
    await u.type(screen.getByTestId('new-user-password'), 'weak.pw@example.com');
    await u.type(screen.getByTestId('new-user-dialog-reason'), 'Testing weak');
    await u.click(screen.getByTestId('new-user-dialog-submit'));
    expect(await screen.findByTestId('new-user-password-error')).toBeInTheDocument();
  });
});

describe('reset password', () => {
  it('asks for step-up, then shows the new temporary password once and flags the user', async () => {
    await localSignIn();
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/users/:userId" element={<UserDetailPage />} /></Routes>, { route: `/admin/users/${uid('1204')}` });
    await u.click(await screen.findByTestId('user-reset-password'));
    await u.type(screen.getByTestId('reset-password-dialog-reason'), 'User forgot the password');
    await u.click(screen.getByTestId('reset-password-dialog-submit'));
    await u.type(await screen.findByTestId('stepup-password'), DEMO_PASSWORDS.pm);
    await u.click(screen.getByTestId('stepup-continue'));
    expect((await screen.findByTestId('temp-password')).textContent).toHaveLength(16);
    await u.click(screen.getByTestId('temp-password-done'));
    expect(await screen.findByTestId('must-change-badge-1204')).toBeInTheDocument();
  });
});

describe('hybrid mode list', () => {
  it('passes exactly the agreed method + path patterns through, and nothing without the switch', () => {
    expect(REAL_API_AUTH_USERS.map(([m, p]) => `${m.toUpperCase()} ${p}`)).toEqual([
      'POST /auth/local/login', 'POST /auth/local/password', 'POST /auth/local/password-reset/request', 'POST /auth/local/password-reset/confirm', 'POST /auth/local/step-up',
      // Contract 0.5.0 and 0.6.0: two-factor (TOTP) for local accounts and its one-time enrolment code (apps/api: auth, users; migrations 0033, 0034).
      'POST /auth/local/2fa', 'POST /auth/local/2fa/device-code',
      // Contract 0.15.194 (migration 0294; apps/api: security, auth): passkeys as an alternative second step.
      'POST /auth/local/2fa/passkey/options', 'POST /auth/local/2fa/passkey', 'POST /auth/local/2fa/enrol/start', 'POST /auth/local/2fa/enrol/confirm', 'POST /auth/local/2fa/recovery-codes',
      'GET /auth/session', 'POST /auth/logout', 'GET /me', 'GET /users', 'GET /users/picker',
      'GET /users/deleted', 'POST /users', 'GET /users/:id', 'PATCH /users/:id', 'POST /users/:id/password-reset',
      'PUT /users/:id/two-factor', 'POST /users/:id/two-factor/reset', 'POST /users/:id/two-factor/enrol-code', 'POST /users/:id/delete', 'POST /users/:id/restore',
      'GET /groups', 'GET /groups/:id', 'POST /groups/:id/members', 'DELETE /groups/:id/members/:userId',
      // Contract 0.4.0: departments, direct manager, messages, announcements (ADR 0013).
      'GET /departments', 'POST /departments', 'PATCH /departments/:id', 'PUT /users/:id/org', 'GET /messages/contacts',
      'GET /messages/threads', 'POST /messages/threads', 'GET /messages/threads/:id', 'POST /messages/threads/:id/replies', 'POST /messages/threads/:id/read',
      'GET /announcements', 'POST /announcements', 'GET /announcements/:id', 'GET /announcements/:id/responses', 'GET /announcements/:id/responses/export',
      'POST /announcements/:id/respond', 'GET /me/announcements/pending',
      // Contract 0.4.0: regions, roles, permission profiles, assignments, delegations (apps/api: regions, roles, permissions, assignments, delegations).
      'GET /regions', 'GET /roles', 'POST /roles', 'GET /roles/:id', 'PATCH /roles/:id',
      'GET /permissions/catalogue', 'POST /access-requests', 'GET /access-requests/texts', 'PUT /access-requests/texts', 'GET /access-requests',
      'POST /access-requests/:id/decision', 'GET /permissions/unopenable-modules', 'GET /permission-profiles', 'POST /permission-profiles', 'GET /permission-profiles/:id',
      'PUT /permission-profiles/:id', 'GET /users/:id/assignments', 'GET /assignments', 'GET /assignments/unknown-modules', 'POST /assignments/bulk-assign',
      'POST /assignments/bulk-update', 'POST /assignments/bulk-end', 'POST /assignments/copy', 'GET /delegations', 'POST /delegations',
      'POST /delegations/:id/revoke',
      // Contract 0.4.1: Site Register with streams, tasks and approvals (apps/api: sites, workflow; migration 0015).
      // Templates are not in the API yet and stay mocked.
      'GET /sites', 'GET /sites/:id', 'GET /sites/:id/tasks', 'GET /sites/:id/weekly-status-draft', 'GET /tasks/:id',
      'PATCH /tasks/:id', 'POST /tasks/:id/start', 'POST /tasks/:id/submit', 'POST /tasks/:id/review', 'POST /tasks/:id/approve',
      'POST /tasks/:id/reject', 'POST /tasks/:id/claim', 'POST /tasks/:id/release', 'GET /tasks/:id/history', 'GET /tasks/:id/comments',
      'POST /tasks/:id/comments', 'GET /approvals', 'POST /approvals/bulk',
      // Contract 0.4.6: the Responsibility Matrix, stage rows and the register and Dismantle rows (apps/api: matrix; migration 0020).
      'GET /matrix', 'PATCH /matrix', 'GET /matrix/coverage', 'GET /matrix/simulate', 'GET /matrix/levels',
      // Contract 0.4.5: the register framework and its first four registers (apps/api: registers; migration 0019), every action the API implements.
      'GET /recycle-bin', 'PUT /recycle-bin/retention', 'POST /recycle-bin/:id/restore', 'GET /registers', 'GET /registers/:key/duplicate-check',
      'GET /registers/:key/records', 'POST /registers/:key/records', 'GET /registers/:key/records/:id', 'PATCH /registers/:key/records/:id', 'POST /registers/:key/records/:id/submit',
      'POST /registers/:key/records/:id/review', 'POST /registers/:key/records/:id/approve', 'POST /registers/:key/records/:id/reject', 'POST /registers/:key/records/:id/claim', 'POST /registers/:key/records/:id/release',
      'POST /registers/:key/records/:id/void', 'GET /registers/:key/records/:id/history', 'GET /registers/:key/records/:id/versions', 'POST /registers/:key/records/:id/versions', 'POST /registers/:key/records/:id/triage',
      // Contract 0.7.0: approved-template entry for the registers (apps/api: templates; migration 0037). The Site Register stream templates and TPL-MASTER (migration 0051, contract 0.11.3) use the same paths: no endpoint was added.
      'GET /templates', 'GET /templates/:id/changes', 'GET /templates/:id/download', 'GET /import-batches', 'GET /import-batches/limits',
      'GET /data-hub/summary', 'GET /finance-hub/summary', 'GET /finance-hub/controls', 'GET /finance-hub/outstanding',
      // Contract 0.15.673 (migration 0673): budget and cost tracking
      'GET /finance-hub/budget', 'GET /settings/finance-budgets', 'PUT /settings/finance-budgets',
      // Migration 0592: custom registers (apps/api: custom-registers)
      'GET /custom-registers', 'POST /custom-registers', 'GET /custom-registers/:key', 'PATCH /custom-registers/:key', 'POST /custom-registers/:key/enable',
      'POST /import-batches', 'GET /import-batches/:id', 'GET /import-batches/:id/rows', 'GET /import-batches/:id/error-report', 'POST /import-batches/:id/submit',
      'POST /import-batches/:id/decisions',
      // FR-9 (migration 1098): undo an applied register batch (the declared door of the contract).
      'POST /import-batches/:id/undo',
      // Contract 0.12.8 (P3, migration 0060): the legacy Master import and its comparison report, the template mapping screen and the import aliases.
      'GET /master-import/runs', 'POST /master-import/runs', 'GET /master-import/runs/:id', 'GET /master-import/runs/:id/diffs', 'GET /master-import/runs/:id/export',
      'GET /master-import/runs/:id/file', 'POST /master-import/runs/:id/apply', 'PATCH /master-import/diffs/:id', 'GET /template-mapping', 'POST /template-mapping',
      'GET /import-aliases', 'PUT /import-aliases', 'GET /import-header-aliases', 'PUT /import-header-aliases', 'GET /import-intake',
      'POST /import-intake/stage', 'POST /import-intake/decide',
      // Contract 0.4.10 and 0.7.1, phase 4b (apps/api: notifications, follow, insights, status-updates; migrations 0031 and 0040).
      'GET /notifications', 'POST /notifications/read-all', 'POST /notifications/:id/read', 'POST /notifications/:id/unread', 'POST /notifications/:id/snooze',
      'GET /me/follows', 'PUT /sites/:id/follow', 'DELETE /sites/:id/follow', 'PUT /registers/:key/records/:id/follow', 'DELETE /registers/:key/records/:id/follow',
      'GET /registers/:key/records/:id/comments', 'POST /registers/:key/records/:id/comments',
      // Contract 0.15.247 (0346): a reaction and a resolved flag on any comment.
      'PUT /comments/:id/reactions', 'DELETE /comments/:id/reactions', 'PUT /comments/:id/resolved', 'DELETE /comments/:id/resolved',
      // Contract 0.15.480 (0621): frozen plans and the variance report.
      'GET /plan-freezes', 'POST /plan-freezes', 'DELETE /plan-freezes/:id', 'GET /plan-freezes/:id/report', 'GET /tasks/:id/time-in-state',
      'GET /tasks/:id/blocked-by', 'GET /reports/time-in-state', 'GET /sites/:siteId/stage-times', 'GET /reports/stage-times', 'GET /reports/team-calendar',
      'GET /reports/site-compare', 'GET /reports/workload', 'GET /status-updates', 'GET /status-updates/region-health', 'POST /status-updates',
      'PATCH /status-updates/:id',
      // Contract 0.15.402 (0561): dashboard share links (apps/api: dashboard-shares.controller).
      'GET /dashboard/share-links', 'POST /dashboard/share-links', 'POST /dashboard/share-links/:id/revoke', 'GET /dashboard/shared/:token',
      // Contract 0.7.2: the main dashboard, Project Status and the weight sets (apps/api: dashboard; migration 0039).
      'GET /dashboard', 'GET /dashboard/export', 'GET /project-status', 'GET /project-status/snapshots', 'GET /settings/weight-sets',
      'POST /settings/weight-sets', 'GET /settings/weight-sets/:id', 'PUT /settings/weight-sets/:id', 'POST /settings/weight-sets/:id/preview', 'POST /settings/weight-sets/:id/publish',
      // Contract 0.11.0: dashboard follow-up of the owner answers (apps/api: dashboard; migration 0046). Manual Project Status values (Q118), delay periods (Q122).
      'GET /project-status/manual-items', 'POST /project-status/manual-items/:code/values', 'GET /tasks/:id/delay-periods', 'POST /tasks/:id/delay-periods', 'POST /tasks/:id/delay-periods/:periodId/void',
      // Contract 0.8.0: the document upload module (apps/api: documents; migration 0038). Slots, files, the Documents list, the bulk zip and the Document Library.
      'GET /tasks/:id/slots', 'POST /tasks/:id/slots', 'POST /tasks/:id/slots/suggest', 'POST /tasks/:id/slots/:slotId/files', 'DELETE /tasks/:id/slots/:slotId/files/:fileId',
      'GET /files/:id/download', 'GET /documents', 'POST /exports/zip', 'GET /exports/zip/:id/download', 'GET /jobs/:id',
      'GET /document-library', 'POST /document-library', 'GET /document-library/:id', 'PATCH /document-library/:id', 'POST /document-library/:id/publish',
      'GET /document-library/:id/versions', 'GET /document-library/:id/blank-form', 'POST /document-library/:id/blank-form',
      // Contract 0.9.1: the team / scope match of Procurement (apps/api: settings; migration 0043, Q97).
      'GET /settings/team-scope-match', 'PUT /settings/team-scope-match',
      // Contract 0.12.9: P4b contractors, contracts and the team / scope match (apps/api: contractors; migration 0061, Q110, Q142 to Q147, D145b).
      'GET /settings/contractor-rules', 'PUT /settings/contractor-rules', 'GET /settings/company-score', 'PUT /settings/company-score', 'GET /settings/company-score/custom-factors',
      'PUT /settings/company-score/custom-factors', 'POST /reports/company-score/freeze', 'GET /reports/company-score/history', 'GET /companies/:id/score/history', 'GET /reports/company-score',
      'GET /companies/:id/score', 'POST /companies/:id/score/adjustment', 'GET /reports/team-scope-mismatch', 'GET /reports/contractors-completeness',
      // Contract 0.15.84: the read-only GECOL / HLC counts (apps/api: contractors).
      'GET /reports/gecol-hlc-counts',
      // Contract 0.15.89: the contractor performance view and its thresholds (apps/api: contractors; migration 0180).
      'GET /reports/contractor-performance', 'GET /settings/contractor-performance', 'PUT /settings/contractor-performance',
      // Contract 0.15.269: the manual partial-credit entries of the progress editor (apps/api: settings; migration 0543).
      'GET /settings/partial-credit', 'PUT /settings/partial-credit',
      // Contract 0.15.242: the generic alert rules (apps/api: settings; migration 0342).
      'GET /settings/alert-rules', 'GET /settings/alert-rules/link-orphans', 'GET /settings/alert-rules/runs', 'GET /settings/alert-rules/:id/dry-run', 'GET /settings/alert-rules/:id/log',
      'POST /settings/alert-rules', 'PUT /settings/alert-rules/:id',
      // Contract 0.15.488 (0629): link triggers propose, never write.
      'GET /settings/link-triggers', 'POST /settings/link-triggers', 'PUT /settings/link-triggers/:id', 'POST /settings/link-triggers/:id/preview', 'GET /me/link-proposals',
      'POST /link-proposals/:id/apply', 'POST /link-proposals/:id/dismiss',
      // Contract 0.9.2: the self-service profile (apps/api: me, users; migration 0044). Details, email change request and its decision, password, two-factor self-service, enforced mark.
      'GET /me/profile', 'GET /me/sessions', 'POST /me/sessions/revoke-others', 'POST /me/sessions/:id/revoke', 'PATCH /me/profile',
      'GET /admin/document-search-index', 'PUT /admin/document-search-index/ocr-enabled', 'GET /me/push', 'GET /me/calendar-feed', 'POST /me/calendar-feed',
      'DELETE /me/calendar-feed', 'GET /me/calendar-feed/:file', 'POST /me/push/subscribe', 'POST /me/push/unsubscribe',
      // Contract 0.15.531: personal notification settings (apps/api: notifications; migration 0583).
      'GET /me/notification-prefs', 'PUT /me/notification-prefs', 'POST /me/notification-prefs/snooze', 'POST /me/notification-prefs/test', 'GET /me/notification-prefs/decisions',
      'GET /admin/notification-personal', 'PUT /admin/notification-personal', 'GET /admin/notification-escalation', 'PUT /admin/notification-escalation', 'GET /admin/web-push',
      'PATCH /me/preferences', 'POST /me/password', 'POST /me/email-change', 'DELETE /me/email-change', 'POST /me/two-factor/enrol/start',
      'POST /me/two-factor/enrol/confirm', 'POST /me/two-factor/disable', 'GET /email-change-requests', 'POST /email-change-requests/:id/decide', 'PUT /users/:id/two-factor/enforced',
      // Contract 0.10.0: the logs core (apps/api: logs; migration 0045). Audit Log, field changes, integrity, exports, security log, System Log, sessions, job runs, deployments, alerts, retention, activity report.
      'GET /audit-log', 'POST /audit-log/exports', 'GET /audit-log/exports/:id/download', 'GET /audit-log/field-changes', 'GET /audit-log/field-history',
      'GET /audit-log/integrity', 'GET /security-log', 'POST /security-log/exports', 'GET /security-log/exports/:id/download', 'GET /security-log/integrity',
      'GET /system-log', 'GET /sessions/active', 'POST /sessions/:id/revoke', 'POST /users/:id/sessions/revoke', 'GET /admin/sessions',
      'POST /admin/sessions/:id/end', 'GET /admin/job-runs', 'GET /admin/deployments', 'GET /admin/security-alerts', 'POST /admin/security-alerts/:id/ack',
      'GET /settings/log-retention', 'PUT /settings/log-retention', 'GET /settings/security-alerts', 'PUT /settings/security-alerts', 'GET /reports/activity',
      // Contract 0.12.3: logs, monitoring and the mail service (apps/api: logs, mail; migration 0055). Mail delivery, the integrity checks as jobs, the health check.
      'GET /admin/mail/status', 'POST /admin/mail/test', 'GET /admin/mail/outbox', 'POST /admin/mail/outbox/:id/retry', 'GET /admin/log-integrity/runs',
      'POST /admin/log-integrity/runs', 'GET /admin/log-integrity/runs/:id', 'GET /health',
      // Contract 0.15.300 (no migration; apps/api: security): the browser's Content-Security-Policy violation report (SEC-3). The browser posts it, the screens never do.
      'POST /csp-report',
      // Contract 0.11.1: the documents follow-up of Q130 to Q132 (apps/api: sites, documents, qc; migration 0047). The site's custom fields (near_airport),
      // document slots on register records, QC snags and the photos of their fix.
      'PATCH /sites/:id', 'GET /registers/:key/records/:id/slots', 'POST /registers/:key/records/:id/slots', 'POST /registers/:key/records/:id/slots/:slotId/files', 'DELETE /registers/:key/records/:id/slots/:slotId/files/:fileId',
      'GET /snag-types', 'POST /snag-types', 'PATCH /snag-types/:id', 'GET /sites/:id/snags', 'POST /sites/:id/snags',
      'GET /snags/:id', 'PATCH /snags/:id', 'POST /snags/:id/photos', 'DELETE /snags/:id/photos/:photoId', 'POST /snags/:id/submit',
      'POST /snags/:id/review', 'POST /snags/:id/approve', 'POST /snags/:id/reject',
      // Contract 0.12.0 (P1): scenario applicability, scope exceptions, the gate history, the scenario rules and the SLA sheet columns (apps/api: scenario; migration 0052).
      'GET /sites/:id/applicability', 'POST /sites/:id/applicability/apply', 'POST /sites/:id/scope-exceptions', 'POST /sites/:id/scope-exceptions/:exceptionId/revoke', 'GET /sites/:id/gate-events',
      'GET /settings/scope-flags', 'PUT /settings/scope-flags', 'GET /settings/scenario-rules', 'PUT /settings/scenario-rules', 'GET /settings/sla-master-columns',
      // Contract 0.12.1: work package P7 (apps/api: warehouse; migration 0053). The TE dispatch of the sites (D6), the region WL vendors (D58), the owner data still
      // missing (Q107) and the numbering service (Q106).
      'GET /warehouse/dispatch-status', 'GET /warehouse/materials-flow', 'GET /warehouse/dispatch-status/:id', 'GET /warehouse/pac-settings', 'PUT /warehouse/pac-settings',
      'GET /warehouse/region-vendors', 'PUT /warehouse/region-vendors/:id', 'GET /warehouse/items/:id/suppliers', 'PUT /warehouse/items/:id/suppliers/:pid', 'GET /warehouse/reorder-limits',
      'PUT /warehouse/reorder-limits/:id', 'GET /warehouse/rma', 'GET /warehouse/rma/suppliers', 'GET /warehouse/rma/prefill', 'POST /warehouse/rma',
      'POST /warehouse/rma/:id/status', 'GET /warehouse/config-gaps',
      // Contract 0.13.1 (follow-up B, Q270, migration 0067): the quarantine exit documents.
      'POST /warehouse/quarantine-exits',
      // FR-8 (migration 1097): the scheduler registry (Logs > Job runs) and the settings registry.
      'GET /settings/job-registry', 'PUT /settings/job-registry', 'GET /settings/registry', 'GET /number-sequences', 'POST /number-sequences',
      'PATCH /number-sequences/:id',
      // Contract 0.12.4: work package P6 (apps/api: qc; migration 0056). Pending evidence of a snag photo (Q232), the severity catalogue (Q233),
      // the documents and QC settings (Q229, Q232, Q195).
      'POST /snags/:id/photos/:photoId/evidence', 'GET /snag-severities', 'PUT /snag-severities', 'GET /settings/documents-qc', 'PUT /settings/documents-qc',
      // Contract 0.12.5 (P5, migration 0057): the list catalogue (Q104) and the conversion of the old text of a meeting (Q111)
      'GET /list-catalogues', 'POST /list-catalogues', 'GET /list-catalogues/:code', 'PATCH /list-catalogues/:code', 'POST /list-catalogues/:code/values',
      'PATCH /list-catalogues/:code/values/:valueId', 'DELETE /list-catalogues/:code/values/:valueId', 'GET /registers/:key/records/:id/legacy-conversion', 'POST /registers/:key/records/:id/legacy-conversion',
      // Contract 0.12.6 (P8, migration 0058): the code mailed to a new email address, the phone change request and its decision (apps/api: me).
      'POST /me/email-change/verify', 'POST /me/email-change/resend', 'POST /me/phone-change', 'DELETE /me/phone-change', 'GET /phone-change-requests',
      'POST /phone-change-requests/:id/decide',
      // Contract 0.12.10: P4a (apps/api: sites; migration 0062). Q225: a change to a site field that requires approval opens Change Control drafts.
      'POST /sites/:id/change-proposals',
      // Contract 0.12.12 (P10): saved views on the server and the caller's drafts (apps/api: views; migration 0065).
      'GET /saved-views', 'POST /saved-views', 'POST /saved-views/import', 'GET /saved-views/filter-fields', 'GET /saved-views/filter-fields/:field/values',
      'GET /saved-views/:id', 'PATCH /saved-views/:id', 'POST /saved-views/:id/deactivate', 'POST /saved-views/:id/restore', 'POST /saved-views/:id/transfer',
      'GET /saved-views/:id/versions',
      // Contract 0.15.246 (item 17, migration 0345): the soft "… is editing this record" notice.
      'POST /presence/editing', 'POST /presence/editing/stop', 'GET /presence/editing',
      // Contract 0.15.585 (0717): per-user dashboard widgets (own card order, hidden cards, layout templates).
      'GET /me/dashboard-layout', 'PUT /me/dashboard-layout/:tab', 'DELETE /me/dashboard-layout/:tab', 'GET /me/dashboard-templates', 'POST /me/dashboard-templates',
      'POST /me/dashboard-templates/:id/apply', 'DELETE /me/dashboard-templates/:id',
      // Contract 0.15.245 (0344): pin a saved view as a personal card on the home dashboard.
      'GET /me/home-pins', 'POST /saved-views/:id/pin', 'POST /saved-views/:id/unpin',
      // Contract 0.15.582 (0655): the default saved view per screen.
      'GET /me/default-views', 'POST /saved-views/:id/set-default', 'POST /saved-views/:id/clear-default',
      // Contract 0.15.620 (0740): personal coloured labels on records.
      'GET /labels', 'POST /labels', 'GET /labels/links', 'PATCH /labels/:id', 'POST /labels/:id/archive',
      'POST /labels/:id/assign', 'POST /labels/:id/unassign',
      // Contract 0.15.621 (0741): personal record templates.
      'GET /record-templates', 'POST /record-templates', 'POST /record-templates/:id/archive', 'GET /me/drafts', 'GET /me/drafts/:key',
      'PUT /me/drafts/:key', 'DELETE /me/drafts/:key',
      // Contract 0.13.2 (follow-up group C, migration 0068): a System Admin cancels an approved Quality snag record entered by mistake (Q267).
      'POST /registers/quality/records/:id/cancel-snag',
      // Contract 0.14.0 (site creation, migration 0070, Q460; apps/api: sites): POST /sites creates a site draft, /site-drafts/* is its life. The template download, the
      // upload and the batch review use the paths of 0.7.0 above (no endpoint was added for them).
      'POST /sites', 'GET /site-drafts', 'GET /site-drafts/:id', 'PATCH /site-drafts/:id', 'DELETE /site-drafts/:id',
      'POST /site-drafts/:id/submit', 'POST /site-drafts/:id/decide',
      // Contract 0.14.2 (settings screens, migration 0072; apps/api: calendar, settings): the official calendar confirmation (Q440) and the mail notification kinds (Q441).
      'GET /settings/calendar-confirmation', 'PUT /settings/calendar-confirmation', 'GET /settings/calendar/reminder-days', 'PUT /settings/calendar/reminder-days', 'GET /settings/mail-policy',
      'PUT /settings/mail-policy',
      // Contract 0.15.660: project start checklist
      'GET /settings/start-checklist', 'GET /settings/mail-notification-kinds', 'PUT /settings/mail-notification-kinds',
      // Contract 0.14.3 (Q462, migration 0073; apps/api: settings): the one-time historical-load document waiver. The "historical load" option of the batch screens uses the
      // paths of 0.7.0 and 0.12.8 above (no endpoint was added for it); the badge reads the task fields.
      'GET /settings/historical-waiver', 'PUT /settings/historical-waiver',
      // Contract 0.14.5 (apps/api: dashboard, site-map.service): the site map of the dashboard (OV-12, SC-10). `GET /sites?coordinates=` and the tower fields of the site use
      // the paths above.
      'GET /dashboard/site-map',
      // Contract 0.15.803: the activity heat calendar of the dashboard (item 9).
      'GET /dashboard/activity-calendar',
      // Contract 0.15.804: the sparklines of the dashboard (item 10).
      'GET /dashboard/sparklines',
      // Contract 0.15.1070: the alerts strip of the dashboard (FINAL-D3).
      'GET /dashboard/alerts-strip',
      // Contract 0.14.6 (migration 0075; apps/api: settings): the background threshold of batches (imports.async_rows) in Settings, Imports.
      'GET /settings/imports', 'PUT /settings/imports', 'GET /settings/duplicate-rows', 'PUT /settings/duplicate-rows',
      // Contract 0.15.322 (migration 0492; apps/api: settings): the upload policy of the imports (D49 part 3).
      'GET /settings/imports/upload-policy', 'PUT /settings/imports/upload-policy',
      // Contract 0.15.931 (migration 0931; apps/api: settings): the match engine thresholds of the data intake and a test of written names.
      'GET /settings/imports/match', 'PUT /settings/imports/match', 'POST /settings/imports/match/test', 'GET /settings/template-change-notice', 'PUT /settings/template-change-notice',
      // Contract 0.15.1 (migration 0081; apps/api: settings): the shared layout of the side menu.
      'GET /settings/nav-layout', 'PUT /settings/nav-layout',
      // Contract 0.15.41 (migration 0130; apps/api: settings): the organization default UI design (Settings, Identity & themes).
      'GET /settings/identity', 'PUT /settings/identity',
      // Contract 0.15.97 (migration 0197; apps/api: settings): the sign-in page settings and its public read (Settings, Screens, Login page).
      'GET /settings/login-page', 'PUT /settings/login-page',
      // Contract 0.15.312 (migration 0402; apps/api: settings): the operational limits (Settings, Security, Limits).
      'GET /settings/ops-limits', 'PUT /settings/ops-limits', 'GET /settings/file-limits', 'PUT /settings/file-limits', 'GET /settings/system-values/:group',
      'PUT /settings/system-values/:group', 'GET /settings/schedules', 'PUT /settings/schedules', 'POST /settings/schedules/run-now', 'GET /settings/training-mode',
      'PUT /settings/training-mode', 'GET /settings/login-page/public', 'GET /settings/login-page/background/:slot', 'PUT /settings/login-page/background/:slot', 'PATCH /settings/login-page/background/:slot',
      // Contract 0.15.595 (migration 0666; apps/api: capacity): resource capacity planning (settings and the weekly plan).
      'GET /settings/capacity-plan', 'PUT /settings/capacity-plan', 'GET /capacity/plan',
      // Contract 0.15.292: the media gallery (apps/api: media; migration 0396).
      // Contract 0.15.535 (migration 0473; apps/api: photo slots of the Daily Plan and Status Updates).
      'GET /photo-slots/daily-plan', 'POST /photo-slots/daily-plan/files', 'DELETE /photo-slots/daily-plan/:id/files/:fid', 'GET /photo-slots/status-update', 'POST /photo-slots/status-update/files',
      'DELETE /photo-slots/status-update/:id/files/:fid',
      // Contract 0.15.538 (migration 0476): the Data quality report and its settings.
      'GET /settings/data-quality', 'PUT /settings/data-quality', 'GET /reports/data-quality', 'GET /media/settings', 'PUT /media/settings',
      'GET /media/items', 'GET /media/facets', 'GET /media/items/:kind/:id/thumbnail', 'GET /media/geo/settings', 'PUT /media/geo/settings',
      'GET /media/geo/status', 'POST /media/geo/scan',
      // Contract 0.15.531: export of a selection from the gallery (apps/api: media; migration 0471).
      'POST /media/exports', 'GET /media/exports/:id', 'GET /media/exports/:id/download',
      // Contract 0.15.190 (migration 0290; apps/api: settings): the admin lock keys (Settings, Security, Lock keys).
      'GET /settings/dashboard-target-policy', 'PUT /settings/dashboard-target-policy', 'GET /settings/security-locks', 'PUT /settings/security-locks', 'GET /settings/access-explanation',
      'GET /settings/access-review', 'GET /settings/view-log-settings', 'PUT /settings/view-log-settings', 'GET /settings/view-log', 'GET /settings/security-pages-access',
      'GET /settings/security-role-access', 'PUT /settings/security-role-access',
      // Contract 0.15.193 (migration 0293; apps/api: security): the download lock categories (Settings, Security, Lock keys).
      'GET /settings/download-locks', 'PUT /settings/download-locks',
      // Contract 0.15.731 (migration 0890; apps/api: security): personal API tokens (Settings, Security, API tokens).
      'GET /settings/api-tokens', 'PUT /settings/api-tokens', 'GET /me/api-tokens', 'POST /me/api-tokens', 'POST /me/api-tokens/:id/revoke',
      // Contract 0.15.191 (migration 0291; apps/api: security): support access (Settings, Security, Support access).
      'GET /settings/support-access', 'PUT /settings/support-access', 'GET /support-access', 'POST /support-access', 'POST /support-access/revoke-all',
      'POST /support-access/:id/revoke',
      // Contract 0.15.730 (migration 0872; apps/api: security): guest access (Settings, Security, Guest access).
      'GET /settings/guest-access', 'PUT /settings/guest-access', 'GET /guests', 'POST /guests', 'POST /guests/:user_id/expiry',
      'POST /guests/:user_id/end',
      // Contract 0.15.192 (migration 0292; apps/api: security): the new-device email code (Settings, Security, New-device code).
      'GET /settings/new-device-code', 'PUT /settings/new-device-code', 'POST /settings/new-device-code/bypass',
      // Contract 0.15.194 (migration 0294): the passkey setting, the own passkeys and the admin recovery.
      'GET /settings/passkeys', 'PUT /settings/passkeys', 'GET /me/passkeys', 'POST /me/passkeys/register/options', 'POST /me/passkeys/register/verify',
      'DELETE /me/passkeys/:id', 'POST /users/:id/passkeys/revoke', 'PUT /settings/identity/logo', 'PATCH /settings/identity/logo', 'PATCH /settings/identity/logo/display',
      'GET /ui/public/identity', 'GET /ui/public/logo/:purpose', 'GET /ui/assets/:key', 'GET /settings/dashboard-finance-readers', 'PUT /settings/dashboard-finance-readers',
      // Contract 0.15.4 (migration 0085; apps/api: sites, master-import, templates): the per-site workflow locks (one site, many sites) and the status of the sites of
      // an import (missing data per site). The new site fields ride on the paths above.
      'POST /sites/workflow-locks', 'PUT /sites/:id/workflow-locks', 'GET /master-import/runs/:id/sites', 'GET /import-batches/:id/sites',
      // Owner report 2026-11-16: these routes are served by the API (workflow editor, register columns and fields, calendar and holidays, SLA rule sets,
      // settings, Site Master, global search, admin edits, user purge) but were missing here, so the hybrid build still answered them with sample data.
      'GET /settings/calendars', 'GET /settings/holidays', 'POST /settings/holidays', 'PATCH /settings/holidays/:id', 'DELETE /settings/holidays/:id',
      'POST /settings/holidays/:id/confirm', 'PUT /settings/weekend-days', 'POST /tasks/:task_id/delay-periods/:period_id/decision', 'GET /tasks/:task_id/checklist',
      // Contract 0.15.1452: time tracking (ENG-12)
      'GET /time/week', 'PUT /time/entries', 'POST /time/week/submit', 'POST /time/week/decide', 'GET /time/team',
      'POST /time/timer/start', 'POST /time/timer/stop', 'POST /tasks/:task_id/checklist', 'PATCH /tasks/:task_id/checklist/:item_id', 'DELETE /tasks/:task_id/checklist/:item_id',
      'DELETE /matrix/cells/:id', 'PUT /registers/hlc/records/:id/purchase-requests', 'GET /registers/dismantle/order-options', 'GET /registers/dismantle/rn-options', 'GET /registers/warehouse/order-options',
      'GET /registers/car_dispatcher/order-options', 'GET /registers/financial_advances/order-options', 'GET /registers/issues/order-options', 'GET /registers/change_control/order-options', 'GET /registers/quality/order-options',
      'GET /registers/financial_advances/advance-options', 'GET /registers/site-relations/:site_id', 'GET /registers/site-linked/:site_id', 'GET /registers/links/orphans', 'GET /registers/:key/links',
      'GET /registers/:key/link-suggest/:field', 'GET /registers/:key/link-options/:field', 'GET /registers/:key/save-warnings', 'GET /registers/invoices/order-options', 'GET /registers/invoices/supplier-options',
      'GET /settings/register-rules', 'PUT /settings/register-rules/:key',
      // Contract 0.15.646 (migration 0770, automation item 4): the task source rules of the registers.
      'GET /settings/task-source-rules', 'PUT /settings/task-source-rules', 'GET /settings/register-links', 'PUT /settings/register-links', 'GET /settings/link-fills',
      'PUT /settings/link-fills', 'GET /settings/register-state', 'PUT /settings/register-state/:key', 'GET /registers/issues/risk-options', 'GET /registers/risks/:entity_id/issues',
      'GET /registers/procurement/:entity_id/receipts', 'GET /registers/:key/:entity_id/related', 'GET /entities/:kind/:id/related', 'GET /registers/contractor-companies', 'POST /registers/hlc/legacy-migration',
      'GET /registers/:key/fields', 'POST /registers/:key/fields', 'PUT /registers/:key/fields-order', 'GET /registers/:key/fields/:code/impact', 'PATCH /registers/:key/fields/:code',
      'PUT /registers/:key/fields/:code/default', 'PUT /registers/:key/fields/:code/show-if', 'PUT /registers/:key/fields/:code/logic', 'PUT /registers/:key/fields/:code/prefill-from-last', 'DELETE /registers/:key/fields/:code',
      'POST /registers/:key/sections', 'PATCH /registers/:key/sections/:id', 'DELETE /registers/:key/sections/:id', 'PATCH /registers/:key', 'POST /registers/:key/records/:id/transfer',
      'POST /registers/:key/records/:id/lock', 'DELETE /registers/:key/records/:id/lock', 'POST /registers/:key/columns/:field/lock', 'DELETE /registers/:key/columns/:field/lock', 'GET /search',
      'POST /search/site-ids', 'GET /settings/site-merge/preview', 'POST /settings/site-merge', 'GET /settings/gecol-order-warnings', 'PUT /settings/gecol-order-warnings',
      'GET /settings/derive-rules', 'PUT /settings/derive-rules', 'GET /settings/structural-freeze', 'PUT /settings/structural-freeze', 'POST /settings/structural-freeze/lift',
      'GET /site-master/sections', 'GET /site-master/:menu/rows', 'PATCH /site-master/columns/:ord/sections',
      // Workflow Studio S2 (contract 0.15.43): the Site Master column admin
      'GET /site-master/columns', 'POST /site-master/columns', 'GET /site-master/columns/:ord', 'PATCH /site-master/columns/:ord', 'DELETE /site-master/columns/:ord',
      'POST /site-master/columns/:ord/type-preview', 'POST /site-master/columns/:ord/deactivate', 'POST /site-master/columns/:ord/reactivate', 'GET /custom-fields', 'GET /custom-fields/:id',
      'POST /custom-fields', 'PATCH /custom-fields/:id', 'GET /site-master/sites/:siteId/sources', 'POST /sites/:id/admin-edits', 'GET /sites/:id/admin-edits',
      'GET /settings/sla-rules',
      // Contract 0.15.85: the SLA status of every task and the explicit "no SLA" choice.
      'GET /settings/sla-tasks', 'PUT /settings/sla-tasks/:task_code/no-sla', 'GET /issues/stopped-rows', 'GET /settings/issue-task-map', 'PUT /settings/issue-task-map/:task_code',
      'GET /settings/sla-rule-sets', 'POST /settings/sla-rule-sets', 'GET /settings/sla-rule-sets/:id', 'PATCH /settings/sla-rule-sets/:id', 'POST /settings/sla-rule-sets/:id/preview',
      'POST /settings/sla-rule-sets/:id/publish', 'POST /users/:id/purge', 'GET /workflow/versions', 'POST /workflow/versions', 'GET /workflow/versions/:version',
      'GET /dashboard/warehouse-stock', 'PUT /workflow/versions/:version', 'PUT /workflow/versions/:version/lock-mode', 'POST /workflow/versions/:version/remove', 'GET /workflow/version-archive',
      'POST /workflow/version-archive/:id/restore', 'POST /workflow/versions/:version/delete', 'POST /workflow/versions/:version/discard', 'POST /workflow/versions/:version/migrations', 'POST /workflow/site-migrations/:id/revert',
      'POST /workflow/versions/:version/publish', 'POST /workflow/versions/:version/tasks', 'POST /workflow/versions/:version/tasks/insert-preview', 'POST /workflow/versions/:version/tasks/insert', 'GET /workflow/versions/:version/sla-weight',
      'GET /workflow/versions/:version/weight-totals', 'PUT /workflow/versions/:version/tasks/:task/sla-rule', 'POST /workflow/versions/:version/tasks/:task/sla-rules/:rule/remove',
      // Contract 0.15.269: estimated man-days and planned duration of a task in a draft (migration 0542).
      'PUT /workflow/versions/:version/tasks/:task/estimate', 'PUT /workflow/versions/:version/tasks/:task/weight', 'PUT /workflow/versions/:version/tasks/:task/closing', 'PUT /workflow/versions/:version/tasks/:task/successors', 'PATCH /workflow/versions/:version/tasks/:task',
      'PUT /workflow/versions/:version/tasks/:task/predecessors', 'PUT /workflow/versions/:version/milestones/:code/task-order', 'PATCH /workflow/versions/:version/milestones/:code', 'PATCH /workflow/versions/:version/gates/:code', 'POST /workflow/versions/:version/migration-preview',
      'GET /workflow/site-migrations', 'GET /settings/task-definitions',
      // Contract 0.15.32 (F5, migration 0118; apps/api: kanban): the sites board, the tasks board (read only) and the WIP limits of the sites board.
      'GET /boards/sites', 'GET /boards/tasks', 'GET /settings/kanban-wip', 'PUT /settings/kanban-wip',
      // P0 of the 2026-11-17 audit: routes of controllers declared with double quotes or an empty @Controller(), which the first coverage test missed
      // (warehouse, as-built items, My Work, dashboard extras and settings, documents grid, fleet actions, invitations, admin overrides).
      'GET /settings/dashboard', 'PUT /settings/dashboard', 'GET /settings/dashboard/snapshot-schedule', 'PUT /settings/dashboard/snapshot-schedule', 'GET /settings/dashboard/tab-activities',
      'PUT /settings/dashboard/tab-activities', 'GET /settings/dashboard/progress-rag', 'PUT /settings/dashboard/progress-rag', 'GET /settings/integrations/outbound', 'PUT /settings/integrations/outbound/enabled',
      'POST /settings/integrations/outbound/destinations', 'PUT /settings/integrations/outbound/destinations/:id', 'POST /settings/integrations/outbound/destinations/:id/archive', 'GET /settings/integrations/outbound/deliveries', 'GET /settings/dashboard/forecast-window',
      'PUT /settings/dashboard/forecast-window', 'GET /settings/warranty-default-months', 'PUT /settings/warranty-default-months', 'GET /settings/weather', 'PUT /settings/weather',
      'GET /weather/forecast', 'GET /warranty-dlp/default-months', 'GET /settings/dashboard/curve-source', 'PUT /settings/dashboard/curve-source', 'GET /dashboard/progress-curve',
      'GET /settings/dashboard/forecast-method', 'PUT /settings/dashboard/forecast-method', 'GET /settings/dashboard/health-bands', 'PUT /settings/dashboard/health-bands', 'GET /dashboard/flow',
      'GET /settings/dashboard/flow', 'PUT /settings/dashboard/flow', 'GET /settings/change-log', 'GET /settings/goals', 'PUT /settings/goals',
      'GET /goals/progress', 'GET /settings/pm-schedules', 'PUT /settings/pm-schedules', 'POST /pm-schedules/:id/generate', 'GET /dashboard/extras',
      // Contract 0.15.106 (apps/api: dashboard-ops): the operations sections after F13, first the procurement and materials card.
      'GET /dashboard/issues-trend', 'GET /dashboard/on-air-board', 'GET /dashboard/ops',
      // Contract 0.15.594 (migration 0886): custom metric widgets of the dashboard.
      'GET /settings/dashboard/custom-widgets', 'PUT /settings/dashboard/custom-widgets', 'GET /dashboard/custom-widgets/:code', 'PUT /dashboard/pipeline-variant', 'POST /project-status/manual-items/:item_code/plan',
      'GET /documents/grid', 'GET /documents/grid/view', 'PUT /documents/grid/view', 'POST /sites/:site_id/document-overrides', 'POST /document-overrides/:override_id/revert',
      'POST /files/:file_id/move', 'POST /document-library/:doc_type_id/delete', 'GET /registers/:key/records/:id/time-in-state', 'GET /reports/state-durations', 'GET /users/invitations',
      'POST /users/invitations', 'POST /users/invitations/:id/resend', 'POST /users/invitations/:id/revoke', 'GET /invitations/:token', 'POST /invitations/:token/accept',
      'POST /registers/car_dispatcher/records/:id/extend', 'POST /registers/financial_advances/records/:id/top-up', 'GET /fleet/availability',
      // Contract 0.15.803 (migration 0824; apps/api: fleet.controller): field trip requests - open items, status dot, open and escalate.
      'POST /field-trips', 'GET /field-trips/open', 'GET /field-trips/status', 'POST /field-trips/escalate', 'GET /registers/procurement/records/:id/readiness',
      'POST /list-catalogues/:code/values/import', 'GET /entity-locks', 'POST /entity-locks/columns/:x/:x', 'DELETE /entity-locks/columns/:x/:x', 'POST /entity-locks/:x/:x',
      'DELETE /entity-locks/:x/:x', 'GET /warehouse/item-columns', 'POST /warehouse/item-columns', 'PATCH /warehouse/item-columns/:code', 'GET /warehouse/items',
      'POST /warehouse/items', 'GET /warehouse/items/:id', 'PATCH /warehouse/items/:id', 'DELETE /warehouse/items/:id', 'GET /warehouse/stock',
      'GET /warehouse/gate-log', 'POST /warehouse/gate-log', 'GET /warehouse/demand', 'GET /warehouse/movements', 'POST /warehouse/movements',
      'GET /warehouse/movements/:id', 'POST /warehouse/movements/:id/cancel', 'GET /as-built/items', 'POST /as-built/items', 'GET /as-built/items/:id',
      'PATCH /as-built/items/:id', 'POST /tasks/:id/overrides', 'POST /overrides/:override_id/revert', 'GET /me/tasks', 'GET /me/menu-counts',
      'GET /saved-views', 'POST /saved-views', 'POST /saved-views/import', 'GET /saved-views/filter-fields', 'GET /saved-views/filter-fields/:field/values', 'GET /saved-views/:id', 'PATCH /saved-views/:id', 'POST /saved-views/:id/deactivate', 'POST /saved-views/:id/restore', 'POST /saved-views/:id/transfer', 'GET /saved-views/:id/versions', 'POST /presence/editing', 'POST /presence/editing/stop', 'GET /presence/editing', 'GET /me/dashboard-layout', 'PUT /me/dashboard-layout/:tab', 'DELETE /me/dashboard-layout/:tab', 'GET /me/dashboard-templates', 'POST /me/dashboard-templates', 'POST /me/dashboard-templates/:id/apply', 'DELETE /me/dashboard-templates/:id', 'GET /me/home-pins', 'POST /saved-views/:id/pin', 'POST /saved-views/:id/unpin', 'GET /me/default-views', 'POST /saved-views/:id/set-default', 'POST /saved-views/:id/clear-default', 'GET /labels', 'POST /labels', 'GET /labels/links', 'PATCH /labels/:id', 'POST /labels/:id/archive', 'POST /labels/:id/assign', 'POST /labels/:id/unassign', 'GET /record-templates', 'POST /record-templates', 'POST /record-templates/:id/archive', 'GET /me/drafts', 'GET /me/drafts/:key', 'PUT /me/drafts/:key', 'DELETE /me/drafts/:key', 'POST /registers/quality/records/:id/cancel-snag', 'POST /sites', 'GET /site-drafts', 'GET /site-drafts/:id', 'PATCH /site-drafts/:id', 'DELETE /site-drafts/:id', 'POST /site-drafts/:id/submit', 'POST /site-drafts/:id/decide', 'GET /settings/calendar-confirmation', 'PUT /settings/calendar-confirmation', 'GET /settings/calendar/reminder-days', 'PUT /settings/calendar/reminder-days', 'GET /settings/mail-policy', 'PUT /settings/mail-policy', 'GET /settings/start-checklist', 'GET /settings/mail-notification-kinds', 'PUT /settings/mail-notification-kinds', 'GET /settings/historical-waiver', 'PUT /settings/historical-waiver', 'GET /dashboard/site-map', 'GET /dashboard/activity-calendar', 'GET /dashboard/sparklines', 'GET /dashboard/alerts-strip', 'GET /settings/imports', 'PUT /settings/imports', 'GET /settings/duplicate-rows', 'PUT /settings/duplicate-rows', 'GET /settings/imports/upload-policy', 'PUT /settings/imports/upload-policy', 'GET /settings/imports/match', 'PUT /settings/imports/match', 'POST /settings/imports/match/test', 'GET /settings/template-change-notice', 'PUT /settings/template-change-notice', 'GET /settings/nav-layout', 'PUT /settings/nav-layout', 'GET /settings/identity', 'PUT /settings/identity', 'GET /settings/login-page', 'PUT /settings/login-page', 'GET /settings/ops-limits', 'PUT /settings/ops-limits', 'GET /settings/file-limits', 'PUT /settings/file-limits', 'GET /settings/schedules', 'PUT /settings/schedules', 'POST /settings/schedules/run-now', 'GET /settings/training-mode', 'PUT /settings/training-mode', 'GET /settings/login-page/public', 'GET /settings/login-page/background/:slot', 'PUT /settings/login-page/background/:slot', 'PATCH /settings/login-page/background/:slot', 'GET /settings/capacity-plan', 'PUT /settings/capacity-plan', 'GET /capacity/plan', 'GET /photo-slots/daily-plan', 'POST /photo-slots/daily-plan/files', 'DELETE /photo-slots/daily-plan/:id/files/:fid', 'GET /photo-slots/status-update', 'POST /photo-slots/status-update/files', 'DELETE /photo-slots/status-update/:id/files/:fid', 'GET /settings/data-quality', 'PUT /settings/data-quality', 'GET /reports/data-quality', 'GET /media/settings', 'PUT /media/settings', 'GET /media/items', 'GET /media/facets', 'GET /media/items/:kind/:id/thumbnail', 'GET /media/geo/settings', 'PUT /media/geo/settings', 'GET /media/geo/status', 'POST /media/geo/scan', 'POST /media/exports', 'GET /media/exports/:id', 'GET /media/exports/:id/download', 'GET /settings/dashboard-target-policy', 'PUT /settings/dashboard-target-policy', 'GET /settings/security-locks', 'PUT /settings/security-locks', 'GET /settings/access-explanation', 'GET /settings/access-review', 'GET /settings/view-log-settings', 'PUT /settings/view-log-settings', 'GET /settings/view-log', 'GET /settings/security-pages-access', 'GET /settings/security-role-access', 'PUT /settings/security-role-access', 'GET /settings/download-locks', 'PUT /settings/download-locks', 'GET /settings/api-tokens', 'PUT /settings/api-tokens', 'GET /me/api-tokens', 'POST /me/api-tokens', 'POST /me/api-tokens/:id/revoke', 'GET /settings/support-access', 'PUT /settings/support-access', 'GET /support-access', 'POST /support-access', 'POST /support-access/revoke-all', 'POST /support-access/:id/revoke', 'GET /settings/guest-access', 'PUT /settings/guest-access', 'GET /guests', 'POST /guests', 'POST /guests/:user_id/expiry', 'POST /guests/:user_id/end', 'GET /settings/new-device-code', 'PUT /settings/new-device-code', 'POST /settings/new-device-code/bypass', 'GET /settings/passkeys', 'PUT /settings/passkeys', 'GET /me/passkeys', 'POST /me/passkeys/register/options', 'POST /me/passkeys/register/verify', 'DELETE /me/passkeys/:id', 'POST /users/:id/passkeys/revoke', 'PUT /settings/identity/logo', 'PATCH /settings/identity/logo', 'PATCH /settings/identity/logo/display', 'GET /ui/public/identity', 'GET /ui/public/logo/:purpose', 'GET /ui/assets/:key', 'GET /settings/dashboard-finance-readers', 'PUT /settings/dashboard-finance-readers', 'POST /sites/workflow-locks', 'PUT /sites/:id/workflow-locks', 'GET /master-import/runs/:id/sites', 'GET /import-batches/:id/sites', 'GET /settings/calendars', 'GET /settings/holidays', 'POST /settings/holidays', 'PATCH /settings/holidays/:id', 'DELETE /settings/holidays/:id', 'POST /settings/holidays/:id/confirm', 'PUT /settings/weekend-days', 'POST /tasks/:task_id/delay-periods/:period_id/decision', 'GET /tasks/:task_id/checklist', 'POST /tasks/:task_id/checklist', 'PATCH /tasks/:task_id/checklist/:item_id', 'DELETE /tasks/:task_id/checklist/:item_id', 'DELETE /matrix/cells/:id', 'PUT /registers/hlc/records/:id/purchase-requests', 'GET /registers/dismantle/order-options', 'GET /registers/dismantle/rn-options', 'GET /registers/warehouse/order-options', 'GET /registers/car_dispatcher/order-options', 'GET /registers/financial_advances/order-options', 'GET /registers/issues/order-options', 'GET /registers/change_control/order-options', 'GET /registers/quality/order-options', 'GET /registers/financial_advances/advance-options', 'GET /registers/site-relations/:site_id', 'GET /registers/site-linked/:site_id', 'GET /registers/links/orphans', 'GET /registers/:key/links', 'GET /registers/:key/link-suggest/:field', 'GET /registers/:key/link-options/:field', 'GET /registers/:key/save-warnings', 'GET /registers/invoices/order-options', 'GET /registers/invoices/supplier-options', 'GET /settings/register-rules', 'PUT /settings/register-rules/:key', 'GET /settings/task-source-rules', 'PUT /settings/task-source-rules', 'GET /settings/register-links', 'PUT /settings/register-links', 'GET /settings/link-fills', 'PUT /settings/link-fills', 'GET /settings/register-state', 'PUT /settings/register-state/:key', 'GET /registers/issues/risk-options', 'GET /registers/risks/:entity_id/issues', 'GET /registers/procurement/:entity_id/receipts', 'GET /registers/:key/:entity_id/related', 'GET /entities/:kind/:id/related', 'GET /registers/contractor-companies', 'POST /registers/hlc/legacy-migration', 'GET /registers/:key/fields', 'POST /registers/:key/fields', 'PUT /registers/:key/fields-order', 'GET /registers/:key/fields/:code/impact', 'PATCH /registers/:key/fields/:code', 'PUT /registers/:key/fields/:code/default', 'PUT /registers/:key/fields/:code/show-if', 'PUT /registers/:key/fields/:code/logic', 'PUT /registers/:key/fields/:code/rules', 'PUT /registers/:key/fields/:code/prefill-from-last', 'DELETE /registers/:key/fields/:code', 'POST /registers/:key/sections', 'PATCH /registers/:key/sections/:id', 'DELETE /registers/:key/sections/:id', 'PATCH /registers/:key', 'POST /registers/:key/records/:id/transfer', 'POST /registers/:key/records/:id/lock', 'DELETE /registers/:key/records/:id/lock', 'POST /registers/:key/columns/:field/lock', 'DELETE /registers/:key/columns/:field/lock', 'GET /search', 'POST /search/site-ids', 'GET /settings/site-merge/preview', 'POST /settings/site-merge', 'GET /settings/gecol-order-warnings', 'PUT /settings/gecol-order-warnings', 'GET /settings/derive-rules', 'PUT /settings/derive-rules', 'GET /settings/structural-freeze', 'PUT /settings/structural-freeze', 'POST /settings/structural-freeze/lift', 'GET /site-master/sections', 'GET /site-master/:menu/rows', 'PATCH /site-master/columns/:ord/sections', 'GET /site-master/columns', 'POST /site-master/columns', 'GET /site-master/columns/:ord', 'PATCH /site-master/columns/:ord', 'DELETE /site-master/columns/:ord', 'POST /site-master/columns/:ord/type-preview', 'POST /site-master/columns/:ord/deactivate', 'POST /site-master/columns/:ord/reactivate', 'GET /custom-fields', 'GET /custom-fields/:id', 'POST /custom-fields', 'PATCH /custom-fields/:id', 'GET /site-master/sites/:siteId/sources', 'POST /sites/:id/admin-edits', 'GET /sites/:id/admin-edits', 'GET /settings/sla-rules', 'GET /settings/sla-tasks', 'PUT /settings/sla-tasks/:task_code/no-sla', 'GET /issues/stopped-rows', 'GET /settings/issue-task-map', 'PUT /settings/issue-task-map/:task_code', 'GET /settings/sla-rule-sets', 'POST /settings/sla-rule-sets', 'GET /settings/sla-rule-sets/:id', 'PATCH /settings/sla-rule-sets/:id', 'POST /settings/sla-rule-sets/:id/preview', 'POST /settings/sla-rule-sets/:id/publish', 'POST /users/:id/purge', 'GET /workflow/versions', 'POST /workflow/versions', 'GET /workflow/versions/:version', 'GET /dashboard/warehouse-stock', 'PUT /workflow/versions/:version', 'PUT /workflow/versions/:version/lock-mode', 'POST /workflow/versions/:version/remove', 'GET /workflow/version-archive', 'POST /workflow/version-archive/:id/restore', 'POST /workflow/versions/:version/delete', 'POST /workflow/versions/:version/discard', 'POST /workflow/versions/:version/migrations', 'POST /workflow/site-migrations/:id/revert', 'POST /workflow/versions/:version/publish', 'POST /workflow/versions/:version/tasks', 'POST /workflow/versions/:version/tasks/insert-preview', 'POST /workflow/versions/:version/tasks/insert', 'GET /workflow/versions/:version/sla-weight', 'GET /workflow/versions/:version/weight-totals', 'PUT /workflow/versions/:version/tasks/:task/sla-rule', 'POST /workflow/versions/:version/tasks/:task/sla-rules/:rule/remove', 'PUT /workflow/versions/:version/tasks/:task/estimate', 'PUT /workflow/versions/:version/tasks/:task/weight', 'PUT /workflow/versions/:version/tasks/:task/closing', 'PUT /workflow/versions/:version/tasks/:task/successors', 'PATCH /workflow/versions/:version/tasks/:task', 'PUT /workflow/versions/:version/tasks/:task/predecessors', 'PUT /workflow/versions/:version/milestones/:code/task-order', 'PATCH /workflow/versions/:version/milestones/:code', 'PATCH /workflow/versions/:version/gates/:code', 'POST /workflow/versions/:version/migration-preview', 'GET /workflow/site-migrations', 'GET /settings/task-definitions', 'GET /boards/sites', 'GET /boards/tasks', 'GET /settings/kanban-wip', 'PUT /settings/kanban-wip', 'GET /settings/dashboard', 'PUT /settings/dashboard', 'GET /settings/dashboard/snapshot-schedule', 'PUT /settings/dashboard/snapshot-schedule', 'GET /settings/dashboard/tab-activities', 'PUT /settings/dashboard/tab-activities', 'GET /settings/dashboard/progress-rag', 'PUT /settings/dashboard/progress-rag', 'GET /settings/integrations/outbound', 'PUT /settings/integrations/outbound/enabled', 'POST /settings/integrations/outbound/destinations', 'PUT /settings/integrations/outbound/destinations/:id', 'POST /settings/integrations/outbound/destinations/:id/archive', 'GET /settings/integrations/outbound/deliveries', 'GET /settings/dashboard/forecast-window', 'PUT /settings/dashboard/forecast-window', 'GET /settings/warranty-default-months', 'PUT /settings/warranty-default-months', 'GET /warranty-dlp/default-months', 'GET /settings/dashboard/curve-source', 'PUT /settings/dashboard/curve-source', 'GET /dashboard/progress-curve', 'GET /settings/dashboard/forecast-method', 'PUT /settings/dashboard/forecast-method', 'GET /settings/dashboard/health-bands', 'PUT /settings/dashboard/health-bands', 'GET /dashboard/flow', 'GET /settings/dashboard/flow', 'PUT /settings/dashboard/flow', 'GET /settings/change-log', 'GET /settings/goals', 'PUT /settings/goals', 'GET /goals/progress', 'GET /settings/pm-schedules', 'PUT /settings/pm-schedules', 'POST /pm-schedules/:id/generate', 'GET /dashboard/extras', 'GET /dashboard/issues-trend', 'GET /dashboard/on-air-board', 'GET /dashboard/ops', 'GET /settings/dashboard/custom-widgets', 'PUT /settings/dashboard/custom-widgets', 'GET /dashboard/custom-widgets/:code', 'PUT /dashboard/pipeline-variant', 'POST /project-status/manual-items/:item_code/plan', 'GET /documents/grid', 'GET /documents/grid/view', 'PUT /documents/grid/view', 'POST /sites/:site_id/document-overrides', 'POST /document-overrides/:override_id/revert', 'POST /files/:file_id/move', 'POST /document-library/:doc_type_id/delete', 'GET /registers/:key/records/:id/time-in-state', 'GET /reports/state-durations', 'GET /users/invitations', 'POST /users/invitations', 'POST /users/invitations/:id/resend', 'POST /users/invitations/:id/revoke', 'GET /invitations/:token', 'POST /invitations/:token/accept', 'POST /registers/car_dispatcher/records/:id/extend', 'POST /registers/financial_advances/records/:id/top-up', 'GET /fleet/availability', 'POST /field-trips', 'GET /field-trips/open', 'GET /field-trips/status', 'POST /field-trips/escalate', 'GET /registers/procurement/records/:id/readiness', 'POST /list-catalogues/:code/values/import', 'GET /entity-locks', 'POST /entity-locks/columns/:x/:x', 'DELETE /entity-locks/columns/:x/:x', 'POST /entity-locks/:x/:x', 'DELETE /entity-locks/:x/:x', 'GET /warehouse/item-columns', 'POST /warehouse/item-columns', 'PATCH /warehouse/item-columns/:code', 'GET /warehouse/items', 'POST /warehouse/items', 'GET /warehouse/items/:id', 'PATCH /warehouse/items/:id', 'DELETE /warehouse/items/:id', 'GET /warehouse/stock', 'GET /warehouse/gate-log', 'POST /warehouse/gate-log', 'GET /warehouse/demand', 'GET /warehouse/movements', 'POST /warehouse/movements', 'GET /warehouse/movements/:id', 'POST /warehouse/movements/:id/cancel', 'GET /as-built/items', 'POST /as-built/items', 'GET /as-built/items/:id', 'PATCH /as-built/items/:id', 'POST /tasks/:id/overrides', 'POST /overrides/:override_id/revert', 'GET /me/tasks',
      'GET /me/day', 'GET /me/tasks.ics', 'GET /settings/comment-threads', 'PUT /settings/comment-threads',
      // Contract 0.15.34 (P1 of the 2026-11-17 audit; apps/api: exports): the Master-format export (parts, start, the caller's exports, download).
      'GET /exports/parts', 'POST /exports/master', 'GET /exports/master', 'GET /exports/master/:id/download', 'GET /exports/schedules',
      'PUT /exports/schedules', 'DELETE /exports/schedules/:id', 'GET /exports/unattended', 'PUT /exports/unattended',
      // Contract 0.15.61 (migration 0145; apps/api: settings, calendar): DLP versions, the idle-task alert, the notification policy and its catalogue, and the
      // holidays import (TPL-HOLIDAYS). They answered 501 not_available until the API served them.
      'GET /settings/dlp', 'POST /settings/dlp/versions',
      // Contract 0.15.64 (migration 0148, W8): the defaults of the Display menu of the site-data tables
      'GET /settings/table-display', 'PUT /settings/table-display',
      // Contract 0.15.102 (migration 0196): the interface features setting
      'GET /settings/ui-features', 'PUT /settings/ui-features', 'GET /settings/idle-task-alert', 'PUT /settings/idle-task-alert', 'GET /settings/expiry-radar',
      'PUT /settings/expiry-radar', 'GET /settings/notification-policy/catalogue', 'GET /settings/notification-policy', 'PUT /settings/notification-policy', 'POST /settings/holidays/import',
      // Contract 0.15.54 (migration 0140; apps/api: reassignment): absence records and the lead decisions on tasks (B12b, B14).
      // Contract 0.15.67 (migration 0149): My Work > Daily Plan and its settings.
      'GET /daily-plans',
      // Contract 0.15.805 (migration 0826; apps/api: daily-plan.controller): the Create-plan source list of the sites that need action.
      'GET /daily-plans/needs-action', 'GET /daily-plans/export', 'POST /daily-plans/import',
      // Contract 0.15.410 (migration 0567): history, claim and triage of a plan day; history of a warehouse item.
      'GET /daily-plans/:date/regions/:regionId/history', 'GET /daily-plans/:date/regions/:regionId/triage', 'POST /daily-plans/:date/regions/:regionId/claim', 'DELETE /daily-plans/:date/regions/:regionId/claim', 'POST /daily-plans/:date/regions/:regionId/triage',
      'GET /warehouse/items/:id/history', 'POST /daily-plans/:date/regions/:regionId/sites', 'PATCH /daily-plans/:date/regions/:regionId/sites/:siteId', 'DELETE /daily-plans/:date/regions/:regionId/sites/:siteId', 'POST /daily-plans/:date/regions/:regionId/lock',
      'POST /daily-plans/:date/regions/:regionId/unlock', 'GET /settings/daily-plan', 'PUT /settings/daily-plan', 'GET /absences', 'POST /absences',
      'GET /absences/:id', 'PATCH /absences/:id', 'DELETE /absences/:id', 'GET /reassignments/alerts', 'GET /reassignments/eligible-users',
      'POST /tasks/reassign', 'POST /tasks/:id/act-on-behalf',
      // Contract 0.15.56 (migration 0142; apps/api: staff-registry): the hover card (visibility applied by the database), the email and phone visibility settings,
      // and the edit of a registry row (also hiding a field for one employee). Moved from NOT_AVAILABLE.
      'GET /staff-registry/visibility', 'PUT /staff-registry/visibility', 'GET /staff-registry/:employeeId', 'PATCH /staff-registry/:employeeId',
      // Contract 0.15.60 (migration 0143): the MFA exemption, creating a group, the pending user's request to the System Admins, the employee-ID link.
      'GET /users/:id/effective-access', 'GET /users/:id/mfa-exemption', 'PUT /users/:id/mfa-exemption', 'POST /users/:id/mfa-exemption/revoke', 'POST /groups',
      'POST /me/notify-admins', 'POST /auth/employee-id',
      // Contract 0.15.62 (migration 0146; apps/api: settings): the project data reset in Settings, with two System Admins.
      'GET /settings/data-reset', 'PUT /settings/data-reset/settings', 'POST /settings/data-reset/requests', 'GET /settings/data-reset/plan', 'GET /settings/data-reset/narrow-options',
      'GET /settings/data-reset/requests/:id', 'POST /settings/data-reset/requests/:id/approve', 'POST /settings/data-reset/requests/:id/cancel', 'POST /settings/data-reset/requests/:id/run', 'POST /settings/data-reset/requests/:id/retry-files',
      'POST /settings/data-reset/requests/:id/archive', 'GET /settings/data-reset/requests/:id/archive/download',
      // Contract 0.15.70 (migration 0151; apps/api: library): Library > Forms and Archive, Settings > Documents > Form templates and Archive (W5).
      'GET /library/forms', 'POST /library/forms/:id/preview', 'POST /library/forms/:id/generate', 'GET /library/generated/:id/download', 'POST /library/generated/:id/void',
      'GET /library/archive', 'GET /library/archive/rows', 'POST /library/archive/zip', 'GET /library/form-templates', 'POST /library/form-templates',
      'GET /library/form-templates/:id/html', 'POST /library/form-templates/:id/approve', 'POST /library/form-templates/:id/retire', 'GET /settings/library-archive', 'PUT /settings/library-archive',
      'GET /settings/document-marks', 'PUT /settings/document-marks/:code',
      // Contract 0.15.401 (migration 0560): structure proposals, the change of a register's columns made from a modified template.
      'GET /settings/structure-policy', 'PUT /settings/structure-policy', 'GET /structure-proposals', 'POST /structure-proposals', 'POST /structure-proposals/upload',
      'GET /structure-proposals/:id', 'GET /structure-proposals/:id/differences', 'POST /structure-proposals/:id/decision', 'POST /structure-proposals/:id/revert',
      // Contract 0.15.625 (migration 0745, Companies K3): contacts, documents with expiry, compliance and the document types.
      'GET /settings/party-type-map', 'PUT /settings/party-type-map', 'GET /settings/company-document-types', 'PUT /settings/company-document-types', 'GET /companies/compliance',
      'GET /companies/:id/compliance', 'GET /companies/:id/contacts', 'POST /companies/:id/contacts', 'PATCH /companies/:id/contacts/:contact_id', 'GET /companies/:id/documents',
      'POST /companies/:id/documents', 'PATCH /companies/:id/documents/:doc_id', 'GET /companies/:id/documents/:doc_id/file',
      // Contract 0.15.626 (migration 0746, Companies K4): the onboarding checklist, the bulk change and the import of the company templates.
      'GET /settings/company-onboarding-items', 'PUT /settings/company-onboarding-items', 'GET /companies/onboarding', 'POST /companies/onboarding-bulk', 'POST /companies/import',
      'GET /companies/:id/onboarding', 'PUT /companies/:id/onboarding/:item',
    ]);
    expect(realApiHandlers(false)).toHaveLength(0);
    expect(realApiHandlers(true)).toHaveLength(REAL_API_AUTH_USERS.length);
  });
});

describe('password helpers', () => {
  it('applies the ADR 0012 policy', () => {
    const who = { email: 'sara.test@example.com', employee_id: '4821', phone: '+218915550100' };
    expect(passwordRules('short', null, who)).toContain('too_short');
    expect(passwordRules('xx-sara.test-xx-xx', null, who)).toContain('contains_email');
    expect(passwordRules('abc4821defghijk', null, who)).toContain('contains_employee_id');
    expect(passwordRules('abc218915550100xyz', null, who)).toContain('contains_phone');
    expect(passwordRules('Password12345', null, who)).toContain('common_password');
    expect(passwordRules('Same-long-pass-1', 'Same-long-pass-1', who)).toContain('same_as_current');
    expect(passwordRules('A-fresh-long-passphrase-7', 'old', who)).toEqual([]);
  });
  it('maps rule spellings to message keys', () => {
    expect(ruleKey('min_length')).toBe('too_short');
    expect(ruleKey('common_password')).toBe('common_password');
    expect(ruleKey('contains_email')).toBe('contains_email');
    expect(ruleKey('weird')).toBe('weak');
  });
});

describe('Users & Roles tabs', () => {
  it('opens the first tab the person may use and keeps the order of the tabs', async () => {
    const { firstPeopleTab, PEOPLE_TABS } = await import('@/components/PeopleAdmin');
    expect(PEOPLE_TABS.map((p) => p.key)).toEqual(['admin.users', 'admin.online', 'admin.assignments', 'admin.roles', 'admin.profiles', 'admin.groups', 'admin.delegation', 'admin.matrix']);
    const me = (nav: string[], grants: string[] = []) =>
      ({ is_system_admin: false, effective: { nav, grants: grants.map((action) => ({ module_key: 'admin.users', action, region_ids: 'all' })) } }) as never;
    expect(firstPeopleTab(me(['admin.users', 'admin.matrix']))).toBe('/admin/users');
    expect(firstPeopleTab(me(['sites', 'admin.matrix']))).toBe('/admin/matrix');
    expect(firstPeopleTab(me(['sites'], ['manage_users']))).toBe('/admin/online'); // Online now (a sub-tab of Users) is opened by its grant
    expect(PEOPLE_TABS.find((p) => p.key === 'admin.online')?.under).toBe('admin.users');
    expect(PEOPLE_TABS.find((p) => p.key === 'admin.assignments')?.under).toBe('admin.users'); // merge 2026-11-25
    expect(PEOPLE_TABS.find((p) => p.key === 'admin.profiles')?.under).toBe('admin.roles');
    expect(firstPeopleTab(me(['sites']))).toBeNull();
  });
});
