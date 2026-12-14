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
      'GET /engines/catalogue', 'POST /engines/graph/validate', 'GET /settings/advanced-ops', 'PUT /settings/advanced-ops', 'POST /approval-quorum/policies', 'POST /approval-quorum/evaluate',
      'POST /approval-quorum/votes', 'POST /vendor-sla/rules', 'POST /vendor-sla/assess', 'POST /vendor-sla/scorecards/generate', 'GET /vendor-sla/scorecards', 'POST /document-review/compare',
      'POST /document-review/stamps', 'GET /document-review/files/:file_id/stamps', 'POST /incident-investigations', 'POST /incident-investigations/capa', 'POST /incident-investigations/close', 'GET /incident-investigations/indicators',
      'POST /auth/local/login', 'POST /auth/local/password', 'POST /auth/local/password-reset/request', 'POST /auth/local/password-reset/confirm', 'POST /auth/local/step-up', 'POST /auth/local/2fa',
      'POST /auth/local/2fa/device-code', 'POST /auth/local/2fa/passkey/options', 'POST /auth/local/2fa/passkey', 'POST /auth/local/2fa/enrol/start', 'POST /auth/local/2fa/enrol/confirm', 'POST /auth/local/2fa/recovery-codes',
      'GET /auth/session', 'POST /auth/logout', 'GET /me', 'GET /users', 'GET /users/picker', 'GET /users/deleted',
      'POST /users', 'GET /users/:id', 'PATCH /users/:id', 'POST /users/:id/password-reset', 'PUT /users/:id/two-factor', 'POST /users/:id/two-factor/reset',
      'POST /users/:id/two-factor/enrol-code', 'POST /users/:id/delete', 'POST /users/:id/restore', 'GET /groups', 'GET /groups/:id', 'POST /groups/:id/members',
      'DELETE /groups/:id/members/:userId', 'PATCH /groups/:id/members/:userId', 'GET /departments', 'POST /departments', 'PATCH /departments/:id', 'PUT /users/:id/org',
      'GET /messages/contacts', 'GET /messages/threads', 'POST /messages/threads', 'GET /messages/threads/:id', 'POST /messages/threads/:id/replies', 'POST /messages/threads/:id/read',
      'DELETE /messages/:id', 'DELETE /messages/threads/:id/members/:sub', 'GET /meetings', 'GET /meetings/:id', 'GET /meetings/:id/site-view', 'GET /meetings/features',
      'GET /meetings/presence', 'GET /meetings/site/:id/minutes', 'GET /messages/attachments/:id/download', 'GET /messages/channels/features', 'GET /messages/features', 'GET /messages/search',
      'GET /messages/threads/:id/attachments/:sub', 'GET /settings/channels-features', 'GET /settings/meetings-features', 'GET /settings/messaging-features', 'PATCH /meetings/:id', 'PATCH /messages/:id',
      'PATCH /messages/threads/:id', 'POST /meetings', 'POST /meetings/:id/cancel', 'POST /meetings/:id/decisions', 'POST /meetings/:id/respond', 'POST /meetings/decisions/:id/task',
      'POST /messages/:id/forward', 'POST /messages/:id/read', 'POST /messages/attachments', 'POST /messages/channels', 'POST /messages/threads/:id/archive', 'POST /messages/threads/:id/attachments',
      'POST /messages/threads/:id/leave', 'POST /messages/threads/:id/members', 'POST /messages/uploads', 'PUT /me/presence', 'PUT /meetings/:id/minutes', 'PUT /messages/threads/:id/prefs',
      'PUT /settings/channels-features', 'PUT /settings/meetings-features', 'PUT /settings/messaging-features', 'DELETE /connect/advanced/e2e/keys/:id', 'DELETE /connect/ask/threads/:id', 'DELETE /messages/actions/:id/reactions',
      'DELETE /messages/threads/:id/external/guests/:sub', 'GET /connect/advanced/analytics/overview', 'GET /connect/advanced/context/threads', 'GET /connect/advanced/e2e/keys', 'GET /connect/advanced/features', 'GET /connect/advanced/meetings/:id/actions',
      'GET /connect/advanced/meetings/:id/artifacts', 'GET /connect/advanced/meetings/artifacts/search', 'GET /connect/advanced/messages/:id/edit-history', 'GET /connect/advanced/moderation/repeat-offenders', 'GET /connect/advanced/reports', 'GET /connect/advanced/threads/:id/analytics',
      'GET /connect/advanced/threads/:id/boundary', 'GET /connect/advanced/threads/:id/context', 'GET /connect/ask/features', 'GET /connect/ask/threads', 'GET /connect/ask/threads/:id/messages', 'GET /messages/channel-threads/features',
      'GET /messages/channels/:id/threads', 'GET /messages/drafts/features', 'GET /messages/external/features', 'GET /messages/link-previews/features', 'GET /messages/pins/features', 'GET /messages/presence/features',
      'GET /messages/reactions/features', 'GET /messages/search/features', 'GET /messages/threads/:id/external', 'GET /settings/connect-advanced', 'GET /settings/connect-ask', 'GET /settings/connect-channel-threads',
      'GET /settings/connect-drafts', 'GET /settings/connect-external-channels', 'GET /settings/connect-link-previews', 'GET /settings/connect-pins', 'GET /settings/connect-presence', 'GET /settings/connect-search',
      'GET /settings/messaging-reactions', 'PATCH /connect/advanced/actions/:id', 'POST /connect/advanced/actions/:id/confirm', 'POST /connect/advanced/actions/:id/reject', 'POST /connect/advanced/context/open', 'POST /connect/advanced/e2e/keys',
      'POST /connect/advanced/ediscovery/export', 'POST /connect/advanced/ediscovery/search', 'POST /connect/advanced/meetings/:id/actions', 'POST /connect/advanced/meetings/:id/actions/extract', 'POST /connect/advanced/meetings/:id/artifacts', 'POST /connect/advanced/meetings/:id/summary',
      'POST /connect/advanced/meetings/:id/transcript', 'POST /connect/advanced/meetings/artifacts/:id/redact', 'POST /connect/advanced/meetings/artifacts/retention-sweep', 'POST /connect/advanced/messages/:id/dlp-scan', 'POST /connect/advanced/messages/:id/report', 'POST /connect/advanced/messages/edit-history/sweep',
      'POST /connect/advanced/project-channels/ensure', 'POST /connect/advanced/project-channels/lifecycle', 'POST /connect/advanced/reports/:id/appeal', 'POST /connect/advanced/reports/:id/appeal-decide', 'POST /connect/advanced/reports/:id/resolve', 'POST /connect/advanced/threads/:id/context',
      'POST /connect/advanced/threads/:id/encryption', 'POST /connect/advanced/threads/:id/report', 'POST /connect/ask/questions', 'POST /connect/ask/threads/:id/share', 'POST /me/presence/touch', 'POST /messages/:id/link-previews/hide',
      'POST /messages/actions/:id/forward', 'POST /messages/actions/:id/pin', 'POST /messages/actions/:id/reactions', 'POST /messages/actions/:id/read', 'POST /messages/actions/:id/thread', 'POST /messages/external-in',
      'POST /messages/external/accept', 'POST /messages/external/invites/:id/revoke', 'POST /messages/threads/:id/external/invites', 'POST /messages/threads/:id/follow', 'POST /messages/threads/:id/pin', 'PUT /messages/threads/:id/draft',
      'PUT /settings/connect-advanced', 'PUT /settings/connect-ask', 'PUT /settings/connect-channel-threads', 'PUT /settings/connect-drafts', 'PUT /settings/connect-external-channels', 'PUT /settings/connect-link-previews',
      'PUT /settings/connect-pins', 'PUT /settings/connect-presence', 'PUT /settings/connect-search', 'PUT /settings/messaging-reactions', 'GET /announcements', 'POST /announcements',
      'GET /announcements/:id', 'GET /announcements/:id/responses', 'GET /announcements/:id/responses/export', 'POST /announcements/:id/respond', 'GET /me/announcements/pending', 'GET /regions',
      'GET /roles', 'POST /roles', 'GET /roles/:id', 'PATCH /roles/:id', 'GET /permissions/catalogue', 'POST /access-requests',
      'GET /access-requests/texts', 'PUT /access-requests/texts', 'GET /access-requests', 'POST /access-requests/:id/decision', 'GET /permissions/unopenable-modules', 'GET /permission-profiles',
      'POST /permission-profiles', 'GET /permission-profiles/:id', 'PUT /permission-profiles/:id', 'GET /users/:id/assignments', 'GET /assignments', 'GET /assignments/unknown-modules',
      'POST /assignments/bulk-assign', 'POST /assignments/bulk-update', 'POST /assignments/bulk-end', 'POST /assignments/copy', 'GET /delegations', 'POST /delegations',
      'POST /delegations/:id/revoke', 'GET /sites', 'GET /sites/:id', 'GET /sites/:id/tasks', 'GET /sites/:id/weekly-status-draft', 'GET /tasks/:id',
      'PATCH /tasks/:id', 'POST /tasks/:id/start', 'POST /tasks/:id/submit', 'POST /tasks/:id/review', 'POST /tasks/:id/approve', 'POST /tasks/:id/reject',
      'POST /tasks/:id/claim', 'POST /tasks/:id/release', 'GET /tasks/:id/history', 'GET /tasks/:id/comments', 'POST /tasks/:id/comments', 'GET /approvals',
      'POST /approvals/bulk', 'GET /matrix', 'PATCH /matrix', 'GET /matrix/coverage', 'GET /matrix/simulate', 'GET /matrix/levels',
      'GET /recycle-bin', 'GET /recycle-bin/documents', 'GET /recycle-bin/sites', 'POST /recycle-bin/documents/:id/restore', 'PUT /recycle-bin/retention', 'POST /recycle-bin/:id/restore',
      'GET /registers', 'GET /registers/:key/duplicate-check', 'GET /registers/:key/records', 'POST /registers/:key/records', 'GET /registers/:key/records/:id', 'PATCH /registers/:key/records/:id',
      'POST /registers/:key/records/:id/submit', 'POST /registers/:key/records/:id/review', 'POST /registers/:key/records/:id/approve', 'POST /registers/:key/records/:id/reject', 'POST /registers/:key/records/:id/claim', 'POST /registers/:key/records/:id/release',
      'POST /registers/:key/records/:id/void', 'GET /registers/:key/records/:id/history', 'GET /registers/:key/records/:id/versions', 'POST /registers/:key/records/:id/versions', 'POST /registers/:key/records/:id/triage', 'GET /templates',
      'GET /templates/:id/changes', 'GET /templates/:id/download', 'GET /import-batches', 'GET /import-batches/limits', 'GET /data-hub/summary', 'GET /finance-hub/summary',
      'GET /finance-hub/controls', 'GET /finance-hub/outstanding', 'GET /finance-hub/budget', 'GET /settings/finance-budgets', 'PUT /settings/finance-budgets', 'GET /custom-registers',
      'POST /custom-registers', 'GET /custom-registers/:key', 'PATCH /custom-registers/:key', 'POST /custom-registers/:key/enable', 'POST /import-batches', 'GET /import-batches/:id',
      'GET /import-batches/:id/rows', 'GET /import-batches/:id/error-report', 'POST /import-batches/:id/submit', 'POST /import-batches/:id/decisions', 'POST /import-batches/:id/undo', 'GET /master-import/runs',
      'POST /master-import/runs', 'GET /master-import/runs/:id', 'GET /master-import/runs/:id/diffs', 'GET /master-import/runs/:id/export', 'GET /master-import/runs/:id/file', 'POST /master-import/runs/:id/apply',
      'PATCH /master-import/diffs/:id', 'GET /template-mapping', 'POST /template-mapping', 'GET /import-aliases', 'PUT /import-aliases', 'GET /import-header-aliases',
      'PUT /import-header-aliases', 'GET /import-intake', 'POST /import-intake/stage', 'POST /import-intake/decide', 'GET /notifications', 'POST /notifications/read-all',
      'POST /notifications/:id/read', 'POST /notifications/:id/unread', 'POST /notifications/:id/snooze', 'GET /me/follows', 'PUT /sites/:id/follow', 'DELETE /sites/:id/follow',
      'PUT /registers/:key/records/:id/follow', 'DELETE /registers/:key/records/:id/follow', 'GET /registers/:key/records/:id/comments', 'POST /registers/:key/records/:id/comments', 'PUT /comments/:id/reactions', 'DELETE /comments/:id/reactions',
      'PUT /comments/:id/resolved', 'DELETE /comments/:id/resolved', 'GET /plan-freezes', 'POST /plan-freezes', 'DELETE /plan-freezes/:id', 'GET /plan-freezes/:id/report',
      'GET /tasks/:id/time-in-state', 'GET /tasks/:id/blocked-by', 'GET /reports/time-in-state', 'GET /sites/:siteId/stage-times', 'GET /knowledge/lessons', 'GET /reports/stage-times',
      'GET /reports/team-calendar', 'GET /reports/site-compare', 'GET /reports/workload', 'GET /reports/library', 'GET /reports/library/suggest', 'POST /reports/library/folders',
      'POST /reports/library/folders/:id/delete', 'POST /reports/library/tags', 'POST /reports/library/tags/merge', 'POST /reports/library/tags/:id/delete', 'POST /reports/library/assign-folder', 'POST /reports/library/assign-tags',
      'GET /reports/templates', 'POST /reports/templates', 'GET /reports/templates/default', 'POST /reports/templates/default', 'GET /reports/templates/:id', 'GET /reports/templates/:id/versions',
      'GET /reports/templates/:id/uses', 'POST /reports/templates/:id/publish', 'POST /reports/templates/:id/archive', 'POST /reports/templates/:id/instantiate', 'POST /reports/templates/:id/reapply', 'GET /reports/source-index',
      'GET /reports/source-index/settings', 'PUT /reports/source-index/settings', 'POST /reports/source-index/certifications/expire-check', 'GET /reports/source-index/certifications/:reportKey', 'POST /reports/source-index/certifications/:reportKey/request', 'POST /reports/source-index/certifications/:reportKey/grant',
      'POST /reports/source-index/certifications/:reportKey/revoke', 'GET /reports/source-index/lineage/:reportKey', 'POST /reports/source-index/lineage/:reportKey/snapshot', 'GET /reports/source-index/governance/settings', 'PUT /reports/source-index/governance/settings', 'GET /reports/source-index/versions/:reportKey',
      'POST /reports/source-index/versions/:reportKey', 'GET /reports/source-index/versions/:reportKey/diff', 'POST /reports/source-index/versions/:reportKey/rollback', 'POST /reports/source-index/version/:id/submit', 'POST /reports/source-index/version/:id/approve', 'POST /reports/source-index/version/:id/reject',
      'GET /reports/source-index/quality-monitor', 'POST /reports/source-index/:sourceKey/refresh', 'POST /reports/source-index/:sourceKey/quality', 'GET /status-updates', 'GET /status-updates/region-health', 'POST /status-updates',
      'PATCH /status-updates/:id', 'GET /dashboard/share-links', 'POST /dashboard/share-links', 'POST /dashboard/share-links/:id/revoke', 'GET /dashboard/shared/:token', 'GET /dashboard',
      'GET /dashboard/export', 'GET /project-status', 'GET /project-status/snapshots', 'GET /settings/weight-sets', 'POST /settings/weight-sets', 'GET /settings/weight-sets/:id',
      'PUT /settings/weight-sets/:id', 'POST /settings/weight-sets/:id/preview', 'POST /settings/weight-sets/:id/publish', 'GET /project-status/manual-items', 'POST /project-status/manual-items/:code/values', 'GET /tasks/:id/delay-periods',
      'POST /tasks/:id/delay-periods', 'POST /tasks/:id/delay-periods/:periodId/void', 'GET /tasks/:id/slots', 'POST /tasks/:id/slots', 'POST /tasks/:id/slots/suggest', 'POST /tasks/:id/slots/:slotId/files',
      'DELETE /tasks/:id/slots/:slotId/files/:fileId', 'GET /files/:id/download', 'GET /documents', 'POST /exports/zip', 'GET /exports/zip/:id/download', 'GET /jobs/:id',
      'GET /document-library', 'POST /document-library', 'GET /document-library/:id', 'PATCH /document-library/:id', 'POST /document-library/:id/publish',
      'GET /document-library/:id/versions', 'GET /document-library/:id/blank-form', 'POST /document-library/:id/blank-form', 'GET /settings/team-scope-match',
      'PUT /settings/team-scope-match', 'GET /settings/contractor-rules', 'PUT /settings/contractor-rules', 'GET /settings/resolved', 'GET /settings/scoped',
      'PUT /settings/scoped', 'DELETE /settings/scoped', 'GET /settings/company-score', 'PUT /settings/company-score', 'GET /settings/company-score/custom-factors',
      'PUT /settings/company-score/custom-factors', 'POST /reports/company-score/freeze', 'GET /reports/company-score/history', 'GET /companies/:id/score/history',
      'GET /reports/company-score', 'GET /companies/:id/score', 'POST /companies/:id/score/adjustment', 'GET /reports/team-scope-mismatch',
      'GET /reports/contractors-completeness', 'GET /reports/gecol-hlc-counts', 'GET /reports/contractor-performance', 'GET /settings/contractor-performance',
      'PUT /settings/contractor-performance', 'GET /settings/partial-credit', 'PUT /settings/partial-credit', 'GET /settings/alert-rules',
      'GET /settings/alert-rules/link-orphans', 'GET /settings/alert-rules/runs', 'GET /settings/alert-rules/:id/dry-run', 'GET /settings/alert-rules/:id/log',
      'POST /settings/alert-rules', 'PUT /settings/alert-rules/:id', 'GET /settings/link-triggers', 'GET /settings/automation-flows',
      'GET /settings/automation-flows/:id/preview', 'GET /settings/automation-flows/:id/log', 'POST /settings/automation-flows', 'PUT /settings/automation-flows/:id',
      'PUT /settings/automation-flows/governance-settings', 'GET /settings/automation-flows/governance-preview', 'PUT /settings/automation-flows/orchestration-settings',
      'POST /settings/link-triggers', 'PUT /settings/link-triggers/:id', 'POST /settings/link-triggers/:id/preview', 'GET /me/link-proposals', 'POST /link-proposals/:id/apply',
      'POST /link-proposals/:id/dismiss', 'GET /me/profile', 'GET /me/sessions', 'POST /me/sessions/revoke-others', 'POST /me/sessions/:id/revoke', 'PATCH /me/profile',
      'GET /admin/document-search-index', 'PUT /admin/document-search-index/ocr-enabled', 'GET /me/push', 'GET /me/calendar-feed', 'POST /me/calendar-feed',
      'DELETE /me/calendar-feed', 'GET /me/calendar-feed/:file', 'POST /me/push/subscribe', 'POST /me/push/unsubscribe', 'GET /me/notification-prefs',
      'PUT /me/notification-prefs', 'POST /me/notification-prefs/snooze', 'POST /me/notification-prefs/test', 'GET /me/notification-prefs/decisions',
      'GET /admin/notification-personal', 'PUT /admin/notification-personal', 'GET /admin/notification-quiet-summary', 'PUT /admin/notification-quiet-summary',
      'GET /admin/notification-channel-failure', 'PUT /admin/notification-channel-failure', 'GET /admin/notification-alert-dedupe', 'PUT /admin/notification-alert-dedupe',
      'GET /admin/notification-escalation', 'PUT /admin/notification-escalation', 'GET /admin/web-push', 'PATCH /me/preferences', 'POST /me/password', 'POST /me/email-change',
      'DELETE /me/email-change', 'POST /me/two-factor/enrol/start', 'POST /me/two-factor/enrol/confirm', 'POST /me/two-factor/disable', 'GET /email-change-requests',
      'POST /email-change-requests/:id/decide', 'PUT /users/:id/two-factor/enforced', 'GET /audit-log', 'POST /audit-log/exports', 'GET /audit-log/exports/:id/download',
      'GET /audit-log/archive', 'POST /audit-log/archive/exports', 'GET /audit-log/archive/exports/:id/download', 'GET /audit-log/field-changes', 'GET /audit-log/field-history',
      'GET /audit-log/integrity', 'GET /security-log', 'POST /security-log/exports',
      'GET /security-log/exports/:id/download', 'GET /security-log/integrity', 'GET /system-log',
      'GET /sessions/active', 'POST /sessions/:id/revoke', 'POST /users/:id/sessions/revoke',
      'GET /admin/sessions', 'POST /admin/sessions/:id/end', 'GET /admin/job-runs',
      'GET /admin/deployments', 'GET /admin/security-alerts', 'POST /admin/security-alerts/:id/ack',
      'GET /settings/log-retention', 'PUT /settings/log-retention', 'GET /settings/log-legal-hold',
      'PUT /settings/log-legal-hold', 'GET /settings/security-alerts', 'PUT /settings/security-alerts',
      'GET /reports/activity', 'GET /admin/mail/status', 'POST /admin/mail/test',
      'GET /admin/mail/outbox', 'POST /admin/mail/outbox/:id/retry', 'GET /admin/log-integrity/runs',
      'POST /admin/log-integrity/runs', 'GET /admin/log-integrity/runs/:id', 'GET /health',
      'POST /csp-report', 'PATCH /sites/:id', 'GET /registers/:key/records/:id/slots',
      'POST /registers/:key/records/:id/slots', 'POST /registers/:key/records/:id/slots/:slotId/files', 'DELETE /registers/:key/records/:id/slots/:slotId/files/:fileId',
      'GET /snag-types', 'POST /snag-types', 'PATCH /snag-types/:id',
      'GET /sites/:id/snags', 'POST /sites/:id/snags', 'GET /snags/:id',
      'PATCH /snags/:id', 'POST /snags/:id/photos', 'DELETE /snags/:id/photos/:photoId',
      'POST /snags/:id/submit', 'POST /snags/:id/review', 'POST /snags/:id/approve',
      'POST /snags/:id/reject', 'GET /sites/:id/applicability', 'POST /sites/:id/applicability/apply',
      'POST /sites/:id/scope-exceptions', 'POST /sites/:id/scope-exceptions/:exceptionId/revoke', 'GET /sites/:id/gate-events',
      'GET /settings/scope-flags', 'PUT /settings/scope-flags', 'GET /settings/scenario-rules',
      'PUT /settings/scenario-rules', 'GET /settings/sla-master-columns', 'GET /settings/sla-e2e-bounds',
      'PUT /settings/sla-e2e-bounds', 'GET /sites/:id/sla-e2e', 'GET /warehouse/dispatch-status',
      'GET /warehouse/materials-flow', 'GET /warehouse/dispatch-status/:id', 'GET /warehouse/pac-settings',
      'PUT /warehouse/pac-settings', 'GET /warehouse/region-vendors', 'PUT /warehouse/region-vendors/:id',
      'GET /warehouse/items/:id/suppliers', 'PUT /warehouse/items/:id/suppliers/:pid', 'GET /warehouse/reorder-limits',
      'PUT /warehouse/reorder-limits/:id', 'GET /warehouse/rma', 'GET /warehouse/rma/suppliers',
      'GET /warehouse/rma/prefill', 'POST /warehouse/rma', 'POST /warehouse/rma/:id/status',
      'GET /warehouse/config-gaps', 'POST /warehouse/quarantine-exits', 'GET /settings/job-registry',
      'PUT /settings/job-registry', 'GET /settings/registry', 'GET /settings/registry/completeness',
      'POST /settings/registry', 'PUT /settings/registry/:key', 'GET /number-sequences',
      'POST /number-sequences', 'PATCH /number-sequences/:id', 'POST /snags/:id/photos/:photoId/evidence',
      'GET /snag-severities', 'PUT /snag-severities', 'GET /settings/documents-qc',
      'PUT /settings/documents-qc', 'GET /list-catalogues', 'POST /list-catalogues',
      'GET /list-catalogues/:code', 'PATCH /list-catalogues/:code', 'POST /list-catalogues/:code/values',
      'PATCH /list-catalogues/:code/values/:valueId', 'DELETE /list-catalogues/:code/values/:valueId', 'GET /registers/:key/records/:id/legacy-conversion',
      'POST /registers/:key/records/:id/legacy-conversion', 'POST /me/email-change/verify', 'POST /me/email-change/resend',
      'POST /me/phone-change', 'DELETE /me/phone-change', 'GET /me/attendance',
      'GET /me/attendance/sites', 'POST /me/attendance/clock-in', 'POST /me/attendance/clock-out',
      'GET /admin/attendance/config', 'PUT /admin/attendance/config', 'GET /admin/attendance/daily',
      'GET /admin/attendance/holidays', 'GET /admin/attendance/exceptions', 'GET /admin/attendance/approvals',
      'GET /admin/attendance/payroll', 'GET /admin/attendance/payroll.csv', 'POST /admin/attendance/entries/decide-many',
      'POST /admin/attendance/entries/:id/decide', 'POST /admin/attendance/entries/:id/adjust', 'GET /phone-change-requests',
      'POST /phone-change-requests/:id/decide', 'POST /sites/:id/change-proposals', 'GET /saved-views',
      'POST /saved-views', 'POST /saved-views/import', 'GET /saved-views/filter-fields',
      'GET /saved-views/filter-fields/:field/values', 'GET /projects', 'PUT /projects/default',
      'GET /settings/multi-project', 'PUT /settings/multi-project', 'GET /portfolio/rollup',
      'GET /settings/dashboard/portfolio', 'PUT /settings/dashboard/portfolio', 'GET /saved-views/:id',
      'PATCH /saved-views/:id', 'POST /saved-views/:id/deactivate', 'POST /saved-views/:id/restore',
      'POST /saved-views/:id/transfer', 'GET /saved-views/:id/versions', 'POST /presence/editing',
      'POST /presence/editing/stop', 'GET /presence/editing', 'GET /me/dashboard-layout',
      'PUT /me/dashboard-layout/:tab', 'DELETE /me/dashboard-layout/:tab', 'GET /me/dashboard-templates',
      'POST /me/dashboard-templates', 'POST /me/dashboard-templates/:id/apply', 'DELETE /me/dashboard-templates/:id',
      'GET /me/home-pins', 'POST /saved-views/:id/pin', 'POST /saved-views/:id/unpin',
      'GET /me/default-views', 'POST /saved-views/:id/set-default', 'POST /saved-views/:id/clear-default',
      'GET /labels', 'POST /labels', 'GET /labels/links',
      'PATCH /labels/:id', 'POST /labels/:id/archive', 'POST /labels/:id/assign',
      'POST /labels/:id/unassign', 'GET /record-templates', 'POST /record-templates',
      'POST /record-templates/:id/archive', 'GET /me/drafts', 'GET /me/drafts/:key',
      'PUT /me/drafts/:key', 'DELETE /me/drafts/:key', 'POST /registers/quality/records/:id/cancel-snag',
      'GET /registers/meetings/records/:id/carry-state', 'POST /registers/meetings/records/:id/carry-actions', 'POST /sites',
      'GET /site-drafts', 'GET /site-drafts/:id', 'PATCH /site-drafts/:id',
      'DELETE /site-drafts/:id', 'POST /site-drafts/:id/submit', 'POST /site-drafts/:id/decide',
      'GET /settings/calendar-confirmation', 'PUT /settings/calendar-confirmation', 'GET /settings/calendar/reminder-days',
      'PUT /settings/calendar/reminder-days', 'GET /settings/calendar/engine', 'PUT /settings/calendar/engine',
      'GET /settings/mail-policy', 'PUT /settings/mail-policy', 'GET /settings/approvals/limits',
      'PUT /settings/approvals/limits', 'GET /settings/start-checklist', 'GET /settings/mail-notification-kinds',
      'PUT /settings/mail-notification-kinds', 'GET /settings/historical-waiver', 'PUT /settings/historical-waiver',
      'GET /dashboard/site-map', 'GET /dashboard/activity-calendar', 'GET /dashboard/sparklines',
      'GET /dashboard/alerts-strip', 'GET /settings/imports', 'PUT /settings/imports',
      'GET /settings/duplicate-rows', 'PUT /settings/duplicate-rows', 'GET /settings/imports/upload-policy',
      'PUT /settings/imports/upload-policy', 'GET /settings/imports/match', 'PUT /settings/imports/match',
      'POST /settings/imports/match/test', 'GET /settings/imports/merge', 'PUT /settings/imports/merge',
      'GET /settings/site-merge/log', 'GET /settings/template-change-notice', 'PUT /settings/template-change-notice',
      'GET /settings/nav-layout', 'PUT /settings/nav-layout', 'GET /settings/marketplace/approvals',
      'PUT /settings/marketplace/approvals', 'GET /settings/marketplace/requests', 'POST /settings/marketplace/requests',
      'POST /settings/marketplace/requests/:id/withdraw', 'PUT /settings/marketplace/requests/:id/decision', 'POST /settings/marketplace/requests/:id/apply',
      'GET /settings/marketplace/releases', 'POST /settings/marketplace/releases', 'PUT /settings/marketplace/releases/:id/enabled',
      'GET /settings/identity', 'PUT /settings/identity', 'GET /settings/field-forms',
      'PUT /settings/field-forms', 'POST /sites/:id/field-forms', 'GET /sites/:id/field-forms',
      'GET /field-forms/:id/signature', 'GET /settings/login-page', 'PUT /settings/login-page',
      'GET /settings/ops-limits', 'PUT /settings/ops-limits', 'GET /settings/file-limits',
      'PUT /settings/file-limits', 'GET /settings/connect-mobile-features', 'PUT /settings/connect-mobile-features',
      'GET /settings/connect-mobile-push-keys', 'PUT /settings/connect-mobile-push-keys', 'POST /settings/connect-mobile-signing-key/generate',
      'POST /settings/connect-mobile-signing-key/import', 'GET /settings/connect-mobile-signing-key/state', 'POST /settings/connect-mobile-signing-key/export',
      'GET /connect-mobile/app-releases', 'GET /connect-mobile/devices', 'POST /connect-mobile/push/register',
      'POST /connect-mobile/push/unregister', 'POST /connect-mobile/sync/actions', 'GET /settings/meeting-carry-over',
      'PUT /settings/meeting-carry-over', 'GET /settings/system-values/:group', 'PUT /settings/system-values/:group',
      'GET /engines/status', 'GET /engines/search/corpora', 'POST /engines/search/corpora',
      'GET /engines/search', 'POST /engines/search/index', 'POST /engines/search/index/remove',
      'GET /engines/scoring/profiles', 'POST /engines/scoring/profiles', 'POST /engines/scoring/evaluate',
      'GET /engines/scoring/history', 'GET /engines/contracts/schemas', 'POST /engines/contracts/schemas',
      'POST /engines/contracts/validate', 'GET /engines/labels', 'POST /engines/labels',
      'GET /engines/labels/drafts', 'POST /engines/labels/drafts', 'POST /engines/labels/drafts/:id/review',
      'POST /engines/scoring/schema/propose', 'GET /engines/labels/resolve', 'POST /engines/labels/resolve-batch',
      'GET /engines/attachments/profiles', 'POST /engines/attachments/profiles', 'POST /engines/attachments',
      'GET /engines/attachments', 'POST /engines/attachments/:id/download-audit', 'POST /engines/attachments/:id/status',
      'GET /settings/schedules', 'PUT /settings/schedules', 'POST /settings/schedules/run-now',
      'GET /settings/training-mode', 'PUT /settings/training-mode', 'GET /settings/masked-fields',
      'PUT /settings/masked-fields', 'GET /settings/bi-feed', 'PUT /settings/bi-feed',
      'GET /bi/dictionary', 'GET /bi/datasets', 'GET /bi/datasets/:key',
      'GET /bi/odata', 'GET /bi/odata/:set', 'GET /bi/odata/:set/$count',
      'GET /settings/ai', 'PUT /settings/ai', 'PUT /settings/ai/key',
      'GET /settings/ai/calls', 'POST /ai/draft-text', 'POST /ai/search',
      'POST /ai/data-quality', 'POST /ai/doc-reading', 'POST /ai/summarize',
      'GET /ai/records/:kind/:id', 'POST /ai/records/list', 'POST /ai/records/open',
      'POST /ai/records/aggregate', 'GET /settings/ai/platform', 'PUT /settings/ai/platform',
      'POST /settings/ai/platform/simulate', 'GET /settings/login-page/public', 'GET /settings/login-page/background/:slot',
      'PUT /settings/login-page/background/:slot', 'PATCH /settings/login-page/background/:slot', 'GET /settings/signin-block',
      'PUT /settings/signin-block', 'GET /settings/signin-block/public', 'GET /settings/capacity-plan',
      'PUT /settings/capacity-plan', 'GET /capacity/plan', 'GET /settings/pmo-workforce',
      'PUT /settings/pmo-workforce', 'GET /pmo/workforce', 'POST /pmo/workforce/plan',
      'POST /pmo/workforce/plan/:id/delete', 'GET /settings/pmo-reprioritization', 'PUT /settings/pmo-reprioritization',
      'GET /pmo/allocations/reprioritization', 'POST /pmo/allocations/reprioritization-preview', 'POST /pmo/allocations/reprioritization-decision',
      'GET /settings/pmo-allocation', 'PUT /settings/pmo-allocation', 'GET /pmo/allocations/qualification-gaps', 'GET /pmo/allocations/qualification-waivers', 'POST /pmo/allocations/qualification-waivers', 'POST /pmo/allocations/qualification-waivers/:id/revoke', 'GET /pmo/allocations/qualification-exemptions', 'POST /pmo/allocations/qualification-exemptions', 'POST /pmo/allocations/qualification-exemptions/:id/revoke', 'GET /pmo/initiation-resource-drafts/initiation-ai-drafts', 'GET /pmo/initiation-resource-drafts/initiation-ai-drafts/:id', 'POST /pmo/initiation-resource-drafts/initiation-ai-drafts', 'POST /pmo/initiation-resource-drafts/initiation-ai-drafts/:id/transition', 'POST /pmo/allocations/initiation-ai-draft', 'POST /pmo/allocations/initiation-assessment', 'POST /pmo/allocations/roles',
      'GET /pmo/allocations',
      'POST /pmo/allocations', 'GET /pmo/allocations/:id', 'POST /pmo/allocations/:id/commit',
      'POST /pmo/allocations/:id/release', 'POST /pmo/allocations/:id/cancel', 'POST /pmo/allocations/:id/resolve',
      'GET /pmo/allocations/export', 'GET /pmo/allocations/conflicts', 'GET /pmo/allocations/skills/:person_id/:skill',
      'POST /pmo/allocations/simulate', 'POST /pmo/allocations/reallocation-preview', 'GET /pmo/allocation-simulations',
      'POST /pmo/allocation-simulations', 'GET /pmo/allocation-simulations/:id', 'PUT /pmo/allocation-simulations/:id',
      'DELETE /pmo/allocation-simulations/:id', 'GET /photo-slots/daily-plan', 'POST /photo-slots/daily-plan/files',
      'DELETE /photo-slots/daily-plan/:id/files/:fid', 'GET /photo-slots/status-update', 'POST /photo-slots/status-update/files',
      'DELETE /photo-slots/status-update/:id/files/:fid', 'GET /settings/data-quality', 'PUT /settings/data-quality',
      'GET /reports/data-quality', 'GET /settings/data-quality/trends', 'PUT /settings/data-quality/trends',
      'GET /settings/data-quality/anomaly', 'PUT /settings/data-quality/anomaly',
      'GET /reports/data-quality/trend', 'GET /reports/data-quality/trend.csv', 'GET /reports/data-quality/alerts',
      'POST /reports/data-quality/snapshots/prune', 'GET /reports/data-quality/anomalies',
      'POST /reports/data-quality/anomalies/:id/acknowledge', 'GET /media/settings', 'PUT /media/settings',
      'GET /media/items', 'GET /media/facets', 'GET /media/items/:kind/:id/thumbnail',
      'GET /media/geo/settings', 'PUT /media/geo/settings', 'GET /media/geo/status',
      'POST /media/geo/scan', 'POST /media/exports', 'GET /media/exports/:id',
      'GET /media/exports/:id/download', 'GET /media/annotations', 'GET /media/annotations/:id',
      'POST /media/annotations', 'POST /media/annotations/:id/decide', 'POST /media/annotations/:id/resolve',
      'POST /media/annotations/:id/link-task', 'GET /settings/dashboard-target-policy', 'PUT /settings/dashboard-target-policy',
      'GET /settings/warehouse-lots', 'PUT /settings/warehouse-lots', 'GET /warehouse/stock/lots',
      'GET /warehouse/lots/suggest', 'GET /settings/security-locks', 'PUT /settings/security-locks',
      'GET /settings/access-explanation', 'GET /settings/access-review', 'GET /settings/view-log-settings',
      'PUT /settings/view-log-settings', 'GET /settings/view-log', 'GET /settings/security-pages-access',
      'GET /settings/security-role-access', 'PUT /settings/security-role-access', 'POST /email-in',
      'GET /settings/email-in-settings', 'PUT /settings/email-in-settings', 'GET /settings/email-in-drafts',
      'POST /settings/email-in-drafts/:id/review', 'GET /settings/download-locks', 'PUT /settings/download-locks',
      'GET /settings/api-tokens', 'PUT /settings/api-tokens', 'GET /me/api-tokens',
      'POST /me/api-tokens', 'POST /me/api-tokens/:id/revoke', 'GET /settings/support-access',
      'PUT /settings/support-access', 'GET /support-access', 'POST /support-access',
      'POST /support-access/revoke-all', 'POST /support-access/:id/revoke', 'GET /settings/guest-access',
      'PUT /settings/guest-access', 'GET /guests', 'POST /guests',
      'POST /guests/:user_id/expiry', 'POST /guests/:user_id/end', 'GET /settings/new-device-code',
      'PUT /settings/new-device-code', 'POST /settings/new-device-code/bypass', 'GET /settings/passkeys',
      'PUT /settings/passkeys', 'GET /me/passkeys', 'POST /me/passkeys/register/options',
      'POST /me/passkeys/register/verify', 'DELETE /me/passkeys/:id', 'POST /users/:id/passkeys/revoke',
      'PUT /settings/identity/logo', 'PATCH /settings/identity/logo', 'PATCH /settings/identity/logo/display',
      'PUT /settings/identity/product-name', 'GET /ui/public/product-name', 'GET /ui/public/manifest',
      'GET /ui/public/identity', 'GET /ui/public/logo/:purpose', 'GET /ui/assets/:key',
      'GET /settings/dashboard-finance-readers', 'PUT /settings/dashboard-finance-readers', 'POST /sites/workflow-locks',
      'PUT /sites/:id/workflow-locks', 'GET /master-import/runs/:id/sites', 'GET /import-batches/:id/sites',
      'GET /settings/calendars', 'GET /settings/holidays', 'POST /settings/holidays',
      'PATCH /settings/holidays/:id', 'DELETE /settings/holidays/:id', 'POST /settings/holidays/:id/confirm',
      'PUT /settings/weekend-days', 'POST /tasks/:task_id/delay-periods/:period_id/decision', 'GET /tasks/:task_id/checklist',
      'GET /time/week', 'PUT /time/entries', 'POST /time/week/submit',
      'POST /time/week/decide', 'GET /time/team', 'POST /time/timer/start',
      'POST /time/timer/stop', 'POST /tasks/:task_id/checklist', 'PATCH /tasks/:task_id/checklist/:item_id',
      'DELETE /tasks/:task_id/checklist/:item_id', 'DELETE /matrix/cells/:id', 'PUT /registers/hlc/records/:id/purchase-requests',
      'GET /registers/dismantle/order-options', 'GET /registers/dismantle/rn-options', 'GET /registers/warehouse/order-options',
      'GET /registers/car_dispatcher/order-options', 'GET /registers/financial_advances/order-options', 'GET /registers/issues/order-options',
      'GET /registers/change_control/order-options', 'GET /registers/quality/order-options', 'GET /registers/financial_advances/advance-options',
      'GET /registers/site-relations/:site_id', 'GET /registers/site-linked/:site_id', 'GET /registers/links/orphans',
      'GET /registers/links/health', 'GET /registers/:key/links', 'GET /registers/:key/link-suggest/:field',
      'GET /registers/:key/link-options/:field', 'GET /registers/:key/link-derive/:field', 'GET /registers/:key/save-warnings',
      'GET /registers/invoices/order-options', 'GET /registers/invoices/supplier-options', 'GET /settings/register-rules',
      'PUT /settings/register-rules/:key', 'GET /settings/task-source-rules', 'PUT /settings/task-source-rules',
      'GET /settings/register-links', 'GET /settings/register-links/check', 'PUT /settings/register-links',
      'GET /settings/link-fills', 'PUT /settings/link-fills', 'GET /settings/register-link-derive',
      'PUT /settings/register-link-derive', 'GET /settings/register-state', 'PUT /settings/register-state/:key',
      'GET /registers/issues/risk-options', 'GET /registers/risks/:entity_id/issues', 'POST /registers/risks/:entity_id/create-issues',
      'GET /registers/procurement/:entity_id/receipts', 'GET /registers/:key/:entity_id/related', 'GET /entities/:kind/:id/related',
      'GET /entity-kinds',
      'PATCH /settings/entity-kinds/:kind', 'GET /link-types', 'PATCH /settings/link-types/:code', 'GET /record-links', 'GET /file-sources',
      'PATCH /settings/file-sources/:source', 'GET /files', 'GET /registers/contractor-companies', 'POST /registers/hlc/legacy-migration', 'GET /registers/:key/fields',
      'POST /registers/:key/fields', 'PUT /registers/:key/fields-order', 'GET /registers/:key/fields/:code/impact', 'PATCH /registers/:key/fields/:code',
      'PUT /registers/:key/fields/:code/default', 'PUT /registers/:key/fields/:code/prefill-from-last', 'PUT /registers/:key/fields/:code/warn-duplicates',
      'DELETE /registers/:key/fields/:code', 'POST /registers/:key/sections', 'PATCH /registers/:key/sections/:id', 'DELETE /registers/:key/sections/:id',
      'PATCH /registers/:key', 'POST /registers/:key/records/:id/transfer', 'POST /registers/:key/records/:id/lock', 'DELETE /registers/:key/records/:id/lock',
      'POST /registers/:key/columns/:field/lock', 'DELETE /registers/:key/columns/:field/lock', 'GET /search', 'POST /search/site-ids', 'GET /settings/site-merge/preview',
      'POST /settings/site-merge', 'GET /settings/contractor-merge/preview', 'POST /settings/contractor-merge', 'GET /settings/contractor-merge/log',
      'GET /settings/gecol-order-warnings', 'PUT /settings/gecol-order-warnings', 'GET /settings/derive-rules', 'PUT /settings/derive-rules', 'GET /settings/ready-notify',
      'PUT /settings/ready-notify', 'GET /settings/structural-freeze', 'PUT /settings/structural-freeze', 'POST /settings/structural-freeze/lift', 'GET /site-master/sections',
      'GET /site-master/:menu/rows', 'PATCH /site-master/columns/:ord/sections', 'GET /site-master/columns', 'POST /site-master/columns', 'GET /site-master/columns/:ord',
      'PATCH /site-master/columns/:ord', 'DELETE /site-master/columns/:ord', 'POST /site-master/columns/:ord/type-preview', 'POST /site-master/columns/:ord/deactivate',
      'POST /site-master/columns/:ord/reactivate', 'GET /custom-fields', 'GET /custom-fields/:id', 'POST /custom-fields', 'PATCH /custom-fields/:id',
      'GET /site-master/sites/:siteId/sources', 'POST /sites/:id/admin-edits', 'GET /sites/:id/admin-edits', 'GET /settings/sla-rules', 'PUT /settings/ask-features', 'GET /settings/ask-features', 'GET /ask/shared/:token', 'POST /ask/extensions', 'POST /ask', 'GET /ask/features', 'GET /settings/sla-tasks',
      'PUT /settings/sla-tasks/:task_code/no-sla', 'GET /issues/stopped-rows', 'GET /settings/issue-task-map', 'PUT /settings/issue-task-map/:task_code',
      'GET /settings/sla-rule-sets', 'POST /settings/sla-rule-sets', 'GET /settings/sla-rule-sets/:id', 'PATCH /settings/sla-rule-sets/:id',
      'POST /settings/sla-rule-sets/:id/preview', 'POST /settings/sla-rule-sets/:id/publish', 'POST /users/:id/purge', 'GET /workflow/versions', 'POST /workflow/versions',
      'GET /workflow/versions/:version', 'GET /dashboard/warehouse-stock', 'PUT /workflow/versions/:version', 'PUT /workflow/versions/:version/lock-mode',
      'POST /workflow/versions/:version/remove', 'GET /workflow/version-archive', 'POST /workflow/version-archive/:id/restore', 'POST /workflow/versions/:version/delete',
      'POST /workflow/versions/:version/discard', 'POST /workflow/versions/:version/migrations', 'POST /workflow/site-migrations/:id/revert',
      'POST /workflow/versions/:version/publish', 'POST /workflow/versions/:version/tasks', 'POST /workflow/versions/:version/tasks/insert-preview',
      'POST /workflow/versions/:version/tasks/insert', 'GET /workflow/versions/:version/sla-weight', 'GET /workflow/versions/:version/weight-totals',
      'PUT /workflow/versions/:version/tasks/:task/sla-rule', 'POST /workflow/versions/:version/tasks/:task/sla-rules/:rule/remove',
      'PUT /workflow/versions/:version/tasks/:task/estimate', 'PUT /workflow/versions/:version/tasks/:task/weight', 'PUT /workflow/versions/:version/tasks/:task/closing',
      'PUT /workflow/versions/:version/tasks/:task/successors', 'PATCH /workflow/versions/:version/tasks/:task', 'PUT /workflow/versions/:version/tasks/:task/predecessors',
      'PUT /workflow/versions/:version/milestones/:code/task-order', 'PATCH /workflow/versions/:version/milestones/:code', 'PATCH /workflow/versions/:version/gates/:code',
      'POST /workflow/versions/:version/migration-preview', 'GET /workflow/site-migrations', 'GET /settings/task-definitions', 'GET /boards/sites', 'GET /boards/tasks',
      'GET /settings/kanban-wip', 'PUT /settings/kanban-wip', 'GET /settings/dashboard', 'PUT /settings/dashboard', 'GET /settings/dashboard/snapshot-schedule',
      'PUT /settings/dashboard/snapshot-schedule', 'GET /settings/dashboard/tab-activities', 'PUT /settings/dashboard/tab-activities', 'GET /settings/dashboard/progress-rag',
      'PUT /settings/dashboard/progress-rag', 'GET /settings/dashboard/portfolio-exceptions', 'PUT /settings/dashboard/portfolio-exceptions',
      'GET /settings/dashboard/portfolio-insight', 'PUT /settings/dashboard/portfolio-insight', 'GET /portfolio/insight', 'GET /portfolio/insight/stakeholder-engagement',
      'GET /portfolio/insight/benchmark', 'GET /portfolio/insight/capability-map', 'GET /portfolio/insight/contractor-360', 'GET /portfolio/insight/coverage-layer',
      'GET /portfolio/insight/lessons', 'POST /portfolio/insight/:kind', 'GET /project-portfolios/rollup', 'GET /project-portfolios', 'GET /settings/pmo-type',
      'PUT /settings/pmo-type', 'GET /settings/rag-thresholds', 'PUT /settings/rag-thresholds', 'GET /settings/dashboard/site-complexity-weighting',
      'PUT /settings/dashboard/site-complexity-weighting', 'GET /settings/integrations/outbound', 'PUT /settings/integrations/outbound/enabled',
      'POST /settings/integrations/outbound/destinations', 'PUT /settings/integrations/outbound/destinations/:id',
      'POST /settings/integrations/outbound/destinations/:id/archive', 'GET /settings/integrations/outbound/deliveries', 'GET /settings/integrations/github/repos',
      'POST /settings/integrations/github/repos', 'DELETE /settings/integrations/github/repos/:id', 'GET /integrations/github/links', 'POST /integrations/github/webhook',
      'GET /settings/integrations/outbound/channels', 'PUT /settings/integrations/outbound/channels/:key', 'POST /settings/integrations/outbound/channels/custom',
      'POST /settings/integrations/outbound/destinations/:id/test', 'POST /settings/integrations/outbound/deliveries/:id/requeue', 'GET /settings/integrations/inbound',
      'PUT /settings/integrations/inbound/sources/:id', 'POST /settings/integrations/inbound/sources', 'POST /settings/integrations/inbound/sources/:id/archive',
      'PUT /settings/integrations/inbound/sources/:id/pull', 'POST /settings/integrations/inbound/sources/:id/keys', 'POST /settings/integrations/inbound/sources/:id/preview',
      'GET /settings/integrations/inbound/sources/:id/requests', 'POST /settings/integrations/inbound/requests/:id/retry',
      'POST /settings/integrations/inbound/keys/:keyId/revoke', 'POST /settings/integrations/inbound/sources/:id/mode',
      'GET /settings/integrations/inbound/sources/:id/proposals', 'POST /settings/integrations/inbound/proposals/:id/decide',
      'GET /settings/integrations/inbound/sources/:id/files', 'POST /settings/integrations/inbound/files/:id/attach', 'POST /settings/integrations/inbound/files/:id/discard',
      'POST /inbound/:code/files', 'POST /inbound/:code', 'GET /settings/integrations/external', 'PUT /settings/integrations/external/:kind',
      'POST /settings/integrations/external/:kind/sync/links', 'GET /settings/integrations/external/:kind/sync/links',
      'POST /settings/integrations/external/:kind/sync/links/:id/push', 'POST /settings/integrations/external/teams/notify',
      'GET /settings/integrations/external/teams/messages', 'POST /integrations/teams/webhook', 'POST /scim/v2/Users', 'PUT /scim/v2/Users/:id', 'PATCH /scim/v2/Users/:id', 'GET /scim/v2/Users/:id',
      'GET /scim/v2/Users', 'DELETE /scim/v2/Users/:id', 'GET /scim/v2/Groups', 'POST /integrations/esign/envelopes', 'GET /integrations/esign/envelopes',
      'GET /integrations/esign/envelopes/:id', 'POST /integrations/esign/envelopes/:id/send', 'POST /integrations/esign/callback', 'POST /integrations/sync/:kind/webhook',
      'GET /releases', 'GET /releases/hub', 'POST /releases', 'PUT /releases/:id', 'POST /releases/:id/items', 'GET /settings/dashboard/forecast-window',
      'PUT /settings/dashboard/forecast-window', 'GET /settings/warranty-default-months', 'PUT /settings/warranty-default-months', 'GET /settings/weather',
      'PUT /settings/weather', 'GET /weather/forecast', 'GET /warranty-dlp/default-months', 'GET /settings/dashboard/curve-source', 'PUT /settings/dashboard/curve-source',
      'GET /dashboard/progress-curve', 'GET /settings/dashboard/forecast-method', 'PUT /settings/dashboard/forecast-method', 'GET /settings/dashboard/health-bands',
      'PUT /settings/dashboard/health-bands', 'GET /dashboard/flow', 'GET /settings/dashboard/flow', 'PUT /settings/dashboard/flow', 'GET /settings/change-log',
      'GET /settings/goals', 'PUT /settings/goals', 'GET /goals/progress', 'GET /pmo/portfolios', 'POST /pmo/portfolios', 'GET /pmo/portfolios/:id', 'PUT /pmo/portfolios/:id',
      'GET /pmo/portfolios/:id/projects', 'GET /pmo/portfolios/:id/rollup', 'GET /pmo/portfolios/:id/members', 'POST /pmo/portfolios/:id/members',
      'POST /pmo/portfolios/:id/members/remove', 'GET /pmo/portfolios/:id/sites', 'GET /pmo/projects', 'POST /pmo/projects', 'GET /pmo/projects/:id', 'PUT /pmo/projects/:id',
      'GET /pmo/projects/:id/strategic-fit', 'POST /pmo/projects/:id/sites', 'POST /pmo/projects/:id/sites/remove', 'POST /pmo/projects/:id/terminate',
      'GET /pmo/member-projects', 'GET /pmo/regions', 'GET /pmo/regions/:id/sites', 'GET /pmo/strategies', 'POST /pmo/strategies', 'GET /pmo/strategies/:id',
      'PUT /pmo/strategies/:id', 'GET /pmo/strategies/:id/goals', 'POST /pmo/strategies/:id/goals', 'POST /pmo/strategies/:id/goals/remove', 'GET /pmo/terminations/:id',
      'POST /pmo/terminations/:id/rerun', 'POST /pmo/rebalance-runs', 'GET /pmo/rebalance-runs/:id', 'GET /pmo/metrics/definitions', 'GET /pmo/metrics/:key/value',
      'POST /pmo/metrics/compute', 'GET /pmo/reconciliation', 'GET /pmo/benefit-goal-links', 'POST /pmo/benefit-goal-links', 'GET /pmo/benefit-reviews',
      'POST /pmo/benefit-reviews', 'GET /pmo/contractor-check', 'GET /pmo/alerts', 'GET /settings/pmo', 'PUT /settings/pmo', 'GET /settings/pm-schedules',
      'PUT /settings/pm-schedules', 'POST /pm-schedules/:id/generate', 'GET /dashboard/extras', 'GET /dashboard/issues-trend', 'GET /dashboard/on-air-board',
      'GET /dashboard/ops', 'GET /settings/dashboard/custom-widgets', 'PUT /settings/dashboard/custom-widgets', 'GET /dashboard/custom-widgets/:code',
      'PUT /dashboard/pipeline-variant', 'POST /project-status/manual-items/:item_code/plan', 'GET /documents/grid', 'GET /documents/grid/view', 'PUT /documents/grid/view',
      'POST /sites/:site_id/document-overrides', 'POST /document-overrides/:override_id/revert', 'POST /files/:file_id/move', 'POST /document-library/:doc_type_id/delete',
      'GET /registers/:key/records/:id/time-in-state', 'GET /reports/state-durations', 'GET /users/invitations', 'POST /users/invitations', 'POST /users/invitations/:id/resend',
      'POST /users/invitations/:id/revoke', 'GET /invitations/:token', 'POST /invitations/:token/accept', 'GET /public/intake/:token', 'POST /public/intake/:token',
      'GET /intake-forms', 'POST /intake-forms', 'GET /intake-forms/:id/submissions', 'PATCH /intake-forms/:id', 'POST /intake-forms/:id/replace-link',
      'DELETE /intake-forms/:id', 'POST /registers/car_dispatcher/records/:id/extend', 'POST /registers/financial_advances/records/:id/top-up', 'GET /fleet/availability',
      'POST /field-trips', 'GET /field-trips/open', 'GET /field-trips/status', 'POST /field-trips/escalate', 'GET /registers/procurement/records/:id/readiness',
      'POST /list-catalogues/:code/values/import', 'GET /entity-locks', 'POST /entity-locks/columns/:x/:x', 'DELETE /entity-locks/columns/:x/:x', 'POST /entity-locks/:x/:x',
      'DELETE /entity-locks/:x/:x', 'GET /warehouse/item-columns', 'POST /warehouse/item-columns', 'PATCH /warehouse/item-columns/:code', 'GET /warehouse/items',
      'POST /warehouse/items', 'GET /warehouse/items/:id', 'PATCH /warehouse/items/:id', 'DELETE /warehouse/items/:id', 'GET /warehouse/stock', 'GET /warehouse/gate-log',
      'POST /warehouse/gate-log', 'GET /warehouse/demand', 'GET /warehouse/movements', 'POST /warehouse/movements', 'GET /warehouse/movements/:id',
      'POST /warehouse/movements/:id/cancel', 'GET /as-built/items', 'POST /as-built/items', 'GET /as-built/items/:id', 'PATCH /as-built/items/:id', 'POST /tasks/:id/overrides',
      'POST /overrides/:override_id/revert', 'GET /me/tasks', 'GET /me/menu-counts', 'GET /me/day', 'GET /me/tasks.ics', 'GET /settings/comment-threads',
      'PUT /settings/comment-threads', 'GET /exports/parts', 'POST /exports/master', 'GET /exports/master', 'GET /exports/master/:id/download', 'GET /exports/schedules',
      'PUT /exports/schedules', 'DELETE /exports/schedules/:id', 'POST /exports/schedules/test-send', 'POST /exports/schedules/:id/transfer', 'GET /exports/schedules/calendar', 'GET /exports/calendar/settings', 'PUT /exports/calendar/settings', 'GET /exports/subscriptions', 'PUT /exports/subscriptions', 'DELETE /exports/subscriptions/:id', 'GET /exports/unattended', 'PUT /exports/unattended', 'GET /settings/dlp', 'POST /settings/dlp/versions',
      'GET /settings/table-display', 'PUT /settings/table-display', 'GET /settings/ui-features', 'PUT /settings/ui-features', 'GET /settings/engine/constants',
      'GET /settings/engine/defaults', 'GET /settings/engine/where-used', 'GET /settings/engine/search', 'PUT /settings/engine/value', 'DELETE /settings/engine/value',
      'GET /mailbox/module', 'PUT /mailbox/module', 'GET /mailbox/account', 'PUT /mailbox/account', 'DELETE /mailbox/account', 'POST /mailbox/sync', 'GET /mailbox/messages',
      'GET /mailbox/messages/:id', 'POST /mailbox/messages/:id/read', 'POST /mailbox/send', 'GET /mailbox/sync-log', 'GET /mailbox/shared', 'PUT /mailbox/shared',
      'GET /mailbox/shared/:id/items', 'POST /mailbox/shared/:id/items', 'POST /mailbox/shared/items/:id/claim', 'POST /mailbox/shared/items/:id/done',
      'GET /settings/idle-task-alert', 'PUT /settings/idle-task-alert', 'GET /settings/expiry-radar', 'PUT /settings/expiry-radar',
      'GET /settings/notification-policy/catalogue', 'GET /settings/notification-policy', 'PUT /settings/notification-policy', 'GET /settings/notifications-module',
      'PUT /settings/notifications-module', 'POST /settings/holidays/import', 'GET /daily-plans', 'GET /daily-plans/needs-action', 'GET /daily-plans/export',
      'POST /daily-plans/import', 'GET /daily-plans/:date/regions/:regionId/history', 'GET /daily-plans/:date/regions/:regionId/triage',
      'POST /daily-plans/:date/regions/:regionId/claim', 'DELETE /daily-plans/:date/regions/:regionId/claim', 'POST /daily-plans/:date/regions/:regionId/triage',
      'GET /warehouse/items/:id/history', 'POST /daily-plans/:date/regions/:regionId/sites', 'PATCH /daily-plans/:date/regions/:regionId/sites/:siteId',
      'DELETE /daily-plans/:date/regions/:regionId/sites/:siteId', 'POST /daily-plans/:date/regions/:regionId/lock', 'POST /daily-plans/:date/regions/:regionId/unlock',
      'GET /settings/daily-plan', 'PUT /settings/daily-plan', 'GET /absences', 'POST /absences', 'GET /absences/:id', 'PATCH /absences/:id', 'DELETE /absences/:id',
      'GET /reassignments/alerts', 'GET /reassignments/eligible-users', 'POST /tasks/reassign', 'POST /tasks/:id/act-on-behalf', 'GET /staff-registry', 'POST /staff-registry',
      'GET /staff-registry/visibility', 'PUT /staff-registry/visibility', 'POST /staff-registry/bulk-deactivate', 'GET /staff-registry/import/template',
      'POST /staff-registry/import', 'GET /staff-registry/:employeeId', 'PATCH /staff-registry/:employeeId', 'POST /staff-registry/:employeeId/deactivate',
      'POST /staff-registry/:employeeId/reactivate', 'GET /users/:id/effective-access', 'GET /users/:id/mfa-exemption', 'PUT /users/:id/mfa-exemption',
      'POST /users/:id/mfa-exemption/revoke', 'POST /groups', 'POST /me/notify-admins', 'POST /auth/employee-id', 'GET /settings/data-reset',
      'PUT /settings/data-reset/settings', 'POST /settings/data-reset/requests', 'GET /settings/data-reset/plan', 'GET /settings/data-reset/narrow-options',
      'GET /settings/data-reset/requests/:id', 'POST /settings/data-reset/requests/:id/approve', 'POST /settings/data-reset/requests/:id/cancel',
      'POST /settings/data-reset/requests/:id/run', 'POST /settings/data-reset/requests/:id/retry-files', 'POST /settings/data-reset/requests/:id/archive',
      'GET /settings/data-reset/requests/:id/archive/download', 'GET /library/forms', 'POST /library/forms/:id/preview', 'POST /library/forms/:id/generate',
      'GET /library/generated/:id/download', 'POST /library/generated/:id/void', 'GET /settings/wiki-pages', 'PUT /settings/wiki-pages', 'GET /wiki', 'POST /wiki',
      'GET /wiki/stale', 'GET /wiki/:id', 'PUT /wiki/:id', 'POST /wiki/:id/verify', 'POST /wiki/:id/hide', 'GET /library/archive', 'GET /library/archive/rows',
      'POST /library/archive/zip', 'GET /library/form-templates', 'POST /library/form-templates', 'GET /library/form-templates/:id/html',
      'POST /library/form-templates/:id/approve', 'POST /library/form-templates/:id/retire', 'GET /settings/library-archive', 'PUT /settings/library-archive',
      'GET /settings/document-marks', 'PUT /settings/document-marks/:code', 'GET /legal-holds', 'POST /legal-holds', 'POST /legal-holds/:id/release',
      'GET /settings/structure-policy', 'PUT /settings/structure-policy', 'GET /structure-proposals', 'POST /structure-proposals', 'POST /structure-proposals/upload',
      'GET /structure-proposals/:id', 'GET /structure-proposals/:id/differences', 'POST /structure-proposals/:id/decision', 'POST /structure-proposals/:id/revert',
      'GET /settings/party-type-map', 'PUT /settings/party-type-map', 'GET /settings/company-document-types', 'PUT /settings/company-document-types',
      'GET /companies/compliance', 'GET /companies/:id/compliance', 'GET /companies/:id/contacts', 'POST /companies/:id/contacts', 'PATCH /companies/:id/contacts/:contact_id',
      'GET /companies/:id/documents', 'POST /companies/:id/documents', 'PATCH /companies/:id/documents/:doc_id', 'GET /companies/:id/documents/:doc_id/file',
      'GET /settings/company-onboarding-items', 'PUT /settings/company-onboarding-items', 'GET /companies/onboarding', 'POST /companies/onboarding-bulk',
      'POST /companies/import', 'GET /companies/:id/onboarding', 'PUT /companies/:id/onboarding/:item',
      'GET /bi/datasets/:x', 'GET /settings/integration/global', 'PUT /settings/integration/global',
      'GET /settings/integration/connectors', 'POST /settings/integration/connectors', 'GET /settings/integration/links',
      'POST /settings/integration/links', 'PUT /settings/integration/links/:id', 'POST /settings/integration/links/:id/archive',
      'GET /settings/integration/identities', 'POST /settings/integration/identities', 'POST /settings/integration/identities/:id/revoke',
      'PUT /settings/integration/links/:id/value-maps', 'GET /settings/integration/subscriptions', 'POST /settings/integration/subscriptions',
      'PUT /settings/integration/subscriptions/:id', 'POST /settings/integration/subscriptions/:id/archive', 'GET /settings/integration/templates',
      'POST /settings/integration/templates', 'PUT /settings/integration/templates/:id', 'POST /settings/integration/templates/:id/archive',
      'PUT /settings/integration/inbound-sources/:id/link', 'GET /integration/links', 'GET /integration/runs',
      'POST /integration/links/:id/run-now', 'GET /integration/journal', 'GET /integration/dead-letter',
      'POST /integration/deliveries/:id/requeue', 'POST /integration/deliveries/:id/discard', 'POST /integration/links/:id/pause',
      'POST /integration/links/:id/silence', 'GET /integration/links/:id/policies', 'PUT /integration/links/:id/policies',
      'GET /integration/reconciliation', 'GET /integration/graph', 'GET /integration/ownership',
      'PUT /integration/ownership', 'GET /integration/conflicts', 'POST /integration/conflicts/:id/resolve',
      'GET /integration/health', 'GET /integration/links/:id/health', 'GET /integration/runs/:id/rollback-preview',
      'POST /integration/runs/:id/rollback', 'GET /integration/record-refs', 'GET /integration/records/:id/provenance',
      'GET /integration/attachments', 'POST /integration/links/:id/reconcile', 'GET /integration/feeds/delta',
      'GET /integration/feeds/tombstones', 'GET /bi/odata/:x', 'GET /bi/odata/:x/$count',
      'GET /settings/due-date-escalation', 'PUT /settings/due-date-escalation', 'GET /contract-lifecycle/summary',
      'GET /contract-lifecycle/expiry', 'GET /contract-lifecycle', 'GET /contract-lifecycle/:id',
      'POST /contract-lifecycle', 'PUT /contract-lifecycle/:id', 'POST /contract-lifecycle/:id/transition',
      'POST /contract-lifecycle/:id/amendments', 'PUT /contract-lifecycle/:id/amendments/:amendmentId', 'POST /contract-lifecycle/:id/amendments/:amendmentId/approve',
      'POST /contract-lifecycle/:id/amendments/:amendmentId/reject', 'POST /contract-lifecycle/:id/amendments/:amendmentId/apply', 'POST /contract-lifecycle/:id/renewal/start',
      'POST /contract-lifecycle/:id/renewal/complete', 'GET /construction/settings', 'PUT /construction/settings',
      'GET /construction', 'GET /construction/deadlines', 'POST /construction/:kind',
      'GET /site-esg-asset/settings', 'PUT /site-esg-asset/settings', 'GET /site-esg-asset',
      'GET /site-esg-asset/esg', 'GET /site-esg-asset/assets', 'POST /site-esg-asset/:kind',
      'GET /settings/pmo-finance', 'PUT /settings/pmo-finance', 'GET /pmo-finance/funding',
      'POST /pmo-finance/funding', 'PUT /pmo-finance/funding/:id', 'POST /pmo-finance/funding/:id/disbursements',
      'GET /pmo-finance/fx-rates', 'POST /pmo-finance/fx-rates', 'GET /pmo-finance/cost-classes',
      'POST /pmo-finance/cost-classes',
      'GET /pmo-finance/ledger', 'POST /pmo-finance/ledger/entries', 'POST /pmo-finance/ledger/entries/:entryId/matches',
      'POST /pmo-finance/ledger/matches/:matchId/unmatch', 'GET /pmo-finance/ledger/reconciliation', 'GET /pmo-demands',
      'GET /pmo-demands/:x', 'GET /pmo-funding-scenarios', 'GET /pmo-funding-scenarios/:x',
      'GET /settings/pmo-demand', 'POST /pmo-demands', 'POST /pmo-demands/:x/decide',
      'POST /pmo-demands/:x/score', 'POST /pmo-demands/:x/withdraw', 'POST /pmo-funding-scenarios',
      'PUT /settings/pmo-demand', 'GET /pmo/stage-gates/decision-rights', 'GET /pmo/stage-gates/decisions',
      'GET /pmo/stage-gates/maturity', 'GET /pmo/stage-gates/settings', 'GET /pmo/stage-gates/state',
      'POST /pmo/stage-gates/decisions', 'POST /pmo/stage-gates/definitions', 'POST /pmo/stage-gates/maturity/assessments',
      'PUT /pmo/stage-gates/settings/maturity', 'GET /pmo-reports/metrics', 'GET /pmo-reports/metrics/:x',
      'PUT /pmo-reports/metrics/:x', 'DELETE /pmo-reports/metrics/:x', 'GET /pmo-reports/metrics/:x/value',
      'GET /pmo-reports/metrics/:x/drill', 'GET /pmo-reports/portfolio', 'GET /pmo-reports/settings',
      'PUT /pmo-reports/settings', 'GET /pmo-reports/schedules', 'PUT /pmo-reports/schedules',
      'DELETE /pmo-reports/schedules/:x', 'POST /pmo-reports/schedules/:x/run', 'GET /pmo-reports/runs',
      'GET /pmo-reports/runs/:x', 'GET /bi/odata/$metadata', 'POST /project-portfolios',
      'POST /project-portfolios/assign',
      'GET /document-library', 'POST /document-library', 'GET /document-library/:id', 'PATCH /document-library/:id', 'POST /document-library/:id/publish', 'GET /document-library/:id/versions',
      'GET /document-library/:id/blank-form', 'POST /document-library/:id/blank-form', 'GET /settings/team-scope-match', 'PUT /settings/team-scope-match', 'GET /settings/contractor-rules', 'PUT /settings/contractor-rules',
      'GET /settings/resolved', 'GET /settings/scoped', 'PUT /settings/scoped', 'DELETE /settings/scoped', 'GET /settings/company-score', 'PUT /settings/company-score',
      'GET /settings/company-score/custom-factors', 'PUT /settings/company-score/custom-factors', 'POST /reports/company-score/freeze', 'GET /reports/company-score/history', 'GET /companies/:id/score/history', 'GET /reports/company-score',
      'GET /companies/:id/score', 'POST /companies/:id/score/adjustment', 'GET /reports/team-scope-mismatch', 'GET /reports/contractors-completeness', 'GET /reports/gecol-hlc-counts', 'GET /reports/contractor-performance',
      'GET /settings/contractor-performance', 'PUT /settings/contractor-performance', 'GET /settings/partial-credit', 'PUT /settings/partial-credit', 'GET /settings/alert-rules', 'GET /settings/alert-rules/link-orphans',
      'GET /settings/alert-rules/runs', 'GET /settings/alert-rules/:id/dry-run', 'GET /settings/alert-rules/:id/log', 'POST /settings/alert-rules', 'PUT /settings/alert-rules/:id', 'GET /settings/link-triggers',
      'GET /settings/automation-flows', 'GET /settings/automation-flows/:id/preview', 'GET /settings/automation-flows/:id/log', 'POST /settings/automation-flows', 'PUT /settings/automation-flows/:id', 'PUT /settings/automation-flows/governance-settings',
      'GET /settings/automation-flows/governance-preview', 'PUT /settings/automation-flows/orchestration-settings', 'POST /settings/link-triggers', 'PUT /settings/link-triggers/:id', 'POST /settings/link-triggers/:id/preview', 'GET /me/link-proposals',
      'POST /link-proposals/:id/apply', 'POST /link-proposals/:id/dismiss', 'GET /me/profile', 'GET /me/sessions', 'POST /me/sessions/revoke-others', 'POST /me/sessions/:id/revoke',
      'PATCH /me/profile', 'GET /admin/document-search-index', 'PUT /admin/document-search-index/ocr-enabled', 'GET /me/push', 'GET /me/calendar-feed', 'POST /me/calendar-feed',
      'DELETE /me/calendar-feed', 'GET /me/calendar-feed/:file', 'POST /me/push/subscribe', 'POST /me/push/unsubscribe', 'GET /me/notification-prefs', 'PUT /me/notification-prefs',
      'POST /me/notification-prefs/snooze', 'POST /me/notification-prefs/test', 'GET /me/notification-prefs/decisions', 'GET /admin/notification-personal', 'PUT /admin/notification-personal', 'GET /admin/notification-quiet-summary',
      'PUT /admin/notification-quiet-summary', 'GET /admin/notification-channel-failure', 'PUT /admin/notification-channel-failure', 'GET /admin/notification-alert-dedupe', 'PUT /admin/notification-alert-dedupe', 'GET /admin/notification-escalation',
      'PUT /admin/notification-escalation', 'GET /admin/web-push', 'PATCH /me/preferences', 'POST /me/password', 'POST /me/email-change', 'DELETE /me/email-change',
      'POST /me/two-factor/enrol/start', 'POST /me/two-factor/enrol/confirm', 'POST /me/two-factor/disable', 'GET /email-change-requests', 'POST /email-change-requests/:id/decide', 'PUT /users/:id/two-factor/enforced',
      'GET /audit-log', 'POST /audit-log/exports', 'GET /audit-log/exports/:id/download', 'GET /audit-log/archive', 'POST /audit-log/archive/exports', 'GET /audit-log/archive/exports/:id/download',
      'GET /audit-log/field-changes', 'GET /audit-log/field-history', 'GET /audit-log/integrity', 'GET /security-log', 'POST /security-log/exports', 'GET /security-log/exports/:id/download',
      'GET /security-log/integrity', 'GET /system-log', 'GET /sessions/active', 'POST /sessions/:id/revoke', 'POST /users/:id/sessions/revoke', 'GET /admin/sessions',
      'POST /admin/sessions/:id/end', 'GET /admin/job-runs', 'GET /admin/deployments', 'GET /admin/security-alerts', 'POST /admin/security-alerts/:id/ack', 'GET /settings/log-retention',
      'PUT /settings/log-retention', 'GET /settings/log-legal-hold', 'PUT /settings/log-legal-hold', 'GET /settings/security-alerts', 'PUT /settings/security-alerts', 'GET /reports/activity',
      'GET /admin/mail/status', 'POST /admin/mail/test', 'GET /admin/mail/outbox', 'POST /admin/mail/outbox/:id/retry', 'GET /admin/log-integrity/runs', 'POST /admin/log-integrity/runs',
      'GET /admin/log-integrity/runs/:id', 'GET /health', 'POST /csp-report', 'PATCH /sites/:id', 'GET /registers/:key/records/:id/slots', 'POST /registers/:key/records/:id/slots',
      'POST /registers/:key/records/:id/slots/:slotId/files', 'DELETE /registers/:key/records/:id/slots/:slotId/files/:fileId', 'GET /snag-types', 'POST /snag-types', 'PATCH /snag-types/:id', 'GET /sites/:id/snags',
      'POST /sites/:id/snags', 'GET /snags/:id', 'PATCH /snags/:id', 'POST /snags/:id/photos', 'DELETE /snags/:id/photos/:photoId', 'POST /snags/:id/submit',
      'POST /snags/:id/review', 'POST /snags/:id/approve', 'POST /snags/:id/reject', 'GET /sites/:id/applicability', 'POST /sites/:id/applicability/apply', 'POST /sites/:id/scope-exceptions',
      'POST /sites/:id/scope-exceptions/:exceptionId/revoke', 'GET /sites/:id/gate-events', 'GET /settings/scope-flags', 'PUT /settings/scope-flags', 'GET /settings/scenario-rules', 'PUT /settings/scenario-rules',
      'GET /settings/sla-master-columns', 'GET /settings/sla-e2e-bounds', 'PUT /settings/sla-e2e-bounds', 'GET /sites/:id/sla-e2e', 'GET /warehouse/dispatch-status', 'GET /warehouse/materials-flow',
      'GET /warehouse/dispatch-status/:id', 'GET /warehouse/pac-settings', 'PUT /warehouse/pac-settings', 'GET /warehouse/region-vendors', 'PUT /warehouse/region-vendors/:id', 'GET /warehouse/items/:id/suppliers',
      'PUT /warehouse/items/:id/suppliers/:pid', 'GET /warehouse/reorder-limits', 'PUT /warehouse/reorder-limits/:id', 'GET /warehouse/rma', 'GET /warehouse/rma/suppliers', 'GET /warehouse/rma/prefill',
      'POST /warehouse/rma', 'POST /warehouse/rma/:id/status', 'GET /warehouse/config-gaps', 'POST /warehouse/quarantine-exits', 'GET /settings/job-registry', 'PUT /settings/job-registry',
      'GET /settings/registry', 'GET /settings/registry/completeness', 'POST /settings/registry', 'PUT /settings/registry/:key', 'GET /number-sequences', 'POST /number-sequences',
      'PATCH /number-sequences/:id', 'POST /snags/:id/photos/:photoId/evidence', 'GET /snag-severities', 'PUT /snag-severities', 'GET /settings/documents-qc', 'PUT /settings/documents-qc',
      'GET /list-catalogues', 'POST /list-catalogues', 'GET /list-catalogues/:code', 'PATCH /list-catalogues/:code', 'POST /list-catalogues/:code/values', 'PATCH /list-catalogues/:code/values/:valueId',
      'DELETE /list-catalogues/:code/values/:valueId', 'GET /registers/:key/records/:id/legacy-conversion', 'POST /registers/:key/records/:id/legacy-conversion', 'POST /me/email-change/verify', 'POST /me/email-change/resend', 'POST /me/phone-change',
      'DELETE /me/phone-change', 'GET /me/attendance', 'GET /me/attendance/sites', 'POST /me/attendance/clock-in', 'POST /me/attendance/clock-out', 'GET /admin/attendance/config',
      'PUT /admin/attendance/config', 'GET /admin/attendance/daily', 'GET /admin/attendance/holidays', 'GET /admin/attendance/exceptions', 'GET /admin/attendance/approvals', 'GET /admin/attendance/payroll',
      'GET /admin/attendance/payroll.csv', 'POST /admin/attendance/entries/decide-many', 'POST /admin/attendance/entries/:id/decide', 'POST /admin/attendance/entries/:id/adjust', 'GET /phone-change-requests', 'POST /phone-change-requests/:id/decide',
      'POST /sites/:id/change-proposals', 'GET /saved-views', 'POST /saved-views', 'POST /saved-views/import', 'GET /saved-views/filter-fields', 'GET /saved-views/filter-fields/:field/values',
      'GET /projects', 'PUT /projects/default', 'GET /settings/multi-project', 'PUT /settings/multi-project', 'GET /portfolio/rollup', 'GET /settings/dashboard/portfolio',
      'PUT /settings/dashboard/portfolio', 'GET /saved-views/:id', 'PATCH /saved-views/:id', 'POST /saved-views/:id/deactivate', 'POST /saved-views/:id/restore', 'POST /saved-views/:id/transfer',
      'GET /saved-views/:id/versions', 'POST /presence/editing', 'POST /presence/editing/stop', 'GET /presence/editing', 'GET /me/dashboard-layout', 'PUT /me/dashboard-layout/:tab',
      'DELETE /me/dashboard-layout/:tab', 'GET /me/dashboard-templates', 'POST /me/dashboard-templates', 'POST /me/dashboard-templates/:id/apply', 'DELETE /me/dashboard-templates/:id', 'GET /me/home-pins',
      'POST /saved-views/:id/pin', 'POST /saved-views/:id/unpin', 'GET /me/default-views', 'POST /saved-views/:id/set-default', 'POST /saved-views/:id/clear-default', 'GET /labels',
      'POST /labels', 'GET /labels/links', 'PATCH /labels/:id', 'POST /labels/:id/archive', 'POST /labels/:id/assign', 'POST /labels/:id/unassign',
      'GET /record-templates', 'POST /record-templates', 'POST /record-templates/:id/archive', 'GET /me/drafts', 'GET /me/drafts/:key', 'PUT /me/drafts/:key',
      'DELETE /me/drafts/:key', 'POST /registers/quality/records/:id/cancel-snag', 'GET /registers/meetings/records/:id/carry-state', 'POST /registers/meetings/records/:id/carry-actions', 'POST /sites', 'GET /site-drafts',
      'GET /site-drafts/:id', 'PATCH /site-drafts/:id', 'DELETE /site-drafts/:id', 'POST /site-drafts/:id/submit', 'POST /site-drafts/:id/decide', 'GET /settings/calendar-confirmation',
      'PUT /settings/calendar-confirmation', 'GET /settings/calendar/reminder-days', 'PUT /settings/calendar/reminder-days', 'GET /settings/calendar/engine', 'PUT /settings/calendar/engine', 'GET /settings/mail-policy',
      'PUT /settings/mail-policy', 'GET /settings/approvals/limits', 'PUT /settings/approvals/limits', 'GET /settings/start-checklist', 'GET /settings/mail-notification-kinds', 'PUT /settings/mail-notification-kinds',
      'GET /settings/historical-waiver', 'PUT /settings/historical-waiver', 'GET /dashboard/site-map', 'GET /dashboard/activity-calendar', 'GET /dashboard/sparklines', 'GET /dashboard/alerts-strip',
      'GET /settings/imports', 'PUT /settings/imports', 'GET /settings/duplicate-rows', 'PUT /settings/duplicate-rows', 'GET /settings/imports/upload-policy', 'PUT /settings/imports/upload-policy',
      'GET /settings/imports/match', 'PUT /settings/imports/match', 'POST /settings/imports/match/test', 'GET /settings/imports/merge', 'PUT /settings/imports/merge', 'GET /settings/site-merge/log',
      'GET /settings/template-change-notice', 'PUT /settings/template-change-notice', 'GET /settings/nav-layout', 'PUT /settings/nav-layout', 'GET /settings/marketplace/approvals', 'PUT /settings/marketplace/approvals',
      'GET /settings/marketplace/requests', 'POST /settings/marketplace/requests', 'POST /settings/marketplace/requests/:id/withdraw', 'PUT /settings/marketplace/requests/:id/decision', 'POST /settings/marketplace/requests/:id/apply', 'GET /settings/marketplace/releases',
      'POST /settings/marketplace/releases', 'PUT /settings/marketplace/releases/:id/enabled', 'GET /settings/identity', 'PUT /settings/identity', 'GET /settings/field-forms', 'PUT /settings/field-forms',
      'POST /sites/:id/field-forms', 'GET /sites/:id/field-forms', 'GET /field-forms/:id/signature', 'GET /settings/login-page', 'PUT /settings/login-page', 'GET /settings/ops-limits',
      'PUT /settings/ops-limits', 'GET /settings/file-limits', 'PUT /settings/file-limits', 'GET /settings/connect-mobile-features', 'PUT /settings/connect-mobile-features', 'GET /settings/connect-mobile-push-keys',
      'PUT /settings/connect-mobile-push-keys', 'POST /settings/connect-mobile-signing-key/generate', 'POST /settings/connect-mobile-signing-key/import', 'GET /settings/connect-mobile-signing-key/state', 'POST /settings/connect-mobile-signing-key/export', 'GET /connect-mobile/app-releases',
      'GET /connect-mobile/devices', 'POST /connect-mobile/push/register', 'POST /connect-mobile/push/unregister', 'POST /connect-mobile/sync/actions', 'GET /settings/meeting-carry-over', 'PUT /settings/meeting-carry-over',
      'GET /settings/system-values/:group', 'PUT /settings/system-values/:group', 'GET /engines/status', 'GET /engines/search/corpora', 'POST /engines/search/corpora', 'GET /engines/search',
      'POST /engines/search/index', 'POST /engines/search/index/remove', 'GET /engines/scoring/profiles', 'POST /engines/scoring/profiles', 'POST /engines/scoring/evaluate', 'GET /engines/scoring/history',
      'GET /engines/contracts/schemas', 'POST /engines/contracts/schemas', 'POST /engines/contracts/validate', 'GET /engines/labels', 'POST /engines/labels', 'GET /engines/labels/drafts',
      'POST /engines/labels/drafts', 'POST /engines/labels/drafts/:id/review', 'POST /engines/scoring/schema/propose', 'GET /engines/labels/resolve', 'POST /engines/labels/resolve-batch', 'GET /engines/attachments/profiles',
      'POST /engines/attachments/profiles', 'POST /engines/attachments', 'GET /engines/attachments', 'POST /engines/attachments/:id/download-audit', 'POST /engines/attachments/:id/status', 'GET /settings/schedules',
      'PUT /settings/schedules', 'POST /settings/schedules/run-now', 'GET /settings/training-mode', 'PUT /settings/training-mode', 'GET /settings/masked-fields', 'PUT /settings/masked-fields',
      'GET /settings/bi-feed', 'PUT /settings/bi-feed', 'GET /bi/dictionary', 'GET /bi/datasets', 'GET /bi/datasets/:key', 'GET /bi/odata',
      'GET /bi/odata/:set', 'GET /bi/odata/:set/$count', 'GET /settings/ai', 'PUT /settings/ai', 'PUT /settings/ai/key', 'GET /settings/ai/calls',
      'POST /ai/draft-text', 'POST /ai/search', 'POST /ai/data-quality', 'POST /ai/doc-reading', 'POST /ai/summarize', 'GET /ai/records/:kind/:id',
      'POST /ai/records/list', 'POST /ai/records/open', 'POST /ai/records/aggregate', 'GET /settings/ai/platform', 'PUT /settings/ai/platform', 'POST /settings/ai/platform/simulate',
      'GET /ai/design48/foundation/records', 'GET /ai/design48/foundation/settings', 'GET /ai/design48/foundation/settings/export', 'GET /ai/design48/foundation/surface', 'POST /ai/design48/foundation/records', 'POST /ai/design48/foundation/records/:id/transition',
      'POST /ai/design48/foundation/run', 'POST /ai/design48/foundation/settings/rollback', 'POST /ai/design48/foundation/tick', 'PUT /ai/design48/foundation/settings', 'GET /settings/login-page/public', 'GET /settings/login-page/background/:slot',
      'PUT /settings/login-page/background/:slot', 'PATCH /settings/login-page/background/:slot', 'GET /settings/signin-block', 'PUT /settings/signin-block', 'GET /settings/signin-block/public', 'GET /settings/capacity-plan',
      'PUT /settings/capacity-plan', 'GET /capacity/plan', 'GET /photo-slots/daily-plan', 'POST /photo-slots/daily-plan/files', 'DELETE /photo-slots/daily-plan/:id/files/:fid', 'GET /photo-slots/status-update',
      'POST /photo-slots/status-update/files', 'DELETE /photo-slots/status-update/:id/files/:fid', 'GET /settings/data-quality', 'PUT /settings/data-quality', 'GET /reports/data-quality', 'GET /settings/data-quality/trends',
      'PUT /settings/data-quality/trends', 'GET /settings/data-quality/anomaly', 'PUT /settings/data-quality/anomaly', 'GET /reports/data-quality/trend', 'GET /reports/data-quality/trend.csv', 'GET /reports/data-quality/alerts',
      'POST /reports/data-quality/snapshots/prune', 'GET /reports/data-quality/anomalies', 'POST /reports/data-quality/anomalies/:id/acknowledge', 'GET /media/settings', 'PUT /media/settings', 'GET /media/items',
      'GET /media/facets', 'GET /media/items/:kind/:id/thumbnail', 'GET /media/geo/settings', 'PUT /media/geo/settings', 'GET /media/geo/status', 'POST /media/geo/scan',
      'POST /media/exports', 'GET /media/exports/:id', 'GET /media/exports/:id/download', 'GET /media/annotations', 'GET /media/annotations/:id', 'POST /media/annotations',
      'POST /media/annotations/:id/decide', 'POST /media/annotations/:id/resolve', 'POST /media/annotations/:id/link-task', 'GET /settings/dashboard-target-policy', 'PUT /settings/dashboard-target-policy', 'GET /settings/warehouse-lots',
      'PUT /settings/warehouse-lots', 'GET /warehouse/stock/lots', 'GET /warehouse/lots/suggest', 'GET /settings/security-locks', 'PUT /settings/security-locks', 'GET /settings/access-explanation',
      'GET /settings/access-review', 'GET /settings/view-log-settings', 'PUT /settings/view-log-settings', 'GET /settings/view-log', 'GET /settings/security-pages-access', 'GET /settings/security-role-access',
      'PUT /settings/security-role-access', 'POST /email-in', 'GET /settings/email-in-settings', 'PUT /settings/email-in-settings', 'GET /settings/email-in-drafts', 'POST /settings/email-in-drafts/:id/review',
      'GET /settings/download-locks', 'PUT /settings/download-locks', 'GET /settings/api-tokens', 'PUT /settings/api-tokens', 'GET /me/api-tokens', 'POST /me/api-tokens',
      'POST /me/api-tokens/:id/revoke', 'GET /settings/support-access', 'PUT /settings/support-access', 'GET /support-access', 'POST /support-access', 'POST /support-access/revoke-all',
      'POST /support-access/:id/revoke', 'GET /settings/guest-access', 'PUT /settings/guest-access', 'GET /guests', 'POST /guests', 'POST /guests/:user_id/expiry',
      'POST /guests/:user_id/end', 'GET /settings/new-device-code', 'PUT /settings/new-device-code', 'POST /settings/new-device-code/bypass', 'GET /settings/passkeys', 'PUT /settings/passkeys',
      'GET /me/passkeys', 'POST /me/passkeys/register/options', 'POST /me/passkeys/register/verify', 'DELETE /me/passkeys/:id', 'POST /users/:id/passkeys/revoke', 'PUT /settings/identity/logo',
      'PATCH /settings/identity/logo', 'PATCH /settings/identity/logo/display', 'PUT /settings/identity/product-name', 'GET /ui/public/product-name', 'GET /ui/public/manifest', 'GET /ui/public/identity',
      'GET /ui/public/logo/:purpose', 'GET /ui/assets/:key', 'GET /settings/dashboard-finance-readers', 'PUT /settings/dashboard-finance-readers', 'POST /sites/workflow-locks', 'PUT /sites/:id/workflow-locks',
      'GET /master-import/runs/:id/sites', 'GET /import-batches/:id/sites', 'GET /settings/calendars', 'GET /settings/holidays', 'POST /settings/holidays', 'PATCH /settings/holidays/:id',
      'DELETE /settings/holidays/:id', 'POST /settings/holidays/:id/confirm', 'PUT /settings/weekend-days', 'POST /tasks/:task_id/delay-periods/:period_id/decision', 'GET /tasks/:task_id/checklist', 'GET /time/week',
      'PUT /time/entries', 'POST /time/week/submit', 'POST /time/week/decide', 'GET /time/team', 'POST /time/timer/start', 'POST /time/timer/stop',
      'POST /tasks/:task_id/checklist', 'PATCH /tasks/:task_id/checklist/:item_id', 'DELETE /tasks/:task_id/checklist/:item_id', 'DELETE /matrix/cells/:id', 'PUT /registers/hlc/records/:id/purchase-requests', 'GET /registers/dismantle/order-options',
      'GET /registers/dismantle/rn-options', 'GET /registers/warehouse/order-options', 'GET /registers/car_dispatcher/order-options', 'GET /registers/financial_advances/order-options', 'GET /registers/issues/order-options', 'GET /registers/change_control/order-options',
      'GET /registers/quality/order-options', 'GET /registers/financial_advances/advance-options', 'GET /registers/site-relations/:site_id', 'GET /registers/site-linked/:site_id', 'GET /registers/links/orphans', 'GET /registers/links/health',
      'GET /registers/:key/links', 'GET /registers/:key/link-suggest/:field', 'GET /registers/:key/link-options/:field', 'GET /registers/:key/link-derive/:field', 'GET /registers/:key/save-warnings', 'GET /registers/invoices/order-options',
      'GET /registers/invoices/supplier-options', 'GET /settings/register-rules', 'PUT /settings/register-rules/:key', 'GET /settings/task-source-rules', 'PUT /settings/task-source-rules', 'GET /settings/register-links',
      'GET /settings/register-links/check', 'PUT /settings/register-links', 'GET /settings/link-fills', 'PUT /settings/link-fills', 'GET /settings/register-link-derive', 'PUT /settings/register-link-derive',
      'GET /settings/register-state', 'PUT /settings/register-state/:key', 'GET /registers/issues/risk-options', 'GET /registers/risks/:entity_id/issues', 'POST /registers/risks/:entity_id/create-issues', 'GET /registers/procurement/:entity_id/receipts',
      'GET /registers/:key/:entity_id/related', 'GET /entities/:kind/:id/related', 'GET /entity-kinds', 'PATCH /settings/entity-kinds/:kind', 'GET /link-types', 'PATCH /settings/link-types/:code',
      'GET /record-links', 'GET /file-sources', 'PATCH /settings/file-sources/:source', 'GET /files', 'GET /registers/contractor-companies', 'POST /registers/hlc/legacy-migration',
      'GET /registers/:key/fields', 'POST /registers/:key/fields', 'PUT /registers/:key/fields-order', 'GET /registers/:key/fields/:code/impact', 'PATCH /registers/:key/fields/:code', 'PUT /registers/:key/fields/:code/default',
      'PUT /registers/:key/fields/:code/prefill-from-last', 'PUT /registers/:key/fields/:code/warn-duplicates', 'DELETE /registers/:key/fields/:code', 'POST /registers/:key/sections', 'PATCH /registers/:key/sections/:id', 'DELETE /registers/:key/sections/:id',
      'PATCH /registers/:key', 'POST /registers/:key/records/:id/transfer', 'POST /registers/:key/records/:id/lock', 'DELETE /registers/:key/records/:id/lock', 'POST /registers/:key/columns/:field/lock', 'DELETE /registers/:key/columns/:field/lock',
      'GET /search', 'POST /search/site-ids', 'GET /settings/site-merge/preview', 'POST /settings/site-merge', 'GET /settings/contractor-merge/preview', 'POST /settings/contractor-merge',
      'GET /settings/contractor-merge/log', 'GET /settings/gecol-order-warnings', 'PUT /settings/gecol-order-warnings', 'GET /settings/derive-rules', 'PUT /settings/derive-rules', 'GET /settings/ready-notify',
      'PUT /settings/ready-notify', 'GET /settings/structural-freeze', 'PUT /settings/structural-freeze', 'POST /settings/structural-freeze/lift', 'GET /site-master/sections', 'GET /site-master/:menu/rows',
      'PATCH /site-master/columns/:ord/sections', 'GET /site-master/columns', 'POST /site-master/columns', 'GET /site-master/columns/:ord', 'PATCH /site-master/columns/:ord', 'DELETE /site-master/columns/:ord',
      'POST /site-master/columns/:ord/type-preview', 'POST /site-master/columns/:ord/deactivate', 'POST /site-master/columns/:ord/reactivate', 'GET /custom-fields', 'GET /custom-fields/:id', 'POST /custom-fields',
      'PATCH /custom-fields/:id', 'GET /site-master/sites/:siteId/sources', 'POST /sites/:id/admin-edits', 'GET /sites/:id/admin-edits', 'GET /settings/sla-rules', 'PUT /settings/ask-features',
      'GET /settings/ask-features', 'GET /ask/shared/:token', 'POST /ask/extensions', 'POST /ask', 'GET /ask/features', 'GET /settings/sla-tasks',
      'PUT /settings/sla-tasks/:task_code/no-sla', 'GET /issues/stopped-rows', 'GET /settings/issue-task-map', 'PUT /settings/issue-task-map/:task_code', 'GET /settings/sla-rule-sets', 'POST /settings/sla-rule-sets',
      'GET /settings/sla-rule-sets/:id', 'PATCH /settings/sla-rule-sets/:id', 'POST /settings/sla-rule-sets/:id/preview', 'POST /settings/sla-rule-sets/:id/publish', 'POST /users/:id/purge', 'GET /workflow/versions',
      'POST /workflow/versions', 'GET /workflow/versions/:version', 'GET /dashboard/warehouse-stock', 'PUT /workflow/versions/:version', 'PUT /workflow/versions/:version/lock-mode', 'POST /workflow/versions/:version/remove',
      'GET /workflow/version-archive', 'POST /workflow/version-archive/:id/restore', 'POST /workflow/versions/:version/delete', 'POST /workflow/versions/:version/discard', 'POST /workflow/versions/:version/migrations', 'POST /workflow/site-migrations/:id/revert',
      'POST /workflow/versions/:version/publish', 'POST /workflow/versions/:version/tasks', 'POST /workflow/versions/:version/tasks/insert-preview', 'POST /workflow/versions/:version/tasks/insert', 'GET /workflow/versions/:version/sla-weight', 'GET /workflow/versions/:version/weight-totals',
      'PUT /workflow/versions/:version/tasks/:task/sla-rule', 'POST /workflow/versions/:version/tasks/:task/sla-rules/:rule/remove', 'PUT /workflow/versions/:version/tasks/:task/estimate', 'PUT /workflow/versions/:version/tasks/:task/weight', 'PUT /workflow/versions/:version/tasks/:task/closing', 'PUT /workflow/versions/:version/tasks/:task/successors',
      'PATCH /workflow/versions/:version/tasks/:task', 'PUT /workflow/versions/:version/tasks/:task/predecessors', 'PUT /workflow/versions/:version/milestones/:code/task-order', 'PATCH /workflow/versions/:version/milestones/:code', 'PATCH /workflow/versions/:version/gates/:code', 'POST /workflow/versions/:version/migration-preview',
      'GET /workflow/site-migrations', 'GET /settings/task-definitions', 'GET /boards/sites', 'GET /boards/tasks', 'GET /settings/kanban-wip', 'PUT /settings/kanban-wip',
      'GET /settings/dashboard', 'PUT /settings/dashboard', 'GET /settings/dashboard/snapshot-schedule', 'PUT /settings/dashboard/snapshot-schedule', 'GET /settings/dashboard/tab-activities', 'PUT /settings/dashboard/tab-activities',
      'GET /settings/dashboard/progress-rag', 'PUT /settings/dashboard/progress-rag', 'GET /settings/dashboard/portfolio-exceptions', 'PUT /settings/dashboard/portfolio-exceptions', 'GET /settings/dashboard/portfolio-insight', 'PUT /settings/dashboard/portfolio-insight',
      'GET /portfolio/insight', 'GET /portfolio/insight/stakeholder-engagement', 'GET /portfolio/insight/benchmark', 'GET /portfolio/insight/capability-map', 'GET /portfolio/insight/contractor-360', 'GET /portfolio/insight/coverage-layer',
      'GET /portfolio/insight/lessons', 'POST /portfolio/insight/:kind', 'GET /project-portfolios/rollup', 'GET /project-portfolios', 'GET /settings/pmo-type', 'PUT /settings/pmo-type',
      'GET /settings/rag-thresholds', 'PUT /settings/rag-thresholds', 'GET /settings/dashboard/site-complexity-weighting', 'PUT /settings/dashboard/site-complexity-weighting', 'GET /settings/integrations/outbound', 'PUT /settings/integrations/outbound/enabled',
      'POST /settings/integrations/outbound/destinations', 'PUT /settings/integrations/outbound/destinations/:id', 'POST /settings/integrations/outbound/destinations/:id/archive', 'GET /settings/integrations/outbound/deliveries', 'GET /settings/integrations/github/repos', 'POST /settings/integrations/github/repos',
      'DELETE /settings/integrations/github/repos/:id', 'GET /integrations/github/links', 'POST /integrations/github/webhook', 'GET /settings/integrations/outbound/channels', 'PUT /settings/integrations/outbound/channels/:key', 'POST /settings/integrations/outbound/channels/custom',
      'POST /settings/integrations/outbound/destinations/:id/test', 'POST /settings/integrations/outbound/deliveries/:id/requeue', 'GET /settings/integrations/inbound', 'PUT /settings/integrations/inbound/sources/:id', 'POST /settings/integrations/inbound/sources', 'POST /settings/integrations/inbound/sources/:id/archive',
      'PUT /settings/integrations/inbound/sources/:id/pull', 'POST /settings/integrations/inbound/sources/:id/keys', 'POST /settings/integrations/inbound/sources/:id/preview', 'GET /settings/integrations/inbound/sources/:id/requests', 'POST /settings/integrations/inbound/requests/:id/retry', 'POST /settings/integrations/inbound/keys/:keyId/revoke',
      'POST /settings/integrations/inbound/sources/:id/mode', 'GET /settings/integrations/inbound/sources/:id/proposals', 'POST /settings/integrations/inbound/proposals/:id/decide', 'GET /settings/integrations/inbound/sources/:id/files', 'POST /settings/integrations/inbound/files/:id/attach', 'POST /settings/integrations/inbound/files/:id/discard',
      'POST /inbound/:code/files', 'POST /inbound/:code', 'GET /settings/integrations/external', 'PUT /settings/integrations/external/:kind', 'POST /settings/integrations/external/:kind/sync/links', 'GET /settings/integrations/external/:kind/sync/links',
      'POST /settings/integrations/external/:kind/sync/links/:id/push', 'POST /settings/integrations/external/teams/notify', 'GET /settings/integrations/external/teams/messages', 'POST /integrations/teams/webhook', 'POST /scim/v2/Users', 'PUT /scim/v2/Users/:id',
      'PATCH /scim/v2/Users/:id', 'GET /scim/v2/Users/:id', 'GET /scim/v2/Users', 'DELETE /scim/v2/Users/:id', 'GET /scim/v2/Groups', 'POST /integrations/esign/envelopes',
      'GET /integrations/esign/envelopes', 'GET /integrations/esign/envelopes/:id', 'POST /integrations/esign/envelopes/:id/send', 'POST /integrations/esign/callback', 'POST /integrations/sync/:kind/webhook', 'GET /releases',
      'GET /releases/hub', 'POST /releases', 'PUT /releases/:id', 'POST /releases/:id/items', 'GET /settings/dashboard/forecast-window', 'PUT /settings/dashboard/forecast-window',
      'GET /settings/warranty-default-months', 'PUT /settings/warranty-default-months', 'GET /settings/weather', 'PUT /settings/weather', 'GET /weather/forecast', 'GET /warranty-dlp/default-months',
      'GET /settings/dashboard/curve-source', 'PUT /settings/dashboard/curve-source', 'GET /dashboard/progress-curve', 'GET /settings/dashboard/forecast-method', 'PUT /settings/dashboard/forecast-method', 'GET /settings/dashboard/health-bands',
      'PUT /settings/dashboard/health-bands', 'GET /dashboard/flow', 'GET /settings/dashboard/flow', 'PUT /settings/dashboard/flow', 'GET /settings/change-log', 'GET /settings/goals',
      'PUT /settings/goals', 'GET /goals/progress', 'GET /pmo/portfolios', 'POST /pmo/portfolios', 'GET /pmo/portfolios/:id', 'PUT /pmo/portfolios/:id',
      'GET /pmo/portfolios/:id/projects', 'GET /pmo/portfolios/:id/rollup', 'GET /pmo/portfolios/:id/members', 'POST /pmo/portfolios/:id/members', 'POST /pmo/portfolios/:id/members/remove', 'GET /pmo/portfolios/:id/sites',
      'GET /pmo/projects', 'POST /pmo/projects', 'GET /pmo/projects/:id', 'PUT /pmo/projects/:id', 'GET /pmo/projects/:id/strategic-fit', 'POST /pmo/projects/:id/sites',
      'POST /pmo/projects/:id/sites/remove', 'POST /pmo/projects/:id/terminate', 'GET /pmo/member-projects', 'GET /pmo/regions', 'GET /pmo/regions/:id/sites', 'GET /pmo/strategies',
      'POST /pmo/strategies', 'GET /pmo/strategies/:id', 'PUT /pmo/strategies/:id', 'GET /pmo/strategies/:id/goals', 'POST /pmo/strategies/:id/goals', 'POST /pmo/strategies/:id/goals/remove',
      'GET /pmo/terminations/:id', 'POST /pmo/terminations/:id/rerun', 'POST /pmo/rebalance-runs', 'GET /pmo/rebalance-runs/:id', 'GET /pmo/metrics/definitions', 'GET /pmo/metrics/:key/value',
      'POST /pmo/metrics/compute', 'GET /pmo/reconciliation', 'GET /pmo/benefit-goal-links', 'POST /pmo/benefit-goal-links', 'GET /pmo/benefit-reviews', 'POST /pmo/benefit-reviews',
      'GET /pmo/contractor-check', 'GET /pmo/alerts', 'GET /settings/pmo', 'PUT /settings/pmo', 'GET /settings/pm-schedules', 'PUT /settings/pm-schedules',
      'POST /pm-schedules/:id/generate', 'GET /dashboard/extras', 'GET /dashboard/issues-trend', 'GET /dashboard/on-air-board', 'GET /dashboard/ops', 'GET /settings/dashboard/custom-widgets',
      'PUT /settings/dashboard/custom-widgets', 'GET /dashboard/custom-widgets/:code', 'PUT /dashboard/pipeline-variant', 'POST /project-status/manual-items/:item_code/plan', 'GET /documents/grid', 'GET /documents/grid/view',
      'PUT /documents/grid/view', 'POST /sites/:site_id/document-overrides', 'POST /document-overrides/:override_id/revert', 'POST /files/:file_id/move', 'POST /document-library/:doc_type_id/delete', 'GET /registers/:key/records/:id/time-in-state',
      'GET /reports/state-durations', 'GET /users/invitations', 'POST /users/invitations', 'POST /users/invitations/:id/resend', 'POST /users/invitations/:id/revoke', 'GET /invitations/:token',
      'POST /invitations/:token/accept', 'GET /public/intake/:token', 'POST /public/intake/:token', 'GET /intake-forms', 'POST /intake-forms', 'GET /intake-forms/:id/submissions',
      'PATCH /intake-forms/:id', 'POST /intake-forms/:id/replace-link', 'DELETE /intake-forms/:id', 'POST /registers/car_dispatcher/records/:id/extend', 'POST /registers/financial_advances/records/:id/top-up', 'GET /fleet/availability',
      'POST /field-trips', 'GET /field-trips/open', 'GET /field-trips/status', 'POST /field-trips/escalate', 'GET /registers/procurement/records/:id/readiness', 'POST /list-catalogues/:code/values/import',
      'GET /entity-locks', 'POST /entity-locks/columns/:x/:x', 'DELETE /entity-locks/columns/:x/:x', 'POST /entity-locks/:x/:x', 'DELETE /entity-locks/:x/:x', 'GET /warehouse/item-columns',
      'POST /warehouse/item-columns', 'PATCH /warehouse/item-columns/:code', 'GET /warehouse/items', 'POST /warehouse/items', 'GET /warehouse/items/:id', 'PATCH /warehouse/items/:id',
      'DELETE /warehouse/items/:id', 'GET /warehouse/stock', 'GET /warehouse/gate-log', 'POST /warehouse/gate-log', 'GET /warehouse/demand', 'GET /warehouse/movements',
      'POST /warehouse/movements', 'GET /warehouse/movements/:id', 'POST /warehouse/movements/:id/cancel', 'GET /as-built/items', 'POST /as-built/items', 'GET /as-built/items/:id',
      'PATCH /as-built/items/:id', 'POST /tasks/:id/overrides', 'POST /overrides/:override_id/revert', 'GET /me/tasks', 'GET /me/menu-counts', 'GET /me/day',
      'GET /me/tasks.ics', 'GET /settings/comment-threads', 'PUT /settings/comment-threads', 'GET /exports/parts', 'POST /exports/master', 'GET /exports/master',
      'GET /exports/master/:id/download', 'GET /exports/schedules', 'PUT /exports/schedules', 'DELETE /exports/schedules/:id', 'POST /exports/schedules/test-send', 'POST /exports/schedules/:id/transfer',
      'GET /exports/schedules/calendar', 'GET /exports/calendar/settings', 'PUT /exports/calendar/settings', 'GET /exports/subscriptions', 'PUT /exports/subscriptions', 'DELETE /exports/subscriptions/:id',
      'GET /exports/unattended', 'PUT /exports/unattended', 'GET /settings/dlp', 'POST /settings/dlp/versions', 'GET /settings/table-display', 'PUT /settings/table-display',
      'GET /settings/ui-features', 'PUT /settings/ui-features', 'GET /settings/engine/constants', 'GET /settings/engine/defaults', 'GET /settings/engine/where-used', 'GET /settings/engine/search',
      'PUT /settings/engine/value', 'DELETE /settings/engine/value', 'GET /mailbox/module', 'PUT /mailbox/module', 'GET /mailbox/account', 'PUT /mailbox/account',
      'DELETE /mailbox/account', 'POST /mailbox/sync', 'GET /mailbox/messages', 'GET /mailbox/messages/:id', 'POST /mailbox/messages/:id/read', 'POST /mailbox/send',
      'GET /mailbox/sync-log', 'GET /mailbox/shared', 'PUT /mailbox/shared', 'GET /mailbox/shared/:id/items', 'POST /mailbox/shared/:id/items', 'POST /mailbox/shared/items/:id/claim',
      'POST /mailbox/shared/items/:id/done', 'GET /settings/idle-task-alert', 'PUT /settings/idle-task-alert', 'GET /settings/expiry-radar', 'PUT /settings/expiry-radar', 'GET /settings/notification-policy/catalogue',
      'GET /settings/notification-policy', 'PUT /settings/notification-policy', 'GET /settings/notifications-module', 'PUT /settings/notifications-module', 'POST /settings/holidays/import', 'GET /daily-plans',
      'GET /daily-plans/needs-action', 'GET /daily-plans/export', 'POST /daily-plans/import', 'GET /daily-plans/:date/regions/:regionId/history', 'GET /daily-plans/:date/regions/:regionId/triage', 'POST /daily-plans/:date/regions/:regionId/claim',
      'DELETE /daily-plans/:date/regions/:regionId/claim', 'POST /daily-plans/:date/regions/:regionId/triage', 'GET /warehouse/items/:id/history', 'POST /daily-plans/:date/regions/:regionId/sites', 'PATCH /daily-plans/:date/regions/:regionId/sites/:siteId', 'DELETE /daily-plans/:date/regions/:regionId/sites/:siteId',
      'POST /daily-plans/:date/regions/:regionId/lock', 'POST /daily-plans/:date/regions/:regionId/unlock', 'GET /settings/daily-plan', 'PUT /settings/daily-plan', 'GET /absences', 'POST /absences',
      'GET /absences/:id', 'PATCH /absences/:id', 'DELETE /absences/:id', 'GET /reassignments/alerts', 'GET /reassignments/eligible-users', 'POST /tasks/reassign',
      'POST /tasks/:id/act-on-behalf', 'GET /staff-registry', 'POST /staff-registry', 'GET /staff-registry/visibility', 'PUT /staff-registry/visibility', 'POST /staff-registry/bulk-deactivate',
      'GET /staff-registry/import/template', 'POST /staff-registry/import', 'GET /staff-registry/:employeeId', 'PATCH /staff-registry/:employeeId', 'POST /staff-registry/:employeeId/deactivate', 'POST /staff-registry/:employeeId/reactivate',
      'GET /users/:id/effective-access', 'GET /users/:id/mfa-exemption', 'PUT /users/:id/mfa-exemption', 'POST /users/:id/mfa-exemption/revoke', 'POST /groups', 'POST /me/notify-admins',
      'POST /auth/employee-id', 'GET /settings/data-reset', 'PUT /settings/data-reset/settings', 'POST /settings/data-reset/requests', 'GET /settings/data-reset/plan', 'GET /settings/data-reset/narrow-options',
      'GET /settings/data-reset/requests/:id', 'POST /settings/data-reset/requests/:id/approve', 'POST /settings/data-reset/requests/:id/cancel', 'POST /settings/data-reset/requests/:id/run', 'POST /settings/data-reset/requests/:id/retry-files', 'POST /settings/data-reset/requests/:id/archive',
      'GET /settings/data-reset/requests/:id/archive/download', 'GET /library/forms', 'POST /library/forms/:id/preview', 'POST /library/forms/:id/generate', 'GET /library/generated/:id/download', 'POST /library/generated/:id/void',
      'GET /settings/wiki-pages', 'PUT /settings/wiki-pages', 'GET /wiki', 'POST /wiki', 'GET /wiki/stale', 'GET /wiki/:id',
      'PUT /wiki/:id', 'POST /wiki/:id/verify', 'POST /wiki/:id/hide', 'GET /library/archive', 'GET /library/archive/rows', 'POST /library/archive/zip',
      'GET /library/form-templates', 'POST /library/form-templates', 'GET /library/form-templates/:id/html', 'POST /library/form-templates/:id/approve', 'POST /library/form-templates/:id/retire', 'GET /settings/library-archive',
      'PUT /settings/library-archive', 'GET /settings/document-marks', 'PUT /settings/document-marks/:code', 'GET /legal-holds', 'POST /legal-holds', 'POST /legal-holds/:id/release',
      'GET /settings/structure-policy', 'PUT /settings/structure-policy', 'GET /structure-proposals', 'POST /structure-proposals', 'POST /structure-proposals/upload', 'GET /structure-proposals/:id',
      'GET /structure-proposals/:id/differences', 'POST /structure-proposals/:id/decision', 'POST /structure-proposals/:id/revert', 'GET /settings/party-type-map', 'PUT /settings/party-type-map', 'GET /settings/company-document-types',
      'PUT /settings/company-document-types', 'GET /companies/compliance', 'GET /companies/:id/compliance', 'GET /companies/:id/contacts', 'POST /companies/:id/contacts', 'PATCH /companies/:id/contacts/:contact_id',
      'GET /companies/:id/documents', 'POST /companies/:id/documents', 'PATCH /companies/:id/documents/:doc_id', 'GET /companies/:id/documents/:doc_id/file', 'GET /settings/company-onboarding-items', 'PUT /settings/company-onboarding-items',
      'GET /companies/onboarding', 'POST /companies/onboarding-bulk', 'POST /companies/import', 'GET /companies/:id/onboarding', 'PUT /companies/:id/onboarding/:item', 'GET /bi/datasets/:x',
      'POST /client-errors', 'GET /settings/coverage', 'GET /settings/client-errors', 'PUT /settings/client-errors', 'GET /settings/health-checks', 'PUT /settings/health-checks',
      'GET /settings/client-errors/alerts', 'POST /settings/client-errors/alerts/:x/ack', 'GET /settings/api-perf', 'PUT /settings/api-perf', 'POST /settings/api-perf/alerts/:x/ack', 'POST /settings/coverage/backend-doors',
      'GET /client-errors/settings/client-errors', 'GET /client-errors/settings/client-errors/alerts', 'GET /client-errors/settings/health-checks', 'POST /client-errors/settings/client-errors/alerts/:id/ack', 'PUT /client-errors/settings/client-errors', 'PUT /client-errors/settings/health-checks',
      'GET /pmo/settings/perf57/records', 'GET /pmo/settings/perf57/settings', 'GET /pmo/settings/perf57/settings/export', 'GET /pmo/settings/perf57/surface', 'POST /pmo/settings/perf57/records', 'POST /pmo/settings/perf57/records/:id/transition',
      'POST /pmo/settings/perf57/run', 'POST /pmo/settings/perf57/settings/rollback', 'POST /pmo/settings/perf57/tick', 'PUT /pmo/settings/perf57/settings', 'GET /settings/integration/global', 'PUT /settings/integration/global',
      'GET /settings/integration/connectors', 'POST /settings/integration/connectors', 'GET /settings/integration/links', 'POST /settings/integration/links', 'PUT /settings/integration/links/:id', 'POST /settings/integration/links/:id/archive',
      'GET /settings/integration/identities', 'POST /settings/integration/identities', 'POST /settings/integration/identities/:id/revoke', 'PUT /settings/integration/links/:id/value-maps', 'GET /settings/integration/subscriptions', 'POST /settings/integration/subscriptions',
      'PUT /settings/integration/subscriptions/:id', 'POST /settings/integration/subscriptions/:id/archive', 'GET /settings/integration/templates', 'POST /settings/integration/templates', 'PUT /settings/integration/templates/:id', 'POST /settings/integration/templates/:id/archive',
      'PUT /settings/integration/inbound-sources/:id/link', 'GET /integration/links', 'GET /integration/runs', 'POST /integration/links/:id/run-now', 'GET /integration/journal', 'GET /integration/dead-letter',
      'POST /integration/deliveries/:id/requeue', 'POST /integration/deliveries/:id/discard', 'POST /integration/links/:id/pause', 'POST /integration/links/:id/silence', 'GET /integration/links/:id/policies', 'PUT /integration/links/:id/policies',
      'GET /integration/reconciliation', 'GET /integration/graph', 'GET /integration/ownership', 'PUT /integration/ownership', 'GET /integration/conflicts', 'POST /integration/conflicts/:id/resolve',
      'GET /integration/health', 'GET /integration/links/:id/health', 'GET /integration/runs/:id/rollback-preview', 'POST /integration/runs/:id/rollback', 'GET /integration/record-refs', 'GET /integration/records/:id/provenance',
      'GET /integration/attachments', 'POST /integration/links/:id/reconcile', 'GET /integration/feeds/delta', 'GET /integration/feeds/tombstones', 'GET /bi/odata/:x', 'GET /bi/odata/:x/$count',
      'GET /settings/due-date-escalation', 'PUT /settings/due-date-escalation', 'GET /contract-lifecycle/summary', 'GET /contract-lifecycle/expiry', 'GET /contract-lifecycle', 'GET /contract-lifecycle/:id',
      'POST /contract-lifecycle', 'PUT /contract-lifecycle/:id', 'POST /contract-lifecycle/:id/transition', 'POST /contract-lifecycle/:id/amendments', 'PUT /contract-lifecycle/:id/amendments/:amendmentId', 'POST /contract-lifecycle/:id/amendments/:amendmentId/approve',
      'POST /contract-lifecycle/:id/amendments/:amendmentId/reject', 'POST /contract-lifecycle/:id/amendments/:amendmentId/apply', 'POST /contract-lifecycle/:id/renewal/start', 'POST /contract-lifecycle/:id/renewal/complete', 'GET /construction/settings', 'PUT /construction/settings',
      'GET /construction', 'GET /construction/deadlines', 'POST /construction/:kind', 'GET /site-esg-asset/settings', 'PUT /site-esg-asset/settings', 'GET /site-esg-asset',
      'GET /site-esg-asset/esg', 'GET /site-esg-asset/assets', 'POST /site-esg-asset/:kind', 'GET /settings/pmo-finance', 'PUT /settings/pmo-finance', 'GET /pmo-finance/funding',
      'POST /pmo-finance/funding', 'PUT /pmo-finance/funding/:id', 'POST /pmo-finance/funding/:id/disbursements', 'GET /pmo-finance/fx-rates', 'POST /pmo-finance/fx-rates', 'GET /pmo-finance/cost-classes',
      'POST /pmo-finance/cost-classes', 'GET /pmo-finance/ledger', 'POST /pmo-finance/ledger/entries', 'POST /pmo-finance/ledger/entries/:entryId/matches', 'POST /pmo-finance/ledger/matches/:matchId/unmatch', 'GET /pmo-finance/ledger/reconciliation',
      'GET /pmo-demands', 'GET /pmo-demands/:x', 'GET /pmo-funding-scenarios', 'GET /pmo-funding-scenarios/:x', 'GET /settings/pmo-demand', 'POST /pmo-demands',
      'POST /pmo-demands/:x/decide', 'POST /pmo-demands/:x/score', 'POST /pmo-demands/:x/withdraw', 'POST /pmo-funding-scenarios', 'PUT /settings/pmo-demand', 'GET /pmo/stage-gates/decision-rights',
      'GET /pmo/stage-gates/decisions', 'GET /pmo/stage-gates/maturity', 'GET /pmo/stage-gates/settings', 'GET /pmo/stage-gates/state', 'POST /pmo/stage-gates/decisions', 'POST /pmo/stage-gates/definitions',
      'POST /pmo/stage-gates/maturity/assessments', 'PUT /pmo/stage-gates/settings/maturity', 'GET /pmo-reports/metrics', 'GET /pmo-reports/metrics/:x', 'PUT /pmo-reports/metrics/:x', 'DELETE /pmo-reports/metrics/:x',
      'GET /pmo-reports/metrics/:x/value', 'GET /pmo-reports/metrics/:x/drill', 'GET /pmo-reports/portfolio', 'GET /pmo-reports/settings', 'PUT /pmo-reports/settings', 'GET /pmo-reports/schedules',
      'PUT /pmo-reports/schedules', 'DELETE /pmo-reports/schedules/:x', 'POST /pmo-reports/schedules/:x/run', 'GET /pmo-reports/runs', 'GET /pmo-reports/runs/:x', 'GET /bi/odata/$metadata',
      'POST /project-portfolios', 'POST /project-portfolios/assign',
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
    expect(PEOPLE_TABS.map((p) => p.key)).toEqual(['admin.users', 'admin.online', 'admin.assignments', 'admin.staff_registry', 'admin.roles', 'admin.profiles', 'admin.groups', 'admin.delegation', 'admin.matrix']);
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

