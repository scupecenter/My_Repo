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
      'GET /steering-committee', 'GET /steering-committee/unification', 'PUT /steering-committee/unification/settings', 'POST /steering-committee/unification/backfill', 'POST /steering-committee/unification/proposals', 'POST /steering-committee/unification/decisions', 'PUT /steering-committee', 'PUT /steering-committee/settings', 'POST /steering-committee/activation-wipe', 'POST /steering-committee/activation-test', 'POST /steering-committee/committee-clear', 'POST /steering-committee/submissions', 'POST /steering-committee/submissions/:id/review', 'POST /steering-committee/submissions/:id/vote', 'POST /steering-committee/submissions/:id/decide', 'POST /steering-committee/submissions/:id/evidence', 'GET /steering-committee/submissions/:id/verify', 'GET /steering-committee/submissions/:id/export', 'POST /steering-committee/actions/:id/close', 'POST /steering-committee/submissions/:id/acknowledge', 'POST /steering-committee/submissions/:id/escalate', 'POST /steering-committee/submissions/:id/respond', 'POST /steering-committee/submissions/:id/meeting', 'POST /steering-committee/submissions/:id/connect-meeting', 'POST /steering-committee/submissions/:id/connect-meeting/minutes-capture', 'POST /steering-committee/submissions/:id/effects/retry', 'POST /steering-committee/tick', 'GET /steering-committee/proposal-mirror', 'POST /steering-committee/proposal-mirror/backfill', 'GET /reports/committee-policy', 'PATCH /reports/committee-policy/:key', 'GET /projects/:projectId/register-links', 'POST /projects/:projectId/register-links', 'DELETE /projects/:projectId/register-links/:linkId', 'GET /registers/:key/records/:id/projects', 'GET /settings/committee-policy-links', 'PUT /settings/committee-policy-links', 'GET /settings/project-register-links', 'PUT /settings/project-register-links', 
      'GET /settings/engines-hub/surface', 'GET /settings/engines-hub/settings', 'PUT /settings/engines-hub/settings',
      'POST /settings/engines-hub/settings/rollback', 'GET /settings/engines-hub/settings/export', 'GET /settings/engines-hub/records',
      'POST /settings/engines-hub/records', 'POST /settings/engines-hub/records/:id/transition', 'POST /settings/engines-hub/tick',
      'POST /settings/engines-hub/run', 'GET /engines/catalogue', 'POST /engines/graph/validate', 'GET /settings/advanced-ops',
      'PUT /settings/advanced-ops', 'POST /approval-quorum/policies', 'POST /approval-quorum/evaluate', 'POST /approval-quorum/votes',
      'POST /vendor-sla/rules', 'POST /vendor-sla/assess', 'POST /vendor-sla/scorecards/generate', 'GET /vendor-sla/scorecards',
      'POST /document-review/compare', 'POST /document-review/stamps', 'GET /document-review/files/:file_id/stamps', 'POST /incident-investigations',
      'POST /incident-investigations/capa', 'POST /incident-investigations/close', 'GET /incident-investigations/indicators',
      'GET /approval-engine', 'PUT /approval-engine', 'GET /approval-engine/decisions', 'GET /approval-engine/inbox', 'POST /approval-engine/escalation-tick',
      'GET /settings/advanced-ops', 'PUT /settings/advanced-ops', 'POST /approval-quorum/policies', 'POST /approval-quorum/evaluate',
      'POST /approval-quorum/votes', 'POST /vendor-sla/rules', 'POST /vendor-sla/assess', 'POST /vendor-sla/scorecards/generate',
      'GET /vendor-sla/scorecards', 'POST /document-review/compare', 'POST /document-review/stamps', 'GET /document-review/files/:file_id/stamps',
      'POST /incident-investigations', 'POST /incident-investigations/capa', 'POST /incident-investigations/close', 'GET /incident-investigations/indicators',
      'POST /auth/local/login', 'POST /auth/local/password', 'POST /auth/local/password-reset/request', 'POST /auth/local/password-reset/confirm',
      'POST /auth/local/step-up', 'POST /auth/local/2fa', 'POST /auth/local/2fa/device-code', 'POST /auth/local/2fa/passkey/options',
      'POST /auth/local/2fa/passkey', 'POST /auth/local/2fa/enrol/start', 'POST /auth/local/2fa/enrol/confirm', 'POST /auth/local/2fa/recovery-codes',
      'GET /auth/session', 'POST /auth/logout', 'GET /auth/sso/oidc/sign-in', 'GET /auth/sso/oidc/callback',
      'GET /auth/sso/oidc/sign-out', 'GET /auth/sso/oidc/rp-logout', 'GET /auth/sso/saml/sign-out', 'GET /auth/sso/saml/sign-in', 'GET /auth/saml/sign-in/:idpId', 'POST /auth/sso/saml/slo', 'GET /auth/sso/saml/metadata',
      'POST /auth/sso/saml/acs', 'POST /auth/sso/ldap/sign-in', 'GET /me', 'GET /users', 'GET /users/picker', 'GET /users/deleted', 'POST /users', 'GET /users/:id',
      'GET /auth/session', 'POST /auth/logout', 'GET /me', 'GET /users',
      'GET /users/picker', 'GET /users/deleted', 'POST /users', 'GET /users/:id',
      'PATCH /users/:id', 'POST /users/:id/password-reset', 'PUT /users/:id/two-factor', 'POST /users/:id/two-factor/reset',
      'POST /users/:id/two-factor/enrol-code', 'POST /users/:id/delete', 'POST /users/:id/restore', 'GET /groups', 'GET /groups/:id',
      'POST /groups/:id/members', 'DELETE /groups/:id/members/:userId', 'PATCH /groups/:id/members/:userId', 'GET /departments', 'POST /departments',
      'PATCH /departments/:id', 'PUT /users/:id/org', 'GET /messages/contacts', 'GET /messages/threads', 'POST /messages/threads',
      'GET /messages/threads/:id', 'POST /messages/threads/:id/replies', 'POST /messages/threads/:id/read', 'DELETE /messages/:id',
      'DELETE /messages/threads/:id/members/:sub', 'GET /meetings', 'GET /meetings/:id', 'GET /meetings/:id/site-view', 'GET /meetings/features',
      'GET /meetings/presence', 'GET /meetings/site/:id/minutes', 'GET /messages/attachments/:id/download', 'GET /messages/channels/features',
      'GET /messages/features', 'GET /messages/search', 'GET /messages/threads/:id/attachments/:sub', 'GET /settings/channels-features',
      'GET /settings/meetings-features', 'GET /settings/messaging-features', 'PATCH /meetings/:id', 'PATCH /messages/:id',
      'PATCH /messages/threads/:id', 'POST /meetings', 'POST /meetings/:id/cancel', 'POST /meetings/:id/decisions', 'POST /meetings/:id/respond',
      'POST /meetings/decisions/:id/task', 'POST /messages/attachments',
      'POST /messages/channels', 'POST /messages/threads/:id/archive', 'POST /messages/threads/:id/attachments', 'POST /messages/threads/:id/leave',
      'POST /messages/threads/:id/members', 'POST /messages/uploads', 'PUT /me/presence', 'PUT /meetings/:id/minutes',
      'PUT /messages/threads/:id/prefs', 'POST /messages/actions/:id/task-proposals', 'GET /messages/threads/:id/task-proposals',
      'POST /messages/task-proposals/:id/withdraw', 'POST /messages/task-proposals/:id/link-task', 'GET /messages/task-proposals-for-task/:sub',
      'PUT /settings/channels-features', 'PUT /settings/meetings-features', 'PUT /settings/messaging-features',
      'DELETE /connect/advanced/e2e/keys/:id', 'DELETE /connect/ask/threads/:id', 'DELETE /messages/actions/:id/reactions',
      'DELETE /messages/threads/:id/external/guests/:sub', 'GET /connect/advanced/analytics/overview', 'GET /connect/advanced/context/threads',
      'GET /connect/advanced/e2e/keys', 'GET /connect/advanced/features', 'GET /connect/advanced/meetings/:id/actions',
      'GET /connect/advanced/meetings/:id/artifacts', 'GET /connect/advanced/meetings/artifacts/search', 'GET /connect/advanced/messages/:id/edit-history',
      'GET /connect/advanced/moderation/repeat-offenders', 'GET /connect/advanced/reports', 'GET /connect/advanced/threads/:id/analytics',
      'GET /connect/advanced/threads/:id/boundary', 'GET /connect/advanced/threads/:id/context', 'GET /connect/ask/features',
      'GET /connect/ask/threads', 'GET /connect/ask/threads/:id/messages', 'GET /messages/channel-threads/features',
      'GET /messages/channels/:id/threads', 'GET /messages/drafts/features', 'GET /messages/external/features',
      'GET /messages/link-previews/features', 'GET /messages/pins/features', 'GET /messages/presence/features',
      'GET /messages/reactions/features', 'GET /messages/search/features', 'GET /messages/threads/:id/external',
      'GET /settings/connect-advanced', 'GET /settings/connect-ask', 'GET /settings/connect-channel-threads',
      'GET /settings/connect-drafts', 'GET /settings/connect-external-channels', 'GET /settings/connect-link-previews',
      'GET /settings/connect-pins', 'GET /settings/connect-presence', 'GET /settings/connect-search',
      'GET /settings/messaging-reactions', 'PATCH /connect/advanced/actions/:id', 'POST /connect/advanced/actions/:id/confirm',
      'POST /connect/advanced/actions/:id/reject', 'POST /connect/advanced/context/open', 'POST /connect/advanced/e2e/keys',
      'POST /connect/advanced/ediscovery/export', 'POST /connect/advanced/ediscovery/search', 'POST /connect/advanced/meetings/:id/actions',
      'POST /connect/advanced/meetings/:id/actions/extract', 'POST /connect/advanced/meetings/:id/artifacts', 'POST /connect/advanced/meetings/:id/summary',
      'POST /connect/advanced/meetings/:id/transcript', 'POST /connect/advanced/meetings/artifacts/:id/redact', 'POST /connect/advanced/meetings/artifacts/retention-sweep',
      'POST /connect/advanced/messages/:id/dlp-scan', 'POST /connect/advanced/messages/:id/report', 'POST /connect/advanced/messages/edit-history/sweep',
      'POST /connect/advanced/project-channels/ensure', 'POST /connect/advanced/project-channels/lifecycle', 'POST /connect/advanced/reports/:id/appeal',
      'POST /connect/advanced/reports/:id/appeal-decide', 'POST /connect/advanced/reports/:id/resolve', 'POST /connect/advanced/threads/:id/context',
      'POST /connect/advanced/threads/:id/encryption', 'POST /connect/advanced/threads/:id/report', 'POST /connect/ask/questions',
      'POST /connect/ask/threads/:id/share', 'POST /me/presence/touch', 'POST /messages/:id/link-previews/hide',
      'POST /messages/actions/:id/forward', 'POST /messages/actions/:id/pin', 'POST /messages/actions/:id/reactions',
      'POST /messages/actions/:id/read', 'POST /messages/actions/:id/thread', 'POST /messages/external-in',
      'POST /messages/external/accept', 'POST /messages/external/invites/:id/revoke', 'POST /messages/threads/:id/external/invites',
      'POST /messages/threads/:id/follow', 'POST /messages/threads/:id/pin', 'PUT /messages/threads/:id/draft',
      'PUT /settings/connect-advanced', 'PUT /settings/connect-ask', 'PUT /settings/connect-channel-threads',
      'PUT /settings/connect-drafts', 'PUT /settings/connect-external-channels', 'PUT /settings/connect-link-previews',
      'PUT /settings/connect-pins', 'PUT /settings/connect-presence', 'PUT /settings/connect-search',
      'PUT /settings/messaging-reactions', 'GET /announcements', 'POST /announcements',
      'GET /announcements/:id', 'GET /announcements/:id/responses', 'GET /announcements/:id/responses/export',
      'POST /announcements/:id/respond', 'GET /me/announcements/pending', 'GET /regions',
      'GET /roles', 'POST /roles', 'GET /roles/:id',
      'PATCH /roles/:id', 'DELETE /roles/:id', 'GET /roles/:id/responsibilities', 'GET /roles/:id/impact', 'GET /permissions/catalogue', 'POST /access-requests',
      'GET /access-requests/texts', 'PUT /access-requests/texts', 'GET /access-requests',
      'POST /access-requests/:id/decision', 'POST /access-requests/:id/grant', 'GET /settings/one-click-grant', 'PUT /settings/one-click-grant', 'GET /permissions/unopenable-modules', 'GET /permission-profiles',
      'POST /permission-profiles', 'GET /permission-profiles/:id', 'PUT /permission-profiles/:id', 'GET /permission-profiles/:id/impact', 'DELETE /permission-profiles/:id',
      'GET /users/:id/assignments', 'GET /assignments', 'GET /assignments/unknown-modules',
      'POST /assignments/bulk-assign', 'POST /assignments/bulk-update', 'POST /assignments/bulk-end',
      'POST /assignments/copy', 'GET /delegations', 'POST /delegations',
      'POST /delegations/:id/revoke', 'GET /sites', 'GET /sites/:id',
      'GET /sites/:id/tasks', 'GET /sites/:id/weekly-status-draft', 'GET /tasks/:id',
      'PATCH /tasks/:id', 'POST /tasks/:id/start', 'POST /tasks/:id/submit',
      'POST /tasks/:id/review', 'POST /tasks/:id/approve', 'POST /tasks/:id/reject',
      'POST /tasks/:id/claim', 'POST /tasks/:id/release', 'GET /tasks/:id/history',
      'GET /tasks/:id/comments', 'POST /tasks/:id/comments', 'GET /approvals',
      'POST /approvals/bulk', 'GET /matrix', 'PATCH /matrix',
      'GET /matrix/coverage', 'GET /matrix/simulate', 'GET /matrix/levels',
      'GET /recycle-bin', 'GET /recycle-bin/documents', 'GET /recycle-bin/sites',
      'POST /recycle-bin/documents/:id/restore', 'PUT /recycle-bin/retention', 'POST /recycle-bin/:id/restore',
      'GET /registers', 'GET /registers/perspectives', 'GET /registers/:key/duplicate-check', 'GET /registers/:key/records', 'GET /registers/:key/records/totals',
      'POST /registers/:key/records', 'GET /registers/:key/records/:id', 'PATCH /registers/:key/records/:id',
      'POST /registers/:key/records/:id/submit', 'POST /registers/:key/records/:id/review', 'POST /registers/:key/records/:id/approve',
      'POST /registers/:key/records/:id/reject', 'POST /registers/:key/records/:id/claim', 'POST /registers/:key/records/:id/release',
      'POST /registers/:key/records/:id/void', 'GET /registers/:key/records/:id/history', 'GET /registers/:key/records/:id/versions',
      'POST /registers/:key/records/:id/versions', 'POST /registers/:key/records/:id/triage', 'GET /registers/corrective_work_orders/summary',
      'POST /registers/corrective_work_orders/records/:id/ai-draft', 'GET /templates', 'GET /templates/:id/changes',
      'GET /templates/:id/download', 'GET /import-batches', 'GET /import-batches/limits',
      'GET /data-hub/summary', 'GET /finance-hub/summary', 'GET /finance-hub/controls',
      'GET /finance-hub/outstanding', 'GET /finance-hub/budget', 'GET /settings/finance-budgets',
      'PUT /settings/finance-budgets', 'GET /custom-registers', 'POST /custom-registers',
      'GET /custom-registers/:key', 'PATCH /custom-registers/:key', 'POST /custom-registers/:key/enable',
      'POST /import-batches', 'GET /import-batches/:id', 'GET /import-batches/:id/rows',
      'GET /import-batches/:id/error-report', 'POST /import-batches/:id/submit', 'POST /import-batches/:id/decisions',
      'POST /import-batches/:id/undo', 'GET /master-import/runs', 'POST /master-import/runs',
      'GET /master-import/runs/:id', 'GET /master-import/runs/:id/diffs', 'GET /master-import/runs/:id/export',
      'GET /master-import/runs/:id/file', 'POST /master-import/runs/:id/apply', 'PATCH /master-import/diffs/:id',
      'GET /template-mapping', 'POST /template-mapping', 'GET /import-aliases',
      'PUT /import-aliases', 'GET /import-header-aliases', 'PUT /import-header-aliases',
      'GET /import-intake', 'POST /import-intake/stage', 'POST /import-intake/decide',
      'GET /notifications', 'POST /notifications/read-all', 'POST /notifications/:id/read',
      'POST /notifications/:id/unread', 'POST /notifications/:id/snooze', 'GET /me/follows',
      'PUT /sites/:id/follow', 'DELETE /sites/:id/follow', 'PUT /registers/:key/records/:id/follow',
      'DELETE /registers/:key/records/:id/follow', 'GET /registers/:key/records/:id/comments', 'POST /registers/:key/records/:id/comments',
      'PUT /comments/:id/reactions', 'DELETE /comments/:id/reactions', 'PUT /comments/:id/resolved',
      'DELETE /comments/:id/resolved', 'GET /plan-freezes', 'POST /plan-freezes',
      'DELETE /plan-freezes/:id', 'GET /plan-freezes/:id/report', 'GET /tasks/:id/time-in-state',
      'GET /tasks/:id/blocked-by', 'GET /reports/time-in-state', 'GET /sites/:siteId/stage-times',
      'GET /knowledge/lessons', 'GET /reports/stage-times', 'GET /reports/team-calendar',
      'GET /reports/site-compare', 'GET /reports/workload', 'GET /reports/library',
      'GET /reports/library/suggest', 'POST /reports/library/folders', 'POST /reports/library/folders/:id/delete',
      'POST /reports/library/tags', 'POST /reports/library/tags/merge', 'POST /reports/library/tags/:id/delete',
      'POST /reports/library/assign-folder', 'POST /reports/library/assign-tags', 'GET /reports/templates',
      'POST /reports/templates', 'GET /reports/templates/default', 'POST /reports/templates/default',
      'GET /reports/templates/:id', 'GET /reports/templates/:id/versions', 'GET /reports/templates/:id/uses',
      'POST /reports/templates/:id/publish', 'POST /reports/templates/:id/archive', 'POST /reports/templates/:id/instantiate',
      'POST /reports/templates/:id/reapply', 'GET /settings/board-pack', 'PUT /settings/board-pack',
      'GET /reports/board-packs', 'POST /reports/board-packs',
      'GET /reports/packs/versions', 'POST /reports/packs/versions', 'GET /reports/packs/compare', 'GET /reports/packs/archive', 'GET /reports/packs/versions/:packKey/:version', 'GET /reports/packs/archive/:id/download', 'POST /reports/packs/archive/:id/resend',
      'POST /pmo-reports/metrics/telecom/compute',
      'GET /reports/source-index', 'GET /reports/source-index/settings', 'PUT /reports/source-index/settings',
      'POST /reports/source-index/certifications/expire-check', 'GET /reports/source-index/certifications/:reportKey', 'POST /reports/source-index/certifications/:reportKey/request',
      'POST /reports/source-index/certifications/:reportKey/grant', 'POST /reports/source-index/certifications/:reportKey/revoke', 'GET /reports/source-index/lineage/:reportKey',
      'POST /reports/source-index/lineage/:reportKey/snapshot', 'GET /reports/source-index/governance/settings', 'PUT /reports/source-index/governance/settings',
      'GET /reports/source-index/versions/:reportKey', 'POST /reports/source-index/versions/:reportKey', 'GET /reports/source-index/versions/:reportKey/diff',
      'POST /reports/source-index/versions/:reportKey/rollback', 'POST /reports/source-index/version/:id/submit', 'POST /reports/source-index/version/:id/approve',
      'POST /reports/source-index/version/:id/reject', 'GET /reports/source-index/quality-monitor', 'POST /reports/source-index/:sourceKey/refresh',
      'POST /reports/source-index/:sourceKey/quality', 'GET /status-updates', 'GET /status-updates/region-health',
      'POST /status-updates', 'PATCH /status-updates/:id', 'GET /dashboard/share-links',
      'POST /dashboard/share-links', 'POST /dashboard/share-links/:id/revoke', 'GET /dashboard/shared/:token',
      'GET /dashboard', 'GET /dashboard/export', 'GET /project-status',
      'GET /project-status/snapshots', 'GET /settings/weight-sets', 'POST /settings/weight-sets',
      'GET /settings/weight-sets/:id', 'PUT /settings/weight-sets/:id', 'POST /settings/weight-sets/:id/preview',
      'POST /settings/weight-sets/:id/publish', 'GET /project-status/manual-items', 'POST /project-status/manual-items/:code/values',
      'GET /tasks/:id/delay-periods', 'POST /tasks/:id/delay-periods', 'POST /tasks/:id/delay-periods/:periodId/void',
      'GET /tasks/:id/slots', 'POST /tasks/:id/slots', 'POST /tasks/:id/slots/suggest',
      'POST /tasks/:id/slots/:slotId/files', 'DELETE /tasks/:id/slots/:slotId/files/:fileId', 'GET /files/:id/download',
      'GET /documents', 'POST /exports/zip', 'GET /exports/zip/:id/download',
      'GET /jobs/:id', 'GET /document-library', 'POST /document-library',
      'GET /document-library/:id', 'PATCH /document-library/:id', 'POST /document-library/:id/publish',
      'GET /document-library/:id/versions', 'GET /document-library/:id/blank-form', 'POST /document-library/:id/blank-form',
      'GET /settings/team-scope-match', 'PUT /settings/team-scope-match', 'GET /settings/contractor-rules',
      'PUT /settings/contractor-rules', 'GET /settings/resolved', 'GET /settings/ui-prefs', 'PUT /settings/ui-prefs', 'GET /settings/group-values', 'GET /settings/where-used/:key', 'GET /settings/scoped',
      'PUT /settings/scoped', 'DELETE /settings/scoped', 'GET /settings/state-kind-colours', 'PUT /settings/state-kind-colours', 'GET /settings/company-score',
      'PUT /settings/company-score', 'GET /settings/company-score/custom-factors', 'PUT /settings/company-score/custom-factors',
      'POST /reports/company-score/freeze', 'GET /reports/company-score/history', 'GET /companies/:id/score/history',
      'GET /reports/company-score', 'GET /companies/:id/score', 'POST /companies/:id/score/adjustment',
      'GET /reports/team-scope-mismatch', 'GET /reports/contractors-completeness', 'GET /reports/gecol-hlc-counts',
      'GET /reports/contractor-performance', 'GET /settings/contractor-performance', 'PUT /settings/contractor-performance',
      'GET /settings/partial-credit', 'PUT /settings/partial-credit', 'GET /settings/alert-rules',
      'GET /settings/alert-rules/link-orphans', 'GET /settings/alert-rules/runs', 'GET /settings/alert-rules/:id/dry-run',
      'GET /settings/alert-rules/:id/log', 'POST /settings/alert-rules', 'PUT /settings/alert-rules/:id', 'GET /settings/alert-rules/:id/deviation-scope', 'PUT /settings/alert-rules/:id/deviation-scope', 'POST /settings/alert-rules/:id/test-alert', 'DELETE /settings/alert-rules/:id',
      'GET /settings/link-triggers', 'GET /settings/automation-tower',
      'PUT /settings/automation-tower/settings', 'POST /settings/automation-tower/jobs/toggle',
      'POST /settings/automation-tower/jobs/retries', 'POST /settings/automation-tower/silent-scan',
      'GET /settings/automation-suite', 'PUT /settings/automation-suite', 'POST /automation-suite/runs', 'GET /automation-suite/alerts',
      'POST /automation-suite/gate-watches', 'POST /automation-suite/alert-decisions', 'GET /automation-suite/compliance-packs', 'GET /automation-suite/compliance-packs/:id/pdf',
      'GET /automation-suite/reconciliation-runs',
      'GET /document-engine/catalogue', 'GET /document-engine/templates/:templateId/download', 'POST /document-engine/imports',
      'GET /document-engine/imports/:id', 'POST /document-engine/imports/:id/submit', 'POST /document-engine/imports/:id/decisions',
      'POST /document-engine/imports/:id/rollback', 'POST /document-engine/master-imports', 'GET /document-engine/master-imports/:id',
      'GET /document-engine/master-imports/:id/diffs', 'POST /document-engine/master-imports/:id/apply', 'POST /document-engine/mapping-preview',
      'POST /document-engine/cleanup-preview', 'POST /document-engine/templates/:templateId/wizard', 'POST /document-engine/exports',
      'GET /document-engine/exports', 'GET /document-engine/exports/:id/download', 'GET /document-engine/schedules',
      'POST /document-engine/schedules', 'PUT /document-engine/schedules/:id', 'DELETE /document-engine/schedules/:id',
      'POST /document-engine/schedules/:id/run', 'GET /document-engine/jobs', 'GET /document-engine/audit',
      'GET /settings/document-engine', 'PUT /settings/document-engine',
      'GET /settings/automation-flows', 'GET /settings/automation-flows/:id/preview',
      'GET /settings/automation-flows/:id/log', 'POST /settings/automation-flows', 'PUT /settings/automation-flows/:id',
      'PUT /settings/automation-flows/governance-settings', 'GET /settings/automation-flows/governance-preview', 'PUT /settings/automation-flows/orchestration-settings', 'GET /settings/automation-flows/event-bus', 'POST /settings/automation-flows/event-bus/:id/replay',
      'GET /settings/automation-reliability',
      'PUT /settings/automation-reliability/settings',
      'POST /settings/automation-reliability/event-guard/checks',
      'POST /settings/automation-reliability/conflict-policies',
      'PUT /settings/automation-reliability/conflict-policies/:id',
      'DELETE /settings/automation-reliability/conflict-policies/:id',
      'POST /settings/automation-reliability/conflicts',
      'POST /settings/automation-reliability/conflict-review/:id/decisions',
      'POST /settings/automation-reliability/sagas',
      'POST /settings/automation-reliability/sagas/:id/step-results',
      'POST /settings/automation-reliability/sagas/:id/compensation-results',
      'POST /settings/automation-reliability/service-identities',
      'PUT /settings/automation-reliability/service-identities/:id',
      'POST /settings/automation-reliability/service-identities/:code/authorizations',
      'PUT /settings/automation-reliability/job-ownership',
      'POST /settings/automation-reliability/ownership-transfers',
      'POST /settings/automation-reliability/dry-runs',
      'GET /settings/automation-reliability/rules/:id/activation-check',
      'GET /register-records/:id/automations',
      'POST /settings/link-triggers', 'PUT /settings/link-triggers/:id', 'POST /settings/link-triggers/:id/preview',
      'GET /me/link-proposals', 'POST /link-proposals/:id/apply', 'POST /link-proposals/:id/dismiss',
      'GET /me/profile', 'GET /me/sessions', 'POST /me/sessions/revoke-others',
      'POST /me/sessions/:id/revoke', 'GET /me/trusted-devices', 'POST /me/trusted-devices/revoke-all',
      'POST /me/trusted-devices/:id/revocation', 'PATCH /me/profile', 'GET /admin/document-search-index',
      'PUT /admin/document-search-index/ocr-enabled', 'GET /me/push', 'GET /me/calendar-feed',
      'POST /me/calendar-feed', 'DELETE /me/calendar-feed', 'GET /me/calendar-feed/:file',
      'POST /me/push/subscribe', 'POST /me/push/unsubscribe', 'GET /me/notification-prefs',
      'PUT /me/notification-prefs', 'POST /me/notification-prefs/snooze', 'POST /me/notification-prefs/test',
      'GET /me/notification-prefs/decisions', 'GET /admin/notification-personal', 'PUT /admin/notification-personal',
      'GET /admin/notification-quiet-summary', 'PUT /admin/notification-quiet-summary', 'GET /admin/notification-channel-failure',
      'PUT /admin/notification-channel-failure', 'GET /admin/notification-alert-dedupe', 'PUT /admin/notification-alert-dedupe',
      'GET /admin/notification-escalation', 'PUT /admin/notification-escalation', 'GET /admin/web-push',
      'GET /admin/web-push/transport', 'PUT /admin/web-push/transport', 'POST /admin/web-push/generate', 'POST /admin/web-push/test', 'GET /admin/web-push/subscriptions', 'DELETE /admin/web-push/subscriptions/:id', 'PATCH /me/preferences',
      'POST /me/password', 'POST /me/email-change', 'DELETE /me/email-change',
      'POST /me/two-factor/enrol/start', 'POST /me/two-factor/enrol/confirm', 'POST /me/two-factor/disable',
      'GET /email-change-requests', 'POST /email-change-requests/:id/decide', 'PUT /users/:id/two-factor/enforced',
      'GET /audit-log', 'POST /audit-log/exports', 'GET /audit-log/exports/:id/download',
      'GET /audit-log/archive', 'POST /audit-log/archive/exports', 'GET /audit-log/archive/exports/:id/download',
      'GET /audit-log/field-changes', 'GET /audit-log/field-history', 'GET /audit-log/integrity',
      'GET /security-log', 'POST /security-log/exports', 'GET /security-log/exports/:id/download',
      'GET /security-log/integrity', 'GET /system-log', 'GET /sessions/active',
      'POST /sessions/:id/revoke', 'POST /users/:id/sessions/revoke', 'GET /admin/sessions',
      'POST /admin/sessions/:id/end', 'GET /admin/job-runs', 'GET /admin/deployments',
      'GET /admin/security-alerts', 'POST /admin/security-alerts/:id/ack', 'GET /settings/log-retention',
      'PUT /settings/log-retention', 'GET /settings/log-legal-hold', 'PUT /settings/log-legal-hold',
      'GET /settings/security-alerts', 'PUT /settings/security-alerts', 'GET /reports/activity',
      'GET /admin/mail/status', 'GET /admin/mail/transport', 'PUT /admin/mail/transport',
      'POST /admin/mail/test', 'GET /admin/mail/outbox', 'POST /admin/mail/outbox/:id/retry',
      'GET /admin/log-integrity/runs', 'POST /admin/log-integrity/runs', 'GET /admin/log-integrity/runs/:id',
      'GET /health', 'POST /csp-report', 'PATCH /sites/:id',
      'GET /registers/:key/records/:id/slots', 'POST /registers/:key/records/:id/slots', 'POST /registers/:key/records/:id/slots/:slotId/files',
      'DELETE /registers/:key/records/:id/slots/:slotId/files/:fileId', 'GET /snag-types', 'POST /snag-types',
      'PATCH /snag-types/:id', 'GET /sites/:id/snags', 'POST /sites/:id/snags',
      'GET /snags/:id', 'PATCH /snags/:id', 'POST /snags/:id/photos',
      'DELETE /snags/:id/photos/:photoId', 'POST /snags/:id/submit', 'POST /snags/:id/review',
      'POST /snags/:id/approve', 'POST /snags/:id/reject', 'GET /sites/:id/applicability',
      'POST /sites/:id/applicability/apply', 'POST /sites/:id/scope-exceptions', 'POST /sites/:id/scope-exceptions/:exceptionId/revoke',
      'GET /sites/:id/gate-events', 'GET /settings/scope-flags', 'PUT /settings/scope-flags',
      'GET /settings/scenario-rules', 'PUT /settings/scenario-rules', 'GET /settings/sla-master-columns',
      'GET /settings/sla-e2e-bounds', 'PUT /settings/sla-e2e-bounds', 'GET /sites/:id/sla-e2e',
      'POST /users/:id/two-factor/enrol-code', 'POST /users/:id/delete', 'POST /users/:id/restore', 'GET /groups',
      'GET /groups/:id', 'POST /groups/:id/members', 'DELETE /groups/:id/members/:userId', 'GET /departments',
      'POST /departments', 'PATCH /departments/:id', 'PUT /users/:id/org', 'GET /messages/contacts',
      'GET /messages/threads', 'POST /messages/threads', 'GET /messages/threads/:id', 'POST /messages/threads/:id/replies',
      'POST /messages/threads/:id/read', 'GET /announcements', 'POST /announcements', 'GET /announcements/:id',
      'GET /announcements/:id/responses', 'GET /announcements/:id/responses/export', 'POST /announcements/:id/respond', 'GET /me/announcements/pending',
      'GET /regions', 'GET /roles', 'POST /roles', 'GET /roles/:id',
      'PATCH /roles/:id', 'GET /permissions/catalogue', 'POST /access-requests', 'GET /access-requests/texts',
      'PUT /access-requests/texts', 'GET /access-requests', 'POST /access-requests/:id/decision', 'GET /permissions/unopenable-modules',
      'GET /permission-profiles', 'POST /permission-profiles', 'GET /permission-profiles/:id', 'PUT /permission-profiles/:id',
      'GET /users/:id/assignments', 'GET /assignments', 'GET /assignments/unknown-modules', 'POST /assignments/bulk-assign',
      'POST /assignments/bulk-update', 'POST /assignments/bulk-end', 'POST /assignments/copy', 'GET /delegations',
      'POST /delegations', 'POST /delegations/:id/revoke', 'GET /sites', 'GET /sites/:id',
      'GET /sites/:id/tasks', 'GET /sites/:id/weekly-status-draft', 'GET /tasks/:id', 'PATCH /tasks/:id',
      'POST /tasks/:id/start', 'POST /tasks/:id/submit', 'POST /tasks/:id/review', 'POST /tasks/:id/approve',
      'POST /tasks/:id/reject', 'POST /tasks/:id/claim', 'POST /tasks/:id/release', 'GET /tasks/:id/history',
      'GET /tasks/:id/comments', 'POST /tasks/:id/comments', 'GET /approvals', 'POST /approvals/bulk',
      'GET /matrix', 'PATCH /matrix', 'GET /matrix/coverage', 'GET /matrix/simulate',
      'GET /matrix/levels', 'GET /recycle-bin', 'PUT /recycle-bin/retention', 'POST /recycle-bin/:id/restore',
      'GET /registers', 'GET /registers/:key/duplicate-check', 'GET /registers/:key/records', 'POST /registers/:key/records',
      'GET /registers/:key/records/:id', 'PATCH /registers/:key/records/:id', 'POST /registers/:key/records/:id/submit', 'POST /registers/:key/records/:id/review',
      'POST /registers/:key/records/:id/approve', 'POST /registers/:key/records/:id/reject', 'POST /registers/:key/records/:id/claim', 'POST /registers/:key/records/:id/release',
      'POST /registers/:key/records/:id/void', 'GET /registers/:key/records/:id/history', 'GET /registers/:key/records/:id/versions', 'POST /registers/:key/records/:id/versions',
      'POST /registers/:key/records/:id/triage', 'GET /templates', 'GET /templates/:id/changes', 'GET /templates/:id/download',
      'GET /import-batches', 'GET /import-batches/limits', 'GET /data-hub/summary', 'GET /finance-hub/summary',
      'GET /finance-hub/controls', 'GET /finance-hub/outstanding', 'GET /finance-hub/budget', 'GET /settings/finance-budgets',
      'PUT /settings/finance-budgets', 'GET /custom-registers', 'POST /custom-registers', 'GET /custom-registers/:key',
      'PATCH /custom-registers/:key', 'POST /custom-registers/:key/enable', 'POST /import-batches', 'GET /import-batches/:id',
      'GET /import-batches/:id/rows', 'GET /import-batches/:id/error-report', 'POST /import-batches/:id/submit', 'POST /import-batches/:id/decisions',
      'POST /import-batches/:id/undo', 'GET /master-import/runs', 'POST /master-import/runs', 'GET /master-import/runs/:id',
      'GET /master-import/runs/:id/diffs', 'GET /master-import/runs/:id/export', 'GET /master-import/runs/:id/file', 'POST /master-import/runs/:id/apply',
      'PATCH /master-import/diffs/:id', 'GET /template-mapping', 'POST /template-mapping', 'GET /import-aliases',
      'PUT /import-aliases', 'GET /import-header-aliases', 'PUT /import-header-aliases', 'GET /import-intake',
      'POST /import-intake/stage', 'POST /import-intake/decide', 'GET /notifications', 'POST /notifications/read-all',
      'POST /notifications/:id/read', 'POST /notifications/:id/unread', 'POST /notifications/:id/snooze', 'GET /me/follows',
      'PUT /sites/:id/follow', 'DELETE /sites/:id/follow', 'PUT /registers/:key/records/:id/follow', 'DELETE /registers/:key/records/:id/follow',
      'GET /registers/:key/records/:id/comments', 'POST /registers/:key/records/:id/comments', 'PUT /comments/:id/reactions', 'DELETE /comments/:id/reactions',
      'PUT /comments/:id/resolved', 'DELETE /comments/:id/resolved', 'GET /plan-freezes', 'POST /plan-freezes',
      'DELETE /plan-freezes/:id', 'GET /plan-freezes/:id/report', 'GET /tasks/:id/time-in-state', 'GET /tasks/:id/blocked-by',
      'GET /reports/time-in-state', 'GET /sites/:siteId/stage-times', 'GET /knowledge/lessons', 'GET /reports/stage-times',
      'GET /reports/team-calendar', 'GET /reports/site-compare', 'GET /reports/workload', 'GET /status-updates',
      'GET /status-updates/region-health', 'POST /status-updates', 'PATCH /status-updates/:id', 'GET /dashboard/share-links',
      'POST /dashboard/share-links', 'POST /dashboard/share-links/:id/revoke', 'GET /dashboard/shared/:token', 'GET /dashboard',
      'GET /dashboard/export', 'GET /project-status', 'GET /project-status/snapshots', 'GET /settings/weight-sets',
      'POST /settings/weight-sets', 'GET /settings/weight-sets/:id', 'PUT /settings/weight-sets/:id', 'POST /settings/weight-sets/:id/preview',
      'POST /settings/weight-sets/:id/publish', 'GET /project-status/manual-items', 'POST /project-status/manual-items/:code/values', 'GET /tasks/:id/delay-periods',
      'POST /tasks/:id/delay-periods', 'POST /tasks/:id/delay-periods/:periodId/void', 'GET /tasks/:id/slots', 'POST /tasks/:id/slots',
      'POST /tasks/:id/slots/suggest', 'POST /tasks/:id/slots/:slotId/files', 'DELETE /tasks/:id/slots/:slotId/files/:fileId', 'GET /files/:id/download',
      'GET /documents', 'POST /exports/zip', 'GET /exports/zip/:id/download', 'GET /jobs/:id',
      'GET /document-library', 'POST /document-library', 'GET /document-library/:id', 'PATCH /document-library/:id',
      'POST /document-library/:id/publish', 'GET /document-library/:id/versions', 'GET /document-library/:id/blank-form', 'POST /document-library/:id/blank-form',
      'GET /settings/team-scope-match', 'PUT /settings/team-scope-match', 'GET /settings/contractor-rules', 'PUT /settings/contractor-rules', 'GET /settings/resolved', 'GET /settings/scoped', 'PUT /settings/scoped', 'DELETE /settings/scoped', 'GET /settings/company-score',
      'PUT /settings/company-score', 'GET /settings/company-score/custom-factors', 'PUT /settings/company-score/custom-factors', 'POST /reports/company-score/freeze',
      'GET /reports/company-score/history', 'GET /companies/:id/score/history', 'GET /reports/company-score', 'GET /companies/:id/score', 'POST /companies/:id/score/adjustment',
      'GET /reports/team-scope-mismatch', 'GET /reports/contractors-completeness', 'GET /reports/gecol-hlc-counts', 'GET /reports/contractor-performance', 'GET /settings/contractor-performance',
      // contract 0.15.242: the generic alert rules (apps/api: settings; migration 0342)
      'PUT /settings/contractor-performance', 'GET /settings/partial-credit', 'PUT /settings/partial-credit', 'GET /settings/alert-rules', 'GET /settings/alert-rules/link-orphans',
      'GET /settings/alert-rules/runs', 'GET /settings/alert-rules/:id/dry-run', 'GET /settings/alert-rules/:id/log', 'POST /settings/alert-rules', 'PUT /settings/alert-rules/:id',
      'GET /settings/link-triggers', 'POST /settings/link-triggers', 'PUT /settings/link-triggers/:id', 'POST /settings/link-triggers/:id/preview', 'GET /me/link-proposals',
      // contract 0.9.2: the self-service profile (details, email change and its decision, password, two-factor self-service, enforced mark)
      'POST /link-proposals/:id/apply', 'POST /link-proposals/:id/dismiss', 'GET /me/profile', 'GET /me/sessions', 'POST /me/sessions/revoke-others',
      'POST /me/sessions/:id/revoke', 'PATCH /me/profile', 'GET /admin/document-search-index', 'PUT /admin/document-search-index/ocr-enabled', 'GET /me/push', 'GET /me/calendar-feed',
      'POST /me/calendar-feed', 'DELETE /me/calendar-feed', 'GET /me/calendar-feed/:file', 'POST /me/push/subscribe', 'POST /me/push/unsubscribe',
      'GET /me/notification-prefs', 'PUT /me/notification-prefs', 'POST /me/notification-prefs/snooze', 'POST /me/notification-prefs/test', 'GET /me/notification-prefs/decisions',
      'GET /admin/notification-personal', 'PUT /admin/notification-personal', 'GET /admin/notification-escalation', 'PUT /admin/notification-escalation', 'GET /admin/web-push',
      'PATCH /me/preferences', 'POST /me/password', 'POST /me/email-change', 'DELETE /me/email-change', 'POST /me/two-factor/enrol/start',
      'POST /me/two-factor/enrol/confirm', 'POST /me/two-factor/disable', 'GET /email-change-requests', 'POST /email-change-requests/:id/decide', 'PUT /users/:id/two-factor/enforced',
      // contract 0.10.0: the logs core
      'GET /audit-log', 'POST /audit-log/exports', 'GET /audit-log/exports/:id/download', 'GET /audit-log/field-changes', 'GET /audit-log/field-history',
      'GET /audit-log/integrity', 'GET /security-log', 'POST /security-log/exports', 'GET /security-log/exports/:id/download', 'GET /security-log/integrity',
      'GET /system-log', 'GET /sessions/active', 'POST /sessions/:id/revoke', 'POST /users/:id/sessions/revoke', 'GET /admin/sessions',
      'POST /admin/sessions/:id/end', 'GET /admin/job-runs', 'GET /admin/deployments', 'GET /admin/security-alerts', 'POST /admin/security-alerts/:id/ack',
      'GET /settings/log-retention', 'PUT /settings/log-retention', 'GET /settings/security-alerts', 'PUT /settings/security-alerts', 'GET /reports/activity',
      'GET /admin/mail/status', 'POST /admin/mail/test', 'GET /admin/mail/outbox', 'POST /admin/mail/outbox/:id/retry', 'GET /admin/log-integrity/runs',
      // contract 0.11.1: the documents follow-up (Q130 to Q132)
      'POST /admin/log-integrity/runs', 'GET /admin/log-integrity/runs/:id', 'GET /health', 'POST /csp-report', 'PATCH /sites/:id',
      'GET /registers/:key/records/:id/slots', 'POST /registers/:key/records/:id/slots', 'POST /registers/:key/records/:id/slots/:slotId/files', 'DELETE /registers/:key/records/:id/slots/:slotId/files/:fileId', 'GET /snag-types',
      'POST /snag-types', 'PATCH /snag-types/:id', 'GET /sites/:id/snags', 'POST /sites/:id/snags', 'GET /snags/:id',
      'PATCH /snags/:id', 'POST /snags/:id/photos', 'DELETE /snags/:id/photos/:photoId', 'POST /snags/:id/submit', 'POST /snags/:id/review',
      // contract 0.12.0 (P1): scenario applicability, scope exceptions, gate history, scenario rules, SLA sheet columns
      'POST /snags/:id/approve', 'POST /snags/:id/reject', 'GET /sites/:id/applicability', 'POST /sites/:id/applicability/apply', 'POST /sites/:id/scope-exceptions', 'POST /sites/:id/scope-exceptions/:exceptionId/revoke', 'GET /sites/:id/gate-events', 'GET /settings/scope-flags', 'PUT /settings/scope-flags', 'GET /settings/scenario-rules', 'PUT /settings/scenario-rules', 'GET /settings/sla-master-columns', 'GET /settings/sla-e2e-bounds', 'PUT /settings/sla-e2e-bounds', 'GET /sites/:id/sla-e2e',
      // contract 0.12.1: P7 warehouse (TE dispatch, region WL vendors, missing configuration, numbering)
      'GET /warehouse/dispatch-status', 'GET /warehouse/materials-flow', 'GET /warehouse/dispatch-status/:id',
      'GET /warehouse/pac-settings', 'PUT /warehouse/pac-settings', 'GET /warehouse/region-vendors',
      'PUT /warehouse/region-vendors/:id', 'GET /warehouse/items/:id/suppliers', 'PUT /warehouse/items/:id/suppliers/:pid',
      'GET /warehouse/reorder-limits', 'PUT /warehouse/reorder-limits/:id', 'GET /warehouse/rma',
      'GET /warehouse/rma/suppliers', 'GET /warehouse/rma/prefill', 'POST /warehouse/rma',
      'POST /warehouse/rma/:id/status', 'GET /warehouse/config-gaps', 'POST /warehouse/quarantine-exits',
      'GET /settings/job-registry', 'PUT /settings/job-registry', 'GET /settings/durable-jobs', 'PUT /settings/durable-jobs/settings', 'POST /settings/durable-jobs/dead/:id/requeue', 'POST /settings/durable-jobs/circuits/reset', 'GET /settings/loop-activation',
      'POST /settings/loop-activation/:code/tests', 'PUT /settings/loop-activation/:code', 'GET /settings/registry',
      'GET /settings/registry/completeness', 'POST /settings/registry', 'PUT /settings/registry/:key',
      'GET /number-sequences', 'POST /number-sequences', 'PATCH /number-sequences/:id',
      'POST /snags/:id/photos/:photoId/evidence', 'GET /snag-severities', 'PUT /snag-severities',
      'GET /settings/documents-qc', 'PUT /settings/documents-qc', 'GET /list-catalogues',
      'POST /list-catalogues', 'GET /list-catalogues/:code', 'PATCH /list-catalogues/:code',
      'POST /list-catalogues/:code/values', 'PATCH /list-catalogues/:code/values/:valueId', 'DELETE /list-catalogues/:code/values/:valueId',
      'GET /registers/:key/records/:id/legacy-conversion', 'POST /registers/:key/records/:id/legacy-conversion', 'POST /me/email-change/verify',
      'POST /me/email-change/resend', 'POST /me/phone-change', 'DELETE /me/phone-change', 'GET /me/attendance', 'GET /me/attendance/sites',
      'POST /me/attendance/clock-in', 'POST /me/attendance/clock-out', 'GET /admin/attendance/config', 'PUT /admin/attendance/config',
      'GET /admin/attendance/daily', 'GET /admin/attendance/register', 'POST /admin/attendance/linkage', 'GET /admin/attendance/holidays', 'GET /admin/attendance/exceptions', 'GET /admin/attendance/approvals',
      'GET /admin/attendance/payroll', 'GET /admin/attendance/payroll.csv', 'POST /admin/attendance/entries/decide-many',
      'POST /admin/attendance/entries/:id/decide', 'POST /admin/attendance/entries/:id/adjust', 'GET /me/attendance/field-options', 'POST /me/attendance/clock-in-field', 'POST /me/attendance/entries/:id/field-link', 'GET /admin/attendance/field-link/config', 'PUT /admin/attendance/field-link/config', 'GET /admin/attendance/distance-report', 'GET /admin/attendance/distance-report.csv', 'GET /admin/attendance/field-dashboard', 'POST /admin/attendance/field-ask-draft', 'GET /phone-change-requests',
      'POST /phone-change-requests/:id/decide', 'POST /sites/:id/change-proposals', 'GET /saved-views', 'POST /saved-views',
      'POST /saved-views/import', 'GET /saved-views/filter-fields', 'GET /saved-views/filter-fields/:field/values', 'GET /projects',
      'PUT /projects/default', 'GET /settings/multi-project', 'PUT /settings/multi-project', 'GET /portfolio/rollup',
      'GET /settings/dashboard/portfolio', 'PUT /settings/dashboard/portfolio', 'GET /saved-views/:id', 'PATCH /saved-views/:id',
      'POST /saved-views/:id/deactivate', 'POST /saved-views/:id/restore', 'POST /saved-views/:id/transfer', 'GET /saved-views/:id/versions',
      'GET /warehouse/pac-settings',
      'PUT /warehouse/pac-settings',
      'GET /warehouse/region-vendors', 'PUT /warehouse/region-vendors/:id',
      'GET /warehouse/items/:id/suppliers',
      'PUT /warehouse/items/:id/suppliers/:pid',
      'GET /warehouse/reorder-limits',
      'PUT /warehouse/reorder-limits/:id',
      'GET /warehouse/rma',
      'GET /warehouse/rma/suppliers',
      'GET /warehouse/rma/prefill',
      'POST /warehouse/rma',
      'POST /warehouse/rma/:id/status',
      'GET /warehouse/config-gaps',
      'POST /warehouse/quarantine-exits',
      'GET /settings/job-registry',
      'PUT /settings/job-registry',
      'GET /settings/registry',
      'GET /number-sequences',
      'POST /number-sequences',
      'PATCH /number-sequences/:id',
      'POST /snags/:id/photos/:photoId/evidence',
      'GET /snag-severities',
      'PUT /snag-severities',
      'GET /settings/documents-qc',
      'PUT /settings/documents-qc',
      // contract 0.12.5 (P5): the list catalogue and the conversion of the old text of a meeting
      'GET /list-catalogues', 'POST /list-catalogues', 'GET /list-catalogues/:code', 'PATCH /list-catalogues/:code', 'POST /list-catalogues/:code/values',
      'PATCH /list-catalogues/:code/values/:valueId', 'DELETE /list-catalogues/:code/values/:valueId', 'GET /registers/:key/records/:id/legacy-conversion', 'POST /registers/:key/records/:id/legacy-conversion',
      // contract 0.12.6 (P8): email code, phone change and its decision
      'POST /me/email-change/verify', 'POST /me/email-change/resend', 'POST /me/phone-change', 'DELETE /me/phone-change', 'GET /phone-change-requests',
      'POST /phone-change-requests/:id/decide',
      // contract 0.12.10: P4a (Q225 site change proposals)
      'POST /sites/:id/change-proposals', 'GET /saved-views', 'POST /saved-views', 'POST /saved-views/import', 'GET /saved-views/filter-fields',
      'GET /saved-views/filter-fields/:field/values', 'GET /saved-views/:id', 'PATCH /saved-views/:id', 'POST /saved-views/:id/deactivate', 'POST /saved-views/:id/restore',
      'POST /saved-views/:id/transfer', 'GET /saved-views/:id/versions',
      // contract 0.15.246 (item 17, migration 0345): the soft "... is editing this record" notice
      'POST /presence/editing', 'POST /presence/editing/stop', 'GET /presence/editing', 'GET /me/dashboard-layout', 'PUT /me/dashboard-layout/:tab',
      'DELETE /me/dashboard-layout/:tab', 'GET /me/dashboard-templates', 'POST /me/dashboard-templates', 'POST /me/dashboard-templates/:id/apply',
      'DELETE /me/dashboard-templates/:id', 'GET /me/home-pins', 'POST /saved-views/:id/pin', 'POST /saved-views/:id/unpin', 'GET /me/default-views',
      'POST /saved-views/:id/set-default', 'POST /saved-views/:id/clear-default', 'GET /labels', 'POST /labels', 'GET /labels/links',
      'PATCH /labels/:id', 'POST /labels/:id/archive', 'POST /labels/:id/assign', 'POST /labels/:id/unassign', 'GET /record-templates',
      'POST /record-templates', 'POST /record-templates/:id/archive', 'GET /me/drafts', 'GET /me/drafts/:key', 'PUT /me/drafts/:key',
      'DELETE /me/drafts/:key', 'POST /registers/quality/records/:id/cancel-snag', 'POST /registers/quality/records/:id/reinspect',
      'GET /registers/quality/initiation-ai-drafts', 'GET /registers/quality/initiation-ai-drafts/:id',
      'POST /registers/quality/initiation-ai-drafts', 'POST /registers/quality/initiation-ai-draft',
      'POST /registers/quality/initiation-ai-drafts/:id/transition', 'POST /registers/quality/initiation-assessment',
      'GET /registers/quality/ncr-report', 'POST /registers/quality/records/:id/ncr', 'POST /registers/quality/records/:id/capa-close',
      'POST /registers/quality/roles', 'GET /registers/meetings/records/:id/carry-state', 'POST /registers/meetings/records/:id/carry-actions',
      'POST /sites', 'GET /site-drafts', 'GET /site-drafts/:id', 'PATCH /site-drafts/:id', 'DELETE /site-drafts/:id', 'POST /site-drafts/:id/submit',
      'POST /site-drafts/:id/decide', 'GET /settings/calendar-confirmation', 'PUT /settings/calendar-confirmation',
      'GET /settings/calendar/reminder-days', 'PUT /settings/calendar/reminder-days', 'GET /settings/calendar/engine',
      'PUT /settings/calendar/engine', 'GET /settings/mail-policy', 'PUT /settings/mail-policy',
      // Security completion (99985): secret registry, mail bounce, build guard, signed bounce webhook.
      'GET /settings/secrets', 'POST /settings/secrets/:key/rotation', 'GET /settings/mail-bounce',
      'PUT /settings/mail-bounce', 'POST /settings/mail-bounce/suppressions', 'POST /mail/bounce-webhook',
      'GET /settings/build-guard', 'PUT /settings/build-guard', 'POST /settings/build-guard/verify-token',
      'GET /settings/approvals/limits',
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
      'POST /settings/marketplace/requests/:id/withdraw', 'PUT /settings/marketplace/requests/:id/decision',
      'POST /settings/marketplace/requests/:id/apply', 'GET /settings/marketplace/releases', 'POST /settings/marketplace/releases',
      'PUT /settings/marketplace/releases/:id/enabled',
      'GET /settings/marketplace', 'GET /settings/marketplace/external-suspended',
      'PUT /settings/marketplace/external-suspended', 'POST /settings/marketplace/packages/test',
      'POST /settings/marketplace/packages/install', 'GET /settings/marketplace/packages',
      'PUT /settings/marketplace/packages/:key/enabled', 'DELETE /settings/marketplace/packages/:key',
      'GET /settings/marketplace/packages/:key/translations',
      'GET /settings/updater/config', 'PUT /settings/updater/config',
      'POST /settings/updater/feed/test', 'POST /settings/updater/feed/check',
      'POST /settings/updater/feed/apply', 'GET /settings/updater/support-link', 'GET /settings/updater/mobile-summary', 'GET /settings/updater/report-center',
      'POST /settings/updater/wipe', 'GET /settings/marketplace/remote',
      'PUT /settings/marketplace/remote', 'DELETE /settings/marketplace/remote',
      'POST /settings/marketplace/remote/test', 'POST /settings/marketplace/remote/browse',
      'POST /settings/marketplace/remote/install',
      'GET /settings/client-setup', 'PUT /settings/client-setup/branding', 'PUT /settings/client-setup/trial', 'GET /settings/client-setup/trial/status', 'GET /ui/public/client-branding', 'GET /settings/client-setup/footer', 'PUT /settings/client-setup/footer', 'GET /ui/public/system-footer',
      'GET /settings/identity', 'PUT /settings/identity', 'GET /settings/field-forms',
      'PUT /settings/field-forms', 'POST /sites/:id/field-forms', 'GET /sites/:id/field-forms', 'GET /field-forms/:id/signature', 'GET /field-forms/:id/photos/:key', 'GET /field-forms/:id/qc', 'POST /field-forms/:id/qc-decision', 'GET /sites/:id/field-forms/qc-report', 'POST /field-forms/:id/qc-ai-draft',
      'DELETE /me/dashboard-layout/:tab', 'GET /me/dashboard-templates', 'POST /me/dashboard-templates', 'POST /me/dashboard-templates/:id/apply', 'DELETE /me/dashboard-templates/:id',
      // contract 0.15.245 (0344): pin a saved view as a personal home card
      'GET /me/home-pins', 'POST /saved-views/:id/pin', 'POST /saved-views/:id/unpin',
      // contract 0.15.582 (0655): a default saved view per screen
      'GET /me/default-views', 'POST /saved-views/:id/set-default', 'POST /saved-views/:id/clear-default',
      // contract 0.15.620 (0740): personal coloured labels on records
      'GET /labels', 'POST /labels', 'GET /labels/links', 'PATCH /labels/:id', 'POST /labels/:id/archive',
      'POST /labels/:id/assign', 'POST /labels/:id/unassign',
      // contract 0.15.621 (0741): personal record templates
      'GET /record-templates', 'POST /record-templates', 'POST /record-templates/:id/archive', 'GET /me/drafts', 'GET /me/drafts/:key',
      'PUT /me/drafts/:key', 'DELETE /me/drafts/:key',
      // contract 0.13.2: follow-up group C (Q267 cancel of a mistaken Quality snag record)
      'POST /registers/quality/records/:id/cancel-snag', 'GET /registers/meetings/records/:id/carry-state', 'POST /registers/meetings/records/:id/carry-actions',
      // contract 0.14.0: site creation (Q460): the draft and its life
      'POST /sites', 'GET /site-drafts', 'GET /site-drafts/:id', 'PATCH /site-drafts/:id', 'DELETE /site-drafts/:id',
      'POST /site-drafts/:id/submit', 'POST /site-drafts/:id/decide',
      // contract 0.14.2: the official calendar confirmation (Q440) and the mail notification kinds (Q441)
      'GET /settings/calendar-confirmation', 'PUT /settings/calendar-confirmation', 'GET /settings/calendar/reminder-days', 'PUT /settings/calendar/reminder-days', 'GET /settings/calendar/engine',
      'PUT /settings/calendar/engine', 'GET /settings/mail-policy', 'PUT /settings/mail-policy', 'GET /settings/start-checklist', 'GET /settings/mail-notification-kinds',
      'PUT /settings/mail-notification-kinds',
      // contract 0.14.3: the one-time historical-load document waiver (Q462)
      'GET /settings/historical-waiver', 'PUT /settings/historical-waiver',
      // contract 0.14.5: the site map of the dashboard (OV-12)
      'GET /dashboard/site-map',
      // contract 0.15.803: the activity heat calendar of the dashboard (item 9)
      'GET /dashboard/activity-calendar',
      // contract 0.15.804: the sparklines of the dashboard (item 10)
      'GET /dashboard/sparklines',
      // contract 0.15.1070: the alerts strip of the dashboard (FINAL-D3)
      'GET /dashboard/alerts-strip',
      // contract 0.14.6: the background threshold of batches (Settings, Imports)
      'GET /settings/imports', 'PUT /settings/imports', 'GET /settings/duplicate-rows', 'PUT /settings/duplicate-rows', 'GET /settings/imports/upload-policy',
      'PUT /settings/imports/upload-policy', 'GET /settings/imports/match', 'PUT /settings/imports/match', 'POST /settings/imports/match/test', 'GET /settings/imports/merge',
      'PUT /settings/imports/merge', 'GET /settings/site-merge/log', 'GET /settings/template-change-notice', 'PUT /settings/template-change-notice',
      // contract 0.15.1: the shared layout of the side menu
      'GET /settings/nav-layout', 'PUT /settings/nav-layout',
      // contract 0.15.5073: the App Marketplace approval workflow and release records (FT-32 PART 2)
      'GET /settings/marketplace/approvals', 'PUT /settings/marketplace/approvals', 'GET /settings/marketplace/requests', 'POST /settings/marketplace/requests', 'POST /settings/marketplace/requests/:id/withdraw', 'PUT /settings/marketplace/requests/:id/decision', 'POST /settings/marketplace/requests/:id/apply', 'GET /settings/marketplace/releases', 'POST /settings/marketplace/releases', 'PUT /settings/marketplace/releases/:id/enabled',
      // contract 0.15.41: Settings, Identity & themes
      'GET /settings/identity', 'PUT /settings/identity', 'GET /settings/field-forms', 'PUT /settings/field-forms', 'POST /sites/:id/field-forms',
      'GET /sites/:id/field-forms', 'GET /field-forms/:id/signature',
      // contract 0.15.97: Settings, Screens, Login page and its public read
      'GET /settings/login-page', 'PUT /settings/login-page', 'GET /settings/ops-limits', 'PUT /settings/ops-limits', 'GET /settings/file-limits',
      'PUT /settings/file-limits', 'GET /settings/connect-mobile-features', 'PUT /settings/connect-mobile-features',
      'GET /settings/connect-mobile-push-keys', 'PUT /settings/connect-mobile-push-keys', 'POST /settings/connect-mobile-test-send', 'POST /settings/connect-mobile-signing-key/generate',
      'POST /settings/connect-mobile-signing-key/import', 'GET /settings/connect-mobile-signing-key/state',
      'POST /settings/connect-mobile-signing-key/export', 'GET /connect-mobile/interface', 'GET /connect-mobile/app-releases', 'GET /connect-mobile/devices',
      'POST /connect-mobile/push/register', 'POST /connect-mobile/push/unregister', 'POST /connect-mobile/sync/actions',
      'GET /connect-mobile/app-releases/:platform/download', 'GET /settings/connect-mobile-build', 'PUT /settings/connect-mobile-build',
      'POST /settings/connect-mobile-build/dispatch', 'POST /connect-mobile/build-inventory', 'POST /connect-mobile/build-release',
      'POST /settings/connect-mobile-signing-key/delete', 'POST /settings/connect-mobile-test', 'PUT /settings/connect-mobile-google-services',
      'PUT /settings/connect-mobile-ios-signing', 'GET /settings/meeting-carry-over', 'PUT /settings/meeting-carry-over', 'POST /exports', 'GET /exports', 'GET /exports/kinds', 'GET /exports/drill/:kind/:id', 'GET /exports/layouts/by-key/:report_key', 'PUT /exports/layouts/by-key/:report_key', 'DELETE /exports/layouts/by-key/:report_key', 'GET /exports/external-sources', 'GET /exports/external-sources/visible', 'PUT /exports/external-sources', 'POST /exports/external-sources/:id/test', 'GET /exports/external-sources/:id/read', 'DELETE /exports/external-sources/:id',
      'GET /exports/:id/download', 'GET /engines/import/profiles', 'POST /engines/import/paste-preview', 'POST /engines/import/column-mapping/learn',
      'POST /engines/import/column-mapping/suggest', 'GET /engines/templates/kinds', 'POST /engines/templates/render', 'GET /engines/settings',
      'PUT /engines/settings', 'GET /settings/system-values/:group', 'PUT /settings/system-values/:group', 'GET /pmo-baseline/status',
      'GET /pmo-baseline/versions', 'GET /pmo-baseline/versions/:id', 'POST /pmo-baseline/versions/draft', 'POST /pmo-baseline/versions/:id/entries',
      'POST /pmo-baseline/versions/:id/approve', 'POST /pmo-baseline/versions/:id/costs', 'POST /pmo-baseline/versions/:id/match-costs',
      'GET /pmo-baseline/evm/:site_id', 'GET /pmo-baseline/evm/:site_id/availability', 'GET /pmo-baseline/progress/:site_id',
      'GET /pmo-baseline/actuals/:site_id', 'GET /pmo-baseline/periods', 'GET /pmo-baseline/periods/match', 'POST /pmo-baseline/periods',
      'POST /pmo-baseline/periods/:id/close', 'POST /pmo-baseline/person-rates', 'GET /pmo-baseline/scenarios', 'GET /pmo-baseline/scenarios/:id',
      'POST /pmo-baseline/scenarios', 'POST /pmo-baseline/scenarios/:id/links', 'POST /pmo-baseline/scenarios/:id/status', 'GET /pmo-baseline/evm',
      'GET /pmo-baseline/plc-budget/budgets', 'GET /pmo-baseline/plc-budget/budgets/:id', 'POST /pmo-baseline/plc-budget/assess',
      'POST /pmo-baseline/procurement-match/assess', 'POST /pmo-baseline/plc-budget/budgets', 'POST /pmo-baseline/plc-budget/budgets/:id/drawdown',
      'POST /pmo-baseline/plc-business-case-finance/assess', 'POST /pmo-baseline/plc-governance/layer', 'GET /pmo-baseline/evm/settings',
      'POST /pmo-baseline/evm/settings', 'POST /pmo-baseline/evm-records/:kind', 'GET /pmo-baseline/plc-tolerance/settings',
      'POST /pmo-baseline/plc-tolerance/settings', 'POST /pmo-baseline/plc-tolerance/assess', 'GET /pmo-baseline/pmi-uncertainty/settings',
      'POST /pmo-baseline/pmi-uncertainty/settings', 'POST /pmo-baseline/pmi-uncertainty/simulate', 'GET /pmo-baseline/plc-governance/settings',
      'POST /pmo-baseline/plc-governance/settings', 'POST /pmo-baseline/plc-governance/assess', 'POST /pmo-baseline/plc-governance/decisions',
      'GET /pmo-baseline/plc-governance/decisions', 'GET /pmo-baseline/plc-governance/decisions/:id',
      'POST /pmo-baseline/plc-governance/decisions/:id/vote', 'POST /pmo-baseline/plc-governance/delegations',
      'GET /pmo-baseline/plc-governance/delegations', 'POST /pmo-baseline/plc-governance/delegations/:id/revoke',
      'POST /pmo-baseline/plc-governance/alternates', 'GET /pmo-baseline/plc-governance/alternates',
      'POST /pmo-baseline/plc-governance/alternates/:id/activate', 'POST /pmo-baseline/plc-governance/revocations',
      'GET /pmo-baseline/plc-governance/revocations', 'POST /pmo-baseline/plc-governance/tick',
      'POST /pmo-baseline/plc-tolerance/deviations', 'GET /pmo-baseline/plc-tolerance/deviations',
      'GET /pmo-baseline/plc-tolerance/deviations/:id', 'POST /pmo-baseline/plc-tolerance/deviations/:id/settle',
      'GET /pmo-baseline/counters', 'POST /pmo-baseline/rollup', 'GET /engines/status', 'GET /engines/search/corpora',
      'POST /engines/search/corpora', 'GET /engines/search', 'POST /engines/search/index', 'POST /engines/search/index/remove',
      'GET /engines/scoring/profiles', 'POST /engines/scoring/profiles', 'POST /engines/scoring/evaluate', 'GET /engines/scoring/history',
      'GET /engines/contracts/schemas', 'POST /engines/contracts/schemas', 'POST /engines/contracts/validate', 'GET /engines/labels',
      'POST /engines/labels', 'GET /engines/labels/drafts', 'POST /engines/labels/drafts', 'POST /engines/labels/drafts/:id/review',
      'POST /engines/scoring/schema/propose', 'GET /engines/labels/resolve', 'POST /engines/labels/resolve-batch',
      'GET /engines/attachments/profiles', 'POST /engines/attachments/profiles', 'POST /engines/attachments',
      'GET /engines/attachments', 'POST /engines/attachments/:id/download-audit', 'POST /engines/attachments/:id/status',
      // PMO bundle J-5 (migrations 9960-9968): sales readiness
      'GET /sales-readiness/status', 'GET /sales-readiness/installation/runs', 'POST /sales-readiness/installation/runs', 'GET /sales-readiness/license',
      'POST /sales-readiness/license/activate', 'POST /sales-readiness/license/revoke', 'GET /sales-readiness/setup', 'POST /sales-readiness/setup/step',
      'POST /sales-readiness/setup/complete', 'GET /sales-readiness/backups', 'POST /sales-readiness/backups/record', 'POST /sales-readiness/backups/:id/drill',
      'POST /sales-readiness/backups/:id/restore-request', 'GET /sales-readiness/audit/exports', 'POST /sales-readiness/audit/export', 'POST /sales-readiness/audit/exports/:id/verify',
      'POST /sales-readiness/audit/seal', 'GET /sales-readiness/support/sla', 'PUT /sales-readiness/support/sla/:plan', 'GET /sales-readiness/support/cases',
      'POST /sales-readiness/support/cases', 'PATCH /sales-readiness/support/cases/:id', 'GET /sales-readiness/entitlements/settings',
      'PUT /sales-readiness/entitlements/settings', 'GET /sales-readiness/entitlements', 'POST /sales-readiness/entitlements/:kind',
      'GET /sales-readiness/entitlements/module/:module', 'GET /sales-readiness/update-trust/settings', 'PUT /sales-readiness/update-trust/settings',
      'GET /sales-readiness/protection', 'GET /sales-readiness/protection/settings', 'PUT /sales-readiness/protection/settings',
      'POST /sales-readiness/license/import-signed', 'GET /settings/pmo-path', 'PUT /settings/pmo-path',
      'GET /pmo/path/metrics', 'POST /pmo/demands/:id/accept', 'POST /pmo/demands/project-drain',
      'GET /pmo/demands/:id/project', 'GET /pmo/intake-capacity', 'GET /pmo/demands/dedupe-check',
      'GET /pmo/demands/:id/funding-quorum', 'GET /pmo/demands/:id/funding-deciders', 'GET /pmo/gate-decisions/:id',
      'POST /pmo/gate-decisions/:id/notify', 'GET /pmo/gate-decisions/:id/deliveries', 'POST /pmo/gate-decisions/:id/execution-complete',
      'GET /pmo/portfolio-reviews', 'POST /pmo/portfolio-reviews/:id/decide', 'GET /pmo/gate-due',
      'POST /pmo/gate-due', 'GET /pmo/automation/kinds', 'GET /pmo/automation/flows',
      'POST /pmo/automation/flows', 'POST /pmo/automation/flows/:id/enable', 'POST /pmo/automation/emit',
      'GET /pmo/ticks', 'POST /pmo/ticks/run-all', 'POST /pmo/ticks/:code/run',
      'POST /pmo/ticks/:code/enable', 'GET /pmo/governance/types', 'GET /pmo/governance/route',
      'GET /pmo/portfolios/:id/board', 'POST /pmo/portfolios/:id/board', 'POST /pmo/portfolios/:id/board/remove',
      'GET /pmo/maturity', 'POST /pmo/maturity/assess', 'GET /pmo/approval-areas',
      'GET /pmo/settlements', 'POST /pmo/settlements/:id/settle', 'GET /pmo/reconciliation-runs',
      'GET /settings/pmo-features', 'PUT /settings/pmo-features', 'GET /pmo-features/governance/settings',
      'PUT /pmo-features/governance/settings', 'GET /pmo-features/governance', 'GET /pmo-features/governance/delegation-check',
      'GET /pmo-features/governance/tolerance-check', 'POST /pmo-features/governance/:id', 'GET /pmo-features/plc-change/settings',
      'GET /pmo-features/refs', 'GET /pmo-features/programmes', 'POST /pmo-features/programmes',
      'GET /pmo-features/programmes/:id', 'PUT /pmo-features/programmes/:id', 'POST /pmo-features/programmes/:id/projects',
      'POST /pmo-features/programmes/:id/projects/remove', 'GET /pmo-features/programmes/:id/rollup', 'GET /pmo-features/dependencies',
      'POST /pmo-features/dependencies', 'GET /pmo-features/dependencies/board', 'GET /pmo-features/dependencies/:id',
      'PUT /pmo-features/dependencies/:id', 'POST /pmo-features/dependencies/:id/propagate', 'GET /pmo-features/dependencies/:id/closure',
      'GET /pmo-features/change-boards', 'POST /pmo-features/change-boards', 'POST /pmo-features/change-boards/:id/members',
      'GET /pmo-features/changes', 'POST /pmo-features/changes', 'GET /pmo-features/changes/:id',
      'PUT /pmo-features/changes/:id', 'POST /pmo-features/changes/:id/decide', 'POST /pmo-features/changes/enforce',
      'POST /pmo-features/changes/refreeze', 'POST /pmo-features/plc-change/assess', 'POST /pmo-features/governance/assess',
      'POST /pmo-features/settings-defaults/assess', 'POST /pmo-features/value-control/assess', 'POST /pmo-features/ai-sector/assess',
      'POST /pmo-features/ai-scheduling/assess', 'POST /pmo-features/initiation/context-assess', 'POST /pmo-features/initiation/context-apply',
      'POST /pmo-features/initiation/communications/release', 'POST /pmo-features/initiation/context/:id/undo', 'GET /pmo-features/change-log',
      'POST /pmo-features/monte-carlo/runs', 'GET /pmo-features/monte-carlo/runs', 'GET /pmo-features/monte-carlo/runs/:id',
      'GET /pmo-features/scenarios', 'POST /pmo-features/scenarios', 'GET /pmo-features/scenarios/:id',
      'PUT /pmo-features/scenarios/:id', 'POST /pmo-features/scenarios/:id/projects', 'POST /pmo-features/scenarios/:id/optimize',
      'GET /pmo-features/optimization-runs/:id', 'POST /pmo-features/capacity/allocations', 'GET /pmo-features/capacity/heatmap',
      'POST /pmo-features/capacity/heatmap/compute', 'POST /pmo-features/capacity/forecast', 'GET /pmo-features/capacity/forecasts',
      'POST /pmo-features/ai/forecasts/compute', 'POST /pmo-features/ai/forecasts', 'GET /pmo-features/ai/forecasts',
      'POST /pmo-features/ai/next-actions', 'GET /pmo-features/ai/next-actions', 'PUT /pmo-features/ai/next-actions/:id',
      'POST /pmo-features/ai/assistant', 'POST /pmo-features/ai/assist-links', 'GET /pmo-features/stakeholders',
      'POST /pmo-features/stakeholders', 'PUT /pmo-features/stakeholders/:id', 'GET /pmo-features/stakeholder-map',
      'GET /pmo-features/communication-plans', 'POST /pmo-features/communication-plans', 'PUT /pmo-features/communication-plans/:id',
      'POST /pmo-features/communication-plans/:id/items', 'GET /pmo-features/audit-packages', 'POST /pmo-features/audit-packages',
      'GET /pmo-features/audit-packages/:id', 'POST /pmo-features/audit-packages/:id/seal', 'GET /pmo-features/gate-evidence',
      'POST /pmo-features/gate-evidence', 'GET /pmo-features/controlled-documents', 'POST /pmo-features/controlled-documents',
      'PUT /pmo-features/controlled-documents/:id', 'GET /pmo-features/roadmap', 'POST /pmo-features/roadmap/items',
      'PUT /pmo-features/roadmap/items/:id', 'POST /pmo-features/roadmap/scenarios', 'POST /pmo-features/roadmap/scenarios/:id/moves',
      'POST /pmo-features/roadmap/scenarios/:id/apply', 'GET /pmo-features/lessons', 'POST /pmo-features/lessons',
      'PUT /pmo-features/lessons/:id', 'POST /pmo-features/lessons/:id/suggest', 'POST /pmo-features/lessons/suggestions/:id/status',
      'GET /pmo-features/lessons/required', 'POST /pmo-features/benefits/rollup', 'GET /pmo-features/benefits/rollup',
      'POST /pmo-features/comments', 'GET /pmo-features/comments', 'POST /pmo-features/portal/grants',
      'GET /pmo-features/portal/view', 'GET /settings/schedules', 'PUT /settings/schedules',
      'POST /settings/schedules/run-now', 'GET /settings/training-mode', 'PUT /settings/training-mode',
      'GET /settings/masked-fields', 'PUT /settings/masked-fields', 'GET /settings/bi-feed',
      'PUT /settings/bi-feed', 'GET /settings/bi-odata', 'PUT /settings/bi-odata', 'GET /pmo-integration/connectors', 'PATCH /pmo-integration/connectors/:key',
      'GET /pmo-integration/wiring', 'POST /pmo-integration/wiring/verify', 'GET /pmo-integration/wiring/checks',
      'GET /pmo-integration/error-states', 'GET /bi/dictionary', 'GET /integrations/erp/status', 'GET /integrations/erp/items', 'POST /integrations/erp/test', 'POST /integrations/erp/run', 'DELETE /integrations/erp/connection', 'GET /bi/datasets',
      'GET /bi/datasets/:key', 'GET /bi/odata', 'GET /bi/odata/:set',
      'GET /bi/odata/:set/$count', 'GET /settings/ai', 'PUT /settings/ai',
      'PUT /settings/ai/key', 'GET /settings/ai/calls', 'PUT /settings/ai/semantic',
      'PUT /settings/ai/visual', 'POST /ai/visual-inspection', 'GET /ai/visual-inspection',
      'GET /ai/visual-inspection/stats', 'POST /ai/visual-inspection/:id/decision',
      'POST /ai/visual-inspection/:id/run', 'GET /ai/visual-inspection/:id', 'GET /ai/write',
      'PUT /settings/ai/write', 'PUT /settings/ai/write/key', 'GET /ai/write/requests',
      'POST /ai/write/propose', 'POST /ai/write/qc', 'POST /ai/write/preview',
      'POST /ai/write/requests/:id/rollback-preview', 'POST /ai/write/requests/:id/approve', 'POST /ai/write/requests/:id/second',
      'POST /ai/write/requests/:id/reject', 'POST /settings/ai/write/confirm', 'POST /settings/ai/write/review',
      'POST /ai/write/ops-plan', 'GET /ai/write/plc-external/settings', 'POST /ai/write/plc-external/assess',
      'POST /ai/write/meeting-mail/assess', 'POST /ai/write/writing/assess',
      'POST /ai/draft-text', 'POST /ai/search', 'POST /ai/data-quality',
      'POST /ai/doc-reading', 'POST /ai/summarize', 'POST /ai/ask',
      'POST /ai/ask/convert', 'POST /ai/ask/sessions', 'GET /ai/ask/sessions',
      'GET /ai/ask/sessions/:session_id', 'PATCH /ai/ask/sessions/:session_id', 'DELETE /ai/ask/sessions/:session_id',
      'GET /ai/records/:kind/:id', 'POST /ai/records/list', 'POST /ai/records/open',
      'POST /ai/records/aggregate', 'GET /settings/ai/platform', 'PUT /settings/ai/platform',
      'POST /settings/ai/platform/simulate', 'GET /ai/design48/report22/records', 'GET /ai/design48/report22/settings',
      'GET /ai/design48/report22/settings/export', 'GET /ai/design48/report22/surface', 'POST /ai/design48/report22/records',
      'POST /ai/design48/report22/records/:id/transition', 'POST /ai/design48/report22/run', 'POST /ai/design48/report22/settings/rollback',
      'POST /ai/design48/report22/tick', 'PUT /ai/design48/report22/settings', 'GET /ai/ask/availability',
      'POST /ai/ask/connect-thread', 'GET /ai/training/modules', 'POST /ai/training/grade',
      'POST /ai/feedback', 'POST /settings/ai/test', 'GET /settings/ai/analytics',
      'POST /settings/ai/eval', 'GET /settings/ai/eval/reviews', 'POST /settings/ai/eval/reviews/:id/decision',
      'GET /settings/ai/knowledge', 'GET /settings/ai/feedback/candidates', 'POST /settings/ai/routing/simulate',
      'POST /settings/ai/prompt-diff', 'POST /settings/ai/automation/simulate', 'GET /ai/design48/foundation/records',
      'GET /ai/design48/foundation/settings', 'GET /ai/design48/foundation/settings/export', 'GET /ai/design48/foundation/surface',
      'POST /ai/design48/foundation/records', 'POST /ai/design48/foundation/records/:id/transition', 'POST /ai/design48/foundation/run',
      'POST /ai/design48/foundation/settings/rollback', 'POST /ai/design48/foundation/tick', 'PUT /ai/design48/foundation/settings',
      'GET /ai/design48/ask29/records', 'GET /ai/design48/ask29/settings', 'GET /ai/design48/ask29/settings/export',
      'GET /ai/design48/ask29/surface', 'POST /ai/design48/ask29/records', 'POST /ai/design48/ask29/records/:id/transition',
      'POST /ai/design48/ask29/run', 'POST /ai/design48/ask29/settings/rollback', 'POST /ai/design48/ask29/tick',
      'PUT /ai/design48/ask29/settings', 'GET /ai/design48/connect/records', 'GET /ai/design48/connect/settings',
      'GET /ai/design48/connect/settings/export', 'GET /ai/design48/connect/surface', 'POST /ai/design48/connect/records',
      'POST /ai/design48/connect/records/:id/transition', 'POST /ai/design48/connect/run', 'POST /ai/design48/connect/settings/rollback',
      'POST /ai/design48/connect/tick', 'PUT /ai/design48/connect/settings', 'GET /ai/design48/domain/records', 'GET /ai/design48/domain/settings',
      'GET /ai/design48/domain/settings/export', 'GET /ai/design48/domain/surface', 'POST /ai/design48/domain/records',
      'POST /ai/design48/domain/records/:id/transition', 'POST /ai/design48/domain/run', 'POST /ai/design48/domain/settings/rollback',
      'POST /ai/design48/domain/tick', 'PUT /ai/design48/domain/settings', 'GET /ai/design48/pmo14/records', 'GET /ai/design48/pmo14/settings',
      'GET /ai/design48/pmo14/settings/export', 'GET /ai/design48/pmo14/surface', 'POST /ai/design48/pmo14/records',
      'POST /ai/design48/pmo14/records/:id/transition', 'POST /ai/design48/pmo14/run', 'POST /ai/design48/pmo14/settings/rollback',
      'POST /ai/design48/pmo14/tick', 'PUT /ai/design48/pmo14/settings', 'GET /ai/design48/plc-external9/records',
      'GET /ai/design48/plc-external9/settings', 'GET /ai/design48/plc-external9/settings/export', 'GET /ai/design48/plc-external9/surface',
      'POST /ai/design48/plc-external9/records', 'POST /ai/design48/plc-external9/records/:id/transition', 'POST /ai/design48/plc-external9/run',
      'POST /ai/design48/plc-external9/settings/rollback', 'POST /ai/design48/plc-external9/tick', 'PUT /ai/design48/plc-external9/settings',
      'GET /ai/design48/automation/records', 'GET /ai/design48/automation/settings', 'GET /ai/design48/automation/settings/export', 'GET /ai/design48/automation/surface', 'POST /ai/design48/automation/records', 'POST /ai/design48/automation/records/:id/transition', 'POST /ai/design48/automation/run', 'POST /ai/design48/automation/settings/rollback', 'POST /ai/design48/automation/tick', 'PUT /ai/design48/automation/settings',
      'GET /settings/login-page/public', 'GET /settings/login-page/background/:slot', 'PUT /settings/login-page/background/:slot',
      'PATCH /settings/login-page/background/:slot', 'GET /settings/signin-block', 'PUT /settings/signin-block', 'GET /settings/signin-block/public', 'GET /settings/sso', 'PUT /settings/sso', 'DELETE /settings/sso',
      'POST /settings/sso/test-connection', 'GET /settings/sso/public', 'GET /settings/sso/identity', 'GET /settings/m365-sso', 'PUT /settings/m365-sso', 'GET /settings/integrations/saml', 'PUT /settings/integrations/saml/sp', 'PUT /settings/integrations/saml/idps/:id', 'DELETE /settings/integrations/saml/idps/:id', 'POST /settings/integrations/saml/idps/:id/test-connection', 'GET /auth/saml/providers', 'PUT /settings/sso/users/:user_id/link', 'GET /settings/sso/users/:user_id/link', 'GET /settings/capacity-plan', 'PUT /settings/capacity-plan', 'GET /capacity/plan', 'GET /settings/pmo-workforce',
      'PUT /settings/pmo-workforce', 'GET /pmo/workforce', 'POST /pmo/workforce/plan', 'POST /pmo/workforce/plan/:id/delete',
      'GET /settings/pmo-reprioritization', 'PUT /settings/pmo-reprioritization', 'GET /pmo/allocations/reprioritization',
      'POST /pmo/allocations/reprioritization-preview', 'POST /pmo/allocations/reprioritization-decision', 'GET /settings/pmo-allocation',
      'PUT /settings/pmo-allocation', 'GET /pmo/allocations/qualification-gaps', 'GET /pmo/allocations/qualification-waivers',
      'POST /pmo/allocations/qualification-waivers', 'POST /pmo/allocations/qualification-waivers/:id/revoke',
      'GET /pmo/allocations/qualification-exemptions', 'POST /pmo/allocations/qualification-exemptions',
      'POST /pmo/allocations/qualification-exemptions/:id/revoke', 'GET /pmo/initiation-resource-drafts/initiation-ai-drafts',
      'GET /pmo/initiation-resource-drafts/initiation-ai-drafts/:id', 'POST /pmo/initiation-resource-drafts/initiation-ai-drafts',
      'POST /pmo/initiation-resource-drafts/initiation-ai-drafts/:id/transition', 'POST /pmo/allocations/initiation-ai-draft',
      'POST /pmo/allocations/initiation-assessment', 'POST /pmo/allocations/roles', 'GET /pmo/allocations', 'POST /pmo/allocations',
      'GET /pmo/allocations/:id', 'POST /pmo/allocations/:id/commit', 'POST /pmo/allocations/:id/release', 'POST /pmo/allocations/:id/cancel',
      'POST /pmo/allocations/:id/resolve', 'GET /pmo/allocations/export', 'GET /pmo/allocations/conflicts',
      'GET /pmo/allocations/skills/:person_id/:skill', 'POST /pmo/allocations/simulate', 'POST /pmo/allocations/reallocation-preview',
      'GET /pmo/allocation-simulations', 'POST /pmo/allocation-simulations', 'GET /pmo/allocation-simulations/:id',
      'PUT /pmo/allocation-simulations/:id', 'DELETE /pmo/allocation-simulations/:id', 'GET /photo-slots/daily-plan',
      'POST /photo-slots/daily-plan/files', 'DELETE /photo-slots/daily-plan/:id/files/:fid', 'GET /photo-slots/status-update',
      'POST /photo-slots/status-update/files', 'DELETE /photo-slots/status-update/:id/files/:fid', 'GET /settings/data-quality',
      'PUT /settings/data-quality', 'GET /reports/data-quality', 'GET /voice-notes/config', 'PUT /voice-notes/config', 'GET /voice-notes',
      'POST /voice-notes', 'GET /voice-notes/:id/audio', 'PUT /voice-notes/:id/transcript', 'POST /voice-notes/:id/withdraw',
      'POST /admin/voice-notes/purge', 'GET /settings/data-quality/trends', 'PUT /settings/data-quality/trends', 'GET /settings/data-quality/anomaly',
      'PUT /settings/data-quality/anomaly', 'GET /reports/data-quality/trend', 'GET /reports/data-quality/trend.csv',
      'GET /reports/data-quality/alerts', 'POST /reports/data-quality/snapshots/prune', 'GET /reports/data-quality/anomalies',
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
      'POST /support-access/revoke-all', 'POST /support-access/:id/revoke',
      'GET /settings/updater', 'PUT /settings/updater', 'POST /settings/updater/approve', 'POST /settings/updater/import', 'POST /settings/updater/host-token', 'POST /updater/claim', 'POST /updater/report', 'GET /support-centre/config', 'GET /settings/support-centre', 'PUT /settings/support-centre', 'POST /support-centre/diagnostics/preview', 'GET /support-centre/tickets', 'POST /support-centre/tickets', 'GET /support-centre/tickets/:id', 'POST /support-centre/tickets/:id/attachments', 'POST /support-centre/tickets/:id/send', 'POST /support-centre/tickets/:id/transition', 'GET /support-centre/tickets/:id/file', 'POST /support-access/break-glass', 'GET /settings/guest-access',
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
      'GET /registers/procurement/:entity_id/receipts', 'GET /registers/:key/:entity_id/related', 'GET /entities/:kind/:id/related', 'GET /entities/:kind/:id/page',
      'GET /entity-kinds', 'PATCH /settings/entity-kinds/:kind', 'GET /link-types',
      'PATCH /settings/link-types/:code', 'GET /record-links', 'GET /record-links/coverage', 'POST /record-links/manual', 'DELETE /record-links/manual/:x', 'GET /file-sources',
      'PATCH /settings/file-sources/:source', 'GET /files', 'GET /registers/contractor-companies',
      'POST /registers/hlc/legacy-migration', 'GET /registers/:key/fields', 'POST /registers/:key/fields',
      'PUT /registers/:key/fields-order', 'GET /registers/:key/fields/:code/impact', 'PATCH /registers/:key/fields/:code',
      'PUT /registers/:key/fields/:code/default', 'PUT /registers/:key/fields/:code/prefill-from-last', 'PUT /registers/:key/fields/:code/warn-duplicates',
      'DELETE /registers/:key/fields/:code', 'POST /registers/:key/sections', 'PATCH /registers/:key/sections/:id',
      'DELETE /registers/:key/sections/:id', 'PATCH /registers/:key', 'POST /registers/:key/records/:id/transfer',
      'POST /registers/:key/records/:id/lock', 'DELETE /registers/:key/records/:id/lock', 'POST /registers/:key/columns/:field/lock',
      'DELETE /registers/:key/columns/:field/lock', 'GET /search', 'POST /search/site-ids',
      'GET /settings/site-merge/preview', 'POST /settings/site-merge', 'GET /settings/contractor-merge/preview',
      'POST /settings/contractor-merge', 'GET /settings/contractor-merge/log', 'GET /settings/gecol-order-warnings',
      'PUT /settings/gecol-order-warnings', 'GET /settings/derive-rules', 'PUT /settings/derive-rules',
      'GET /settings/ready-notify', 'PUT /settings/ready-notify', 'GET /settings/structural-freeze',
      'PUT /settings/structural-freeze', 'POST /settings/structural-freeze/lift', 'GET /site-master/sections',
      'GET /site-master/:menu/rows', 'PATCH /site-master/columns/:ord/sections', 'GET /site-master/columns',
      'POST /site-master/columns', 'GET /site-master/columns/:ord', 'PATCH /site-master/columns/:ord',
      'DELETE /site-master/columns/:ord', 'POST /site-master/columns/:ord/type-preview', 'POST /site-master/columns/:ord/deactivate',
      'POST /site-master/columns/:ord/reactivate', 'GET /custom-fields', 'GET /custom-fields/:id',
      'POST /custom-fields', 'PATCH /custom-fields/:id', 'GET /site-master/sites/:siteId/sources',
      'POST /sites/:id/admin-edits', 'GET /sites/:id/admin-edits', 'GET /settings/sla-rules',
      'PUT /settings/ask-features', 'GET /settings/ask-features', 'GET /ask/shared/:token',
      'POST /ask/extensions', 'POST /ask/pmi-report-context', 'GET /ai/design48/plcask11/records',
      'GET /ai/design48/plcask11/settings', 'GET /ai/design48/plcask11/settings/export', 'GET /ai/design48/plcask11/surface',
      'GET /ai/design48/search14/records', 'GET /ai/design48/search14/settings', 'GET /ai/design48/search14/settings/export',
      'GET /ai/design48/search14/surface', 'GET /ai/governance/records', 'GET /ai/governance/settings',
      'GET /ai/governance/settings/export', 'GET /ai/governance/surface', 'POST /ai/design48/plcask11/records',
      'POST /ai/design48/plcask11/records/:id/transition', 'POST /ai/design48/plcask11/run', 'POST /ai/design48/plcask11/settings/rollback',
      'POST /ai/design48/plcask11/tick', 'POST /ai/design48/search14/records', 'POST /ai/design48/search14/records/:id/transition',
      'POST /ai/design48/search14/run', 'POST /ai/design48/search14/settings/rollback', 'POST /ai/design48/search14/tick',
      'POST /ai/governance/records', 'POST /ai/governance/records/:id/transition', 'POST /ai/governance/run',
      'POST /ai/governance/settings/rollback', 'POST /ai/governance/tick', 'POST /ask/initiation-proposal',
      'POST /ask/supporting-draft', 'PUT /ai/design48/plcask11/settings', 'PUT /ai/design48/search14/settings',
      'PUT /ai/governance/settings', 'GET /ai/design48/report-qal/records', 'GET /ai/design48/report-qal/settings',
      'GET /ai/design48/report-qal/settings/export', 'GET /ai/design48/report-qal/surface', 'GET /ai/qal/records',
      'GET /ai/qal/settings', 'GET /ai/qal/settings/export', 'GET /ai/qal/surface',
      'POST /ai/design48/report-qal/records', 'POST /ai/design48/report-qal/records/:id/transition', 'POST /ai/design48/report-qal/run',
      'POST /ai/design48/report-qal/settings/rollback', 'POST /ai/design48/report-qal/tick', 'POST /ai/qal/records',
      'POST /ai/qal/records/:id/transition', 'POST /ai/qal/run', 'POST /ai/qal/settings/rollback',
      'POST /ai/qal/tick', 'PUT /ai/design48/report-qal/settings', 'PUT /ai/qal/settings',
      'POST /ai/answers', 'GET /ai/answers', 'GET /ai/answers/:id',
      'DELETE /ai/answers/:id', 'GET /ai/answers/:id/export', 'POST /ask',
      'GET /ask/features', 'GET /settings/sla-tasks', 'PUT /settings/sla-tasks/:task_code/no-sla',
      'GET /issues/stopped-rows', 'GET /settings/issue-task-map', 'PUT /settings/issue-task-map/:task_code',
      'GET /settings/sla-rule-sets', 'POST /settings/sla-rule-sets', 'GET /settings/sla-rule-sets/:id',
      'PATCH /settings/sla-rule-sets/:id', 'POST /settings/sla-rule-sets/:id/preview', 'POST /settings/sla-rule-sets/:id/publish',
      'POST /users/:id/purge', 'GET /workflow/versions', 'POST /workflow/versions', 'GET /workflow/versions/:version',
      'GET /dashboard/warehouse-stock', 'GET /dashboard/ehs-ptw', 'GET /dashboard/ehs-ptw/ai-draft/:record_id', 'PUT /workflow/versions/:version', 'PUT /workflow/versions/:version/lock-mode',
      'POST /workflow/versions/:version/remove', 'GET /workflow/version-archive', 'POST /workflow/version-archive/:id/restore',
      'POST /workflow/versions/:version/delete', 'POST /workflow/versions/:version/discard', 'POST /workflow/versions/:version/migrations',
      'POST /workflow/site-migrations/:id/revert', 'POST /workflow/versions/:version/publish', 'POST /workflow/versions/:version/tasks',
      'POST /workflow/versions/:version/tasks/insert-preview', 'POST /workflow/versions/:version/tasks/insert',
      'GET /workflow/versions/:version/sla-weight', 'GET /workflow/versions/:version/weight-totals', 'GET /workflow/versions/:version/milestone-weights',
      'PUT /workflow/versions/:version/tasks/:task/sla-rule', 'POST /workflow/versions/:version/tasks/:task/sla-rules/:rule/remove', 'PUT /workflow/versions/:version/tasks/:task/estimate',
      'PUT /workflow/versions/:version/tasks/:task/weight', 'PUT /workflow/versions/:version/milestones/:milestone/weight', 'PUT /workflow/versions/:version/tasks/:task/closing',
      'PUT /workflow/versions/:version/tasks/:task/successors', 'PATCH /workflow/versions/:version/tasks/:task', 'PUT /workflow/versions/:version/tasks/:task/predecessors',
      'PUT /workflow/versions/:version/milestones/:code/task-order', 'PATCH /workflow/versions/:version/milestones/:code', 'PATCH /workflow/versions/:version/gates/:code',
      'POST /workflow/versions/:version/migration-preview', 'GET /workflow/site-migrations', 'GET /settings/task-definitions',
      'GET /boards/sites', 'GET /boards/tasks', 'GET /settings/kanban-wip',
      'PUT /settings/kanban-wip', 'GET /settings/dashboard', 'PUT /settings/dashboard',
      'GET /settings/dashboard/snapshot-schedule', 'PUT /settings/dashboard/snapshot-schedule', 'GET /settings/dashboard/tab-activities',
      'PUT /settings/dashboard/tab-activities', 'GET /settings/dashboard/progress-rag', 'PUT /settings/dashboard/progress-rag',
      'GET /settings/dashboard/portfolio-exceptions', 'PUT /settings/dashboard/portfolio-exceptions', 'GET /settings/dashboard/portfolio-insight',
      'PUT /settings/dashboard/portfolio-insight', 'GET /portfolio/insight', 'GET /portfolio/insight/stakeholder-engagement',
      'GET /portfolio/insight/benchmark', 'GET /portfolio/insight/capability-map', 'GET /portfolio/insight/contractor-360',
      'GET /portfolio/insight/coverage-layer', 'GET /portfolio/insight/lessons', 'POST /portfolio/insight/assess',
      'POST /portfolio/insight/:kind', 'GET /project-portfolios/rollup', 'GET /project-portfolios',
      'GET /settings/pmo-type', 'PUT /settings/pmo-type', 'GET /settings/rag-thresholds',
      'PUT /settings/rag-thresholds', 'GET /settings/dashboard/site-complexity-weighting', 'PUT /settings/dashboard/site-complexity-weighting',
      'GET /settings/integrations/outbound', 'PUT /settings/integrations/outbound/enabled', 'POST /settings/integrations/outbound/destinations',
      'PUT /settings/integrations/outbound/destinations/:id', 'POST /settings/integrations/outbound/destinations/:id/archive', 'GET /settings/integrations/outbound/deliveries',
      'GET /settings/integrations/github/repos', 'POST /settings/integrations/github/repos', 'DELETE /settings/integrations/github/repos/:id',
      'GET /integrations/github/links', 'POST /integrations/github/webhook', 'GET /settings/integrations/outbound/channels',
      'PUT /settings/integrations/outbound/channels/:key', 'POST /settings/integrations/outbound/channels/custom', 'POST /settings/integrations/outbound/destinations/:id/test',
      'POST /settings/integrations/outbound/deliveries/:id/requeue', 'GET /integration/circuits', 'POST /integration/circuits/:key/reset', 'GET /settings/integrations/slack', 'POST /settings/integrations/slack', 'PUT /settings/integrations/slack/:id', 'POST /settings/integrations/slack/:id/removal', 'POST /settings/integrations/slack/:id/link-user', 'POST /settings/integrations/slack/:teamId/post', 'POST /settings/integrations/slack/:id/verification', 'POST /settings/integrations/slack/:id/rotation', 'POST /settings/integrations/slack/:id/revocation', 'GET /settings/integrations/inbound', 'PUT /settings/integrations/inbound/sources/:id',
      'POST /settings/integrations/inbound/sources', 'POST /settings/integrations/inbound/sources/:id/archive', 'PUT /settings/integrations/inbound/sources/:id/pull', 'PUT /settings/integrations/inbound/sources/:id/retry-policy', 'POST /settings/integrations/inbound/sources/:id/keys', 'POST /settings/integrations/inbound/sources/:id/preview', 'PUT /settings/integrations/inbound/sources/:id/framework',
      'POST /settings/integrations/inbound/sources/:id/test-send', 'PUT /settings/integrations/inbound/keys/:keyId', 'DELETE /settings/integrations/inbound/keys/:keyId', 'GET /settings/integrations/inbound/sources/:id/requests',
      'POST /settings/integrations/inbound/requests/:id/retry', 'POST /settings/integrations/inbound/keys/:keyId/revoke', 'POST /settings/integrations/inbound/sources/:id/mode',
      'GET /settings/integrations/inbound/sources/:id/proposals', 'POST /settings/integrations/inbound/proposals/:id/decide', 'GET /settings/integrations/inbound/sources/:id/files',
      'POST /settings/integrations/inbound/files/:id/attach', 'POST /settings/integrations/inbound/files/:id/discard',
      'GET /settings/integrations/self-healing', 'PUT /settings/integrations/self-healing/settings',
      'POST /settings/integrations/self-healing/suppressions', 'POST /settings/integrations/self-healing/suppressions/:id/release',
      'POST /settings/integrations/self-healing/dlq/replay', 'POST /settings/integrations/self-healing/circuit-resets',
      'POST /settings/integrations/self-healing/runs', 'POST /integrations/feedback/:channel', 'POST /inbound/:code/files',
      'POST /inbound/:code', 'GET /settings/integrations/external', 'PUT /settings/integrations/external/:kind',
      'POST /settings/integrations/external/:kind/sync/links', 'GET /settings/integrations/external/:kind/sync/links', 'POST /settings/integrations/external/:kind/sync/links/:id/push', 'POST /settings/integrations/external/:kind/sync-runs', 'POST /settings/integrations/external/teams/notify', 'GET /settings/integrations/external/teams/messages',
      'POST /settings/integrations/external/:kind/files/test',
      'GET /settings/integrations/external/:kind/files/status',
      'GET /settings/integrations/external/:kind/files/items',
      'GET /settings/integrations/external/:kind/files/items/:itemId',
      'PATCH /settings/integrations/external/:kind/files/items/:itemId',
      'DELETE /settings/integrations/external/:kind/files/items/:itemId',
      'POST /settings/integrations/external/:kind/files/folders',
      'POST /settings/integrations/external/:kind/files/upload',
      'GET /settings/integrations/external/:kind/files/items/:itemId/download',
      'POST /settings/integrations/external/:kind/files/items/:itemId/copy',
      'GET /settings/integrations/external/:kind/files/items/:itemId/permissions',
      'POST /settings/integrations/external/:kind/files/items/:itemId/invite',
      'POST /settings/integrations/external/:kind/files/items/:itemId/share-link',
      'DELETE /settings/integrations/external/:kind/files/items/:itemId/permissions/:permissionId',
      'GET /settings/integrations/external/:kind/files/links',
      'POST /settings/integrations/external/:kind/files/links',
      'DELETE /settings/integrations/external/:kind/files/links/:linkId',
      'POST /settings/integrations/external/:kind/files/decisions/:decisionId/link-document',
      'POST /settings/integrations/external/:kind/files/decisions/queue/process',
      'POST /settings/integrations/external/:kind/files/oauth/start',
      'POST /settings/integrations/external/:kind/files/oauth/callback',
      'GET /settings/integrations/external/:kind/files/events',
      'GET /settings/integrations/external/:kind/files/libraries',
      'POST /settings/integrations/external/:kind/files/default-folders',
      'POST /settings/integrations/external/:kind/files/synchronization',
      'POST /settings/integrations/external/:kind/files/roundtrip',
      'POST /settings/integrations/external/teams/test-connection', 'POST /settings/integrations/external/teams/dispatch',
      'GET /settings/integrations/external/teams/meetings/:id', 'POST /settings/integrations/external/teams/meetings/:id/create',
      'POST /settings/integrations/external/teams/meetings/:id/update', 'POST /settings/integrations/external/teams/meetings/:id/cancel',
      'POST /settings/integrations/external/teams/meetings/:id/sync',
      'POST /settings/integrations/external/zoom/test', 'POST /settings/integrations/external/zoom/oauth/start', 'GET /settings/integrations/external/zoom/meetings', 'POST /settings/integrations/external/zoom/meetings', 'POST /settings/integrations/external/zoom/meetings/:id/invites', 'POST /settings/integrations/external/zoom/meetings/:id/cancel', 'POST /settings/integrations/external/zoom/meetings/:id/sync-artifacts', 'POST /settings/integrations/external/zoom/meetings/:id/sync-attendance', 'POST /settings/integrations/external/zoom/queue/process', 'POST /integrations/zoom/webhook', 'GET /integrations/zoom/oauth/callback',
      'POST /settings/integrations/external/google-meet/test-connection',
      'POST /settings/integrations/external/google-meet/meetings/:id/create',
      'POST /settings/integrations/external/google-meet/meetings/:id/update',
      'POST /settings/integrations/external/google-meet/meetings/:id/cancel',
      'GET /settings/integrations/external/google-meet/meetings/:id',
      'GET /settings/integrations/connections', 'PUT /settings/integrations/connections',
      'GET /settings/integrations/connections/:key/events', 'POST /settings/integrations/connections/:key/test',
      'POST /settings/integrations/connections/:key/preview',
      'POST /settings/integrations/connections/:key/rotate-secret', 'POST /settings/integrations/connections/:key/clear-secret',
      'POST /settings/integrations/connections/:key/disable', 'POST /settings/integrations/connections/:key/delete',
      'POST /settings/integrations/connections/:key/oauth/start',
      'POST /settings/integrations/connections/:key/oauth/refresh',
      'GET /settings/integrations/connections/templates', 'GET /settings/integrations/connections/subscriptions',
      'POST /settings/integrations/connections/expiry-check', 'POST /settings/integrations/connections/:key/apply-template',
      'GET /settings/integrations/connections/:key/health', 'POST /settings/integrations/connections/:key/smoke',
      'POST /settings/integrations/connections/:key/smoke-test', 'POST /settings/integrations/connections/:key/activation',
      'POST /settings/integrations/connections/:key/webhook/renew', 'POST /settings/integrations/external/teams/subscriptions',
      'POST /settings/integrations/external/google-meet/oauth/start', 'POST /settings/integrations/external/google-meet/sync',
      'GET /settings/integrations/external/google-meet/imported', 'GET /settings/connect-policies',
      'PUT /settings/connect-policies', 'GET /integrations/google-meet/oauth/callback',
      'POST /integrations/oauth/callback', 'GET /integrations/oauth/callback', 'POST /settings/integrations/external/slack/notify', 'POST /settings/integrations/external/slack/test-message', 'POST /settings/integrations/external/slack/test-connection', 'GET /settings/integrations/external/slack/channels', 'POST /settings/integrations/external/slack/oauth/authorization', 'POST /settings/integrations/external/slack/deliveries', 'GET /settings/integrations/external/slack/messages', 'POST /integrations/slack/events', 'POST /integrations/slack/interactions', 'POST /integrations/slack/commands', 'GET /integrations/slack/oauth/callback',
      'POST /integrations/teams/webhook',
      'POST /settings/integrations/external/jira/sync-runs', 'GET /settings/integrations/external/jira/sync-runs', 'POST /settings/integrations/external/jira/test-connection', 'DELETE /settings/integrations/external/jira/connection', 'GET /settings/integrations/external/jira/import-template', 'POST /settings/integrations/external/jira/imports', 'GET /settings/integrations/external/jira/webhook-registrations', 'POST /settings/integrations/external/jira/webhook-registrations', 'DELETE /settings/integrations/external/jira/webhook-registrations/:id', 'POST /integrations/jira/webhook',
      'GET /integrations/teams/webhook',
      'POST /scim/v2/Users', 'PUT /scim/v2/Users/:id', 'PATCH /scim/v2/Users/:id',
      'GET /scim/v2/Users/:id', 'GET /scim/v2/Users', 'DELETE /scim/v2/Users/:id',
      'GET /scim/v2/Groups', 'GET /scim/v2/ServiceProviderConfig', 'GET /scim/v2/ResourceTypes', 'GET /scim/v2/Schemas',
      'POST /scim/v2/Groups', 'GET /scim/v2/Groups/:id', 'PATCH /scim/v2/Groups/:id', 'DELETE /scim/v2/Groups/:id',
      'POST /integrations/esign/envelopes', 'GET /integrations/esign/envelopes',
      'GET /integrations/esign/envelopes/:id', 'POST /integrations/esign/envelopes/:id/send', 'POST /integrations/esign/callback',
      'POST /integrations/sync/:kind/webhook', 'GET /releases', 'GET /releases/hub', 'POST /releases', 'PUT /releases/:id',
      'POST /releases/:id/items', 'GET /settings/dashboard/forecast-window', 'PUT /settings/dashboard/forecast-window',
      'GET /settings/warranty-default-months', 'PUT /settings/warranty-default-months', 'GET /settings/weather', 'PUT /settings/weather',
      'GET /weather/forecast',
      'GET /maps/google/status', 'GET /maps/google/geocode', 'GET /maps/google/tiles/:layer/:z/:x/:y', 'GET /settings/map-google-key', 'PUT /settings/map-google-key',
      'GET /gis/overview', 'POST /gis/networks', 'PUT /gis/networks/:id', 'POST /gis/networks/:id/sites', 'DELETE /gis/networks/:id/sites/:siteId', 'PUT /gis/layers', 'GET /gis/route',
      'POST /gis/field-collections', 'GET /gis/field-collections', 'POST /gis/field-collections/:id/review', 'GET /gis/report', 'POST /gis/ai-drafts', 'POST /gis/ai-drafts/:id/decide',
      'GET /warranty-dlp/default-months', 'GET /settings/dashboard/curve-source', 'PUT /settings/dashboard/curve-source',
      'GET /dashboard/progress-curve', 'GET /dashboard/site-health', 'GET /dashboard/site-health/:site_id', 'GET /settings/dashboard/site-health-weights', 'PUT /settings/dashboard/site-health-weights', 'GET /settings/dashboard/forecast-method', 'PUT /settings/dashboard/forecast-method',
      'GET /settings/dashboard/health-bands', 'PUT /settings/dashboard/health-bands', 'GET /settings/dashboard/milestone-weight-suggestion', 'PUT /settings/dashboard/milestone-weight-suggestion', 'GET /dashboard/flow', 'GET /settings/dashboard/flow',
      'PUT /settings/dashboard/flow', 'GET /settings/change-log', 'GET /settings/goals', 'PUT /settings/goals', 'GET /goals/progress',
      'GET /pmo/portfolios', 'POST /pmo/portfolios', 'GET /pmo/portfolios/:id', 'PUT /pmo/portfolios/:id', 'GET /pmo/portfolios/:id/projects',
      'GET /pmo/portfolios/:id/rollup', 'GET /pmo/portfolios/:id/members', 'POST /pmo/portfolios/:id/members',
      'POST /pmo/portfolios/:id/members/remove', 'GET /pmo/portfolios/:id/sites', 'GET /pmo/projects', 'POST /pmo/projects', 'GET /pmo/projects/:id',
      'PUT /pmo/projects/:id', 'GET /pmo/projects/:id/strategic-fit', 'POST /pmo/projects/:id/sites', 'POST /pmo/projects/:id/sites/remove',
      'POST /pmo/projects/:id/terminate', 'GET /pmo/member-projects', 'GET /pmo/regions', 'GET /pmo/regions/:id/sites', 'GET /pmo/strategies',
      'POST /pmo/strategies', 'GET /pmo/strategies/:id', 'PUT /pmo/strategies/:id', 'GET /pmo/strategies/:id/goals', 'POST /pmo/strategies/:id/goals',
      'POST /pmo/strategies/:id/goals/remove', 'GET /pmo/terminations/:id', 'POST /pmo/terminations/:id/rerun', 'POST /pmo/rebalance-runs',
      'GET /pmo/rebalance-runs/:id', 'GET /pmo/metrics/definitions', 'GET /pmo/metrics/:key/value', 'POST /pmo/metrics/compute',
      'GET /pmo/reconciliation', 'GET /pmo/benefit-goal-links', 'POST /pmo/benefit-goal-links', 'GET /pmo/benefit-reviews',
      'POST /pmo/benefit-reviews', 'GET /pmo/contractor-check', 'GET /pmo/alerts', 'GET /settings/pmo', 'PUT /settings/pmo',
      'GET /settings/pm-schedules', 'PUT /settings/pm-schedules', 'POST /pm-schedules/:id/generate', 'GET /dashboard/extras',
      'GET /dashboard/issues-trend', 'GET /dashboard/on-air-board', 'GET /dashboard/ops', 'GET /settings/dashboard/custom-widgets',
      'PUT /settings/dashboard/custom-widgets', 'GET /dashboard/custom-widgets/:code', 'PUT /dashboard/pipeline-variant',
      'POST /project-status/manual-items/:item_code/plan', 'GET /documents/grid', 'GET /documents/grid/view', 'PUT /documents/grid/view',
      'POST /sites/:site_id/document-overrides', 'POST /document-overrides/:override_id/revert', 'POST /files/:file_id/move',
      'POST /document-library/:doc_type_id/delete', 'GET /registers/:key/records/:id/time-in-state', 'GET /reports/state-durations',
      'GET /users/invitations', 'POST /users/invitations', 'GET /users/invitations/domains', 'PUT /users/invitations/domains',
      'POST /users/invitations/domains/test', 'POST /users/invitations/:id/resend', 'POST /users/invitations/:id/revoke',
      'GET /invitations/:token', 'POST /invitations/:token/accept', 'GET /public/intake/:token', 'POST /public/intake/:token', 'GET /intake-forms',
      'POST /intake-forms', 'GET /intake-forms/:id/submissions', 'PATCH /intake-forms/:id', 'POST /intake-forms/:id/replace-link',
      'DELETE /intake-forms/:id', 'POST /registers/car_dispatcher/records/:id/extend', 'POST /registers/financial_advances/records/:id/top-up',
      'GET /qr-labels', 'GET /settings/qr-labels', 'PUT /settings/qr-labels', 'POST /qr-labels/ensure',
      'POST /qr-labels/print-batch', 'POST /qr-labels/resolve', 'POST /qr-labels/:id/rotate',
      'POST /qr-labels/:id/revoke', 'GET /qr-labels/:id/scans',
      'GET /fleet/availability', 'POST /field-trips', 'GET /field-trips/open',
      'GET /field-trips/status', 'POST /field-trips/escalate', 'GET /registers/procurement/records/:id/readiness', 'GET /registers/field_assignments/records/:id/readiness',
      'POST /list-catalogues/:code/values/import', 'GET /entity-locks', 'POST /entity-locks/columns/:x/:x',
      'DELETE /entity-locks/columns/:x/:x', 'POST /entity-locks/:x/:x', 'DELETE /entity-locks/:x/:x',
      'GET /warehouse/item-columns', 'POST /warehouse/item-columns', 'PATCH /warehouse/item-columns/:code',
      'GET /warehouse/items', 'POST /warehouse/items', 'GET /warehouse/items/:id',
      'PATCH /warehouse/items/:id', 'DELETE /warehouse/items/:id', 'GET /warehouse/stock',
      'GET /warehouse/gate-log', 'POST /warehouse/gate-log', 'GET /warehouse/demand',
      'GET /warehouse/movements', 'POST /warehouse/movements', 'GET /warehouse/movements/:id',
      'POST /warehouse/movements/:id/cancel', 'GET /as-built/items', 'POST /as-built/items',
      'GET /as-built/items/:id', 'PATCH /as-built/items/:id', 'POST /tasks/:id/overrides',
      'POST /overrides/:override_id/revert', 'GET /me/tasks', 'GET /me/pending-decisions', 'GET /me/menu-counts',
      'GET /me/day', 'GET /me/tasks.ics', 'GET /settings/comment-threads',
      'PUT /settings/comment-threads', 'GET /exports/parts', 'POST /exports/master',
      'GET /exports/master', 'GET /exports/master/:id/download', 'GET /reports/ready',
      'POST /reports/ready/:key/run', 'GET /reports/advanced/settings', 'GET /reports/quality',
      'POST /reports/cache/invalidate', 'POST /reports/ready/:key/consistency-check', 'PUT /reports/advanced/settings',
      'POST /reports/ready/:key/compare', 'GET /reports/packs', 'PUT /reports/packs',
      'DELETE /reports/packs/:id', 'POST /reports/packs/:id/run', 'GET /reports/performance',
      'GET /reports/designs', 'PUT /reports/designs', 'DELETE /reports/designs/:id',
      'POST /reports/designs/from-view', 'GET /reports/designer/settings',
      'PUT /reports/designer/settings', 'GET /reports/designer/:reportKey',
      'PUT /reports/designer/:reportKey', 'DELETE /reports/designer/:reportKey', 'GET /settings/reports/where-used', 'POST /settings/reports/impact-preview', 'POST /settings/reports/header-preview',
      'GET /reports/catalogue', 'PUT /reports/catalogue',
      'DELETE /reports/catalogue/:key', 'GET /reports/board-pack/settings', 'PUT /reports/board-pack/settings',
      'GET /reports/pmi/settings', 'PUT /reports/pmi/settings', 'POST /reports/pmi/assemble',
      'GET /reports/ask-presence', 'POST /reports/custom/preview', 'POST /reports/custom/ask-draft',
      'POST /reports/custom/drill', 'POST /reports/custom/plan', 'GET /reports/custom/settings',
      'PUT /reports/custom/settings', 'GET /reports/custom', 'PUT /reports/custom',
      'POST /reports/custom/:id/publish', 'GET /reports/custom/:id/versions', 'GET /reports/custom/:id/diff',
      'POST /reports/custom/:id/rollback', 'PUT /reports/custom/:id/schedule', 'POST /reports/custom/:id/snapshot',
      'POST /reports/custom/export', 'DELETE /reports/custom/:id', 'GET /reports/data-changes',
      'POST /reports/data-changes', 'POST /reports/data-changes/:id/decide', 'GET /exports/schedules',
      'PUT /exports/schedules', 'DELETE /exports/schedules/:id', 'POST /exports/schedules/test-send',
      'POST /exports/schedules/:id/transfer', 'GET /exports/schedules/calendar', 'GET /exports/calendar/settings',
      'PUT /exports/calendar/settings', 'GET /exports/subscriptions', 'PUT /exports/subscriptions',
      'DELETE /exports/subscriptions/:id', 'GET /exports/unattended', 'PUT /exports/unattended',
      'GET /settings/pmo-exports', 'PUT /settings/pmo-exports', 'POST /settings/pmo-exports/pdf-test', 'DELETE /settings/pmo-exports/pdf-engine', 'POST /pmo/exports/site-package',
      'POST /pmo/exports/bulk', 'GET /pmo/exports', 'GET /pmo/exports/:id/download',
      'GET /settings/dlp', 'POST /settings/dlp/versions', 'GET /settings/table-display',
      'PUT /settings/table-display', 'GET /settings/ui-features', 'PUT /settings/ui-features',
      'GET /settings/engine/constants', 'GET /settings/engine/defaults', 'GET /settings/engine/where-used',
      'GET /settings/engine/search', 'GET /settings/engine/keys', 'GET /settings/engine/coverage', 'GET /settings/engine/matrix', 'POST /settings/engine/rollback', 'PUT /settings/engine/value', 'DELETE /settings/engine/value', 'GET /settings/defaults', 'GET /settings/system', 'PUT /settings/system', 'GET /settings/changes', 'GET /pmo/settings-digest', 'POST /pmo/settings-digest/deliveries', 'GET /pmo/settings-digest/settings', 'PUT /pmo/settings-digest/settings', 'POST /pmo/settings-digest/unsubscriptions',
      'GET /mailbox/module', 'PUT /mailbox/module', 'GET /mailbox/account',
      'PUT /mailbox/account', 'DELETE /mailbox/account', 'POST /mailbox/sync',
      'GET /mailbox/messages', 'GET /mailbox/messages/:id', 'POST /mailbox/messages/:id/read',
      'POST /mailbox/send', 'GET /mailbox/sync-log', 'GET /mailbox/shared',
      'PUT /mailbox/shared', 'GET /mailbox/shared/:id/items', 'POST /mailbox/shared/:id/items',
      'POST /mailbox/shared/items/:id/claim', 'POST /mailbox/shared/items/:id/done', 'GET /settings/idle-task-alert',
      'PUT /settings/idle-task-alert', 'GET /settings/expiry-radar', 'PUT /settings/expiry-radar',
      'GET /settings/notification-policy/catalogue', 'GET /settings/notification-policy', 'PUT /settings/notification-policy',
      'GET /settings/notification-intelligence', 'PUT /settings/notification-intelligence', 'GET /settings/pmi-communications',
      'PUT /settings/pmi-communications', 'POST /notifications/pmi-communications/plan', 'POST /notifications/pmi-communications/dispatch',
      'GET /notifications/initiation-communications/ai-drafts', 'GET /notifications/initiation-communications/ai-drafts/:id', 'POST /notifications/initiation-communications/ai-drafts',
      'POST /notifications/initiation-communications/ai-drafts/:id/transition', 'POST /notifications/initiation-communications/assess', 'POST /notifications/conflict-resolution',
      'GET /settings/notifications-module', 'PUT /settings/notifications-module', 'POST /settings/holidays/import',
      'GET /daily-plans', 'GET /daily-plans/needs-action', 'GET /daily-plans/export',
      'POST /daily-plans/import', 'GET /daily-plans/:date/regions/:regionId/history', 'GET /daily-plans/:date/regions/:regionId/triage',
      'POST /daily-plans/:date/regions/:regionId/claim', 'DELETE /daily-plans/:date/regions/:regionId/claim', 'POST /daily-plans/:date/regions/:regionId/triage',
      'GET /warehouse/items/:id/history', 'POST /daily-plans/:date/regions/:regionId/sites', 'PATCH /daily-plans/:date/regions/:regionId/sites/:siteId',
      'DELETE /daily-plans/:date/regions/:regionId/sites/:siteId', 'POST /daily-plans/:date/regions/:regionId/lock', 'POST /daily-plans/:date/regions/:regionId/unlock',
      'GET /knowledge-base/articles', 'POST /knowledge-base/articles', 'GET /knowledge-base/articles/:id',
      'PUT /knowledge-base/articles/:id', 'POST /knowledge-base/articles/:id/status', 'GET /knowledge-base/articles/:id/revisions',
      'POST /knowledge-base/articles/:id/files', 'DELETE /knowledge-base/articles/:id/files/:fileId', 'POST /knowledge-base/governance/evaluate',
      'GET /knowledge-base/governance/citable', 'GET /knowledge-base/governance/deindex', 'PUT /knowledge-base/articles/:id/governance',
      'GET /settings/knowledge-governance', 'PUT /settings/knowledge-governance', 'GET /settings/knowledge-base',
      'PUT /settings/knowledge-base', 'GET /settings/daily-plan', 'PUT /settings/daily-plan',
      'GET /absences', 'POST /absences', 'GET /absences/delegation-status', 'GET /absences/:id',
      'PATCH /absences/:id', 'DELETE /absences/:id', 'GET /reassignments/alerts',
      'GET /reassignments/eligible-users', 'POST /tasks/reassign', 'POST /tasks/:id/act-on-behalf',
      'GET /staff-registry', 'POST /staff-registry', 'GET /staff-registry/visibility',
      'PUT /staff-registry/visibility', 'POST /staff-registry/bulk-deactivate', 'GET /staff-registry/import/template',
      'POST /staff-registry/import', 'GET /staff-registry/:employeeId', 'PATCH /staff-registry/:employeeId',
      'POST /staff-registry/:employeeId/deactivate', 'POST /staff-registry/:employeeId/reactivate', 'GET /users/:id/effective-access',
      'GET /users/:id/mfa-exemption', 'PUT /users/:id/mfa-exemption', 'POST /users/:id/mfa-exemption/revoke',
      'POST /groups', 'POST /me/notify-admins', 'POST /auth/employee-id',
      'GET /settings/data-reset', 'PUT /settings/data-reset/settings', 'POST /settings/data-reset/requests',
      'GET /settings/data-reset/plan', 'GET /settings/data-reset/narrow-options', 'GET /settings/data-reset/requests/:id',
      'POST /settings/data-reset/requests/:id/approve', 'POST /settings/data-reset/requests/:id/cancel', 'POST /settings/data-reset/requests/:id/run',
      'POST /settings/data-reset/requests/:id/retry-files', 'POST /settings/data-reset/requests/:id/archive', 'GET /settings/data-reset/requests/:id/archive/download',
      'GET /library/forms', 'POST /library/forms/:id/preview', 'POST /library/forms/:id/generate',
      'GET /library/generated/:id/download', 'POST /library/generated/:id/void', 'GET /settings/wiki-pages',
      'PUT /settings/wiki-pages', 'GET /wiki', 'POST /wiki',
      'GET /wiki/stale', 'GET /wiki/:id', 'PUT /wiki/:id',
      'POST /wiki/:id/verify', 'POST /wiki/:id/hide', 'GET /library/archive',
      'GET /library/archive/rows', 'POST /library/archive/zip', 'GET /library/form-templates',
      'POST /library/form-templates', 'GET /library/form-templates/:id/html', 'POST /library/form-templates/:id/approve',
      'POST /library/form-templates/:id/retire', 'GET /settings/library-archive', 'PUT /settings/library-archive',
      'GET /settings/document-marks', 'PUT /settings/document-marks/:code', 'GET /legal-holds',
      'POST /legal-holds', 'POST /legal-holds/:id/release', 'GET /settings/structure-policy',
      'PUT /settings/structure-policy', 'GET /structure-proposals', 'POST /structure-proposals',
      'POST /structure-proposals/upload', 'GET /structure-proposals/:id', 'GET /structure-proposals/:id/differences',
      'POST /structure-proposals/:id/decision', 'POST /structure-proposals/:id/revert', 'GET /settings/party-type-map',
      'PUT /settings/party-type-map', 'GET /settings/company-document-types', 'PUT /settings/company-document-types',
      'GET /companies/compliance', 'GET /companies/:id/compliance', 'GET /companies/:id/contacts',
      'POST /companies/:id/contacts', 'PATCH /companies/:id/contacts/:contact_id', 'GET /companies/:id/documents',
      'POST /companies/:id/documents', 'PATCH /companies/:id/documents/:doc_id', 'GET /companies/:id/documents/:doc_id/file',
      'GET /settings/company-onboarding-items', 'PUT /settings/company-onboarding-items', 'GET /companies/onboarding',
      'POST /companies/onboarding-bulk', 'POST /companies/import', 'GET /companies/:id/onboarding',
      'PUT /companies/:id/onboarding/:item', 'POST /client-errors',
      'GET /settings/coverage', 'GET /settings/client-errors', 'PUT /settings/client-errors',
      'GET /settings/health-checks', 'PUT /settings/health-checks', 'GET /settings/client-errors/alerts',
      'POST /settings/client-errors/alerts/:x/ack', 'GET /settings/api-perf', 'PUT /settings/api-perf',
      'POST /settings/api-perf/alerts/:x/ack', 'POST /settings/coverage/backend-doors', 
      'PUT /settings/file-limits', 'GET /settings/meeting-carry-over', 'PUT /settings/meeting-carry-over', 'GET /settings/system-values/:group', 'PUT /settings/system-values/:group',
      'GET /settings/schedules', 'PUT /settings/schedules', 'POST /settings/schedules/run-now', 'GET /settings/training-mode', 'PUT /settings/training-mode',
      'GET /settings/login-page/public', 'GET /settings/login-page/background/:slot', 'PUT /settings/login-page/background/:slot', 'PATCH /settings/login-page/background/:slot', 'GET /settings/signin-block',
      'PUT /settings/signin-block', 'GET /settings/signin-block/public',
      // contract 0.15.595: resource capacity planning
      'GET /settings/capacity-plan', 'PUT /settings/capacity-plan', 'GET /capacity/plan',
      // contract 0.15.292: the media gallery
      'GET /photo-slots/daily-plan', 'POST /photo-slots/daily-plan/files', 'DELETE /photo-slots/daily-plan/:id/files/:fid', 'GET /photo-slots/status-update', 'POST /photo-slots/status-update/files',
      'DELETE /photo-slots/status-update/:id/files/:fid', 'GET /settings/data-quality', 'PUT /settings/data-quality', 'GET /reports/data-quality', 'GET /media/settings',
      'PUT /media/settings', 'GET /media/items', 'GET /media/facets', 'GET /media/items/:kind/:id/thumbnail',
      // contract 0.15.539: the media geotag
      'GET /media/geo/settings', 'PUT /media/geo/settings', 'GET /media/geo/status', 'POST /media/geo/scan',
      'POST /media/exports', 'GET /media/exports/:id', 'GET /media/exports/:id/download',
      'GET /settings/dashboard-target-policy', 'PUT /settings/dashboard-target-policy', 'GET /settings/warehouse-lots', 'PUT /settings/warehouse-lots', 'GET /warehouse/stock/lots', 'GET /warehouse/lots/suggest', 'GET /settings/security-locks', 'PUT /settings/security-locks', 'GET /settings/access-explanation', 'GET /settings/access-review', 'GET /settings/view-log-settings', 'PUT /settings/view-log-settings', 'GET /settings/view-log', 'GET /settings/security-pages-access', 'GET /settings/security-role-access', 'PUT /settings/security-role-access', 'POST /email-in', 'GET /settings/email-in-settings', 'PUT /settings/email-in-settings', 'GET /settings/email-in-drafts', 'POST /settings/email-in-drafts/:id/review', 'GET /settings/download-locks', 'PUT /settings/download-locks', 'GET /settings/api-tokens', 'PUT /settings/api-tokens', 'GET /me/api-tokens', 'POST /me/api-tokens', 'POST /me/api-tokens/:id/revoke',
      'GET /settings/support-access', 'PUT /settings/support-access', 'GET /support-access', 'POST /support-access', 'POST /support-access/revoke-all', 'POST /support-access/:id/revoke', 'GET /settings/guest-access', 'PUT /settings/guest-access', 'GET /guests', 'POST /guests', 'POST /guests/:user_id/expiry', 'POST /guests/:user_id/end', 'GET /settings/new-device-code', 'PUT /settings/new-device-code', 'POST /settings/new-device-code/bypass', 'GET /settings/passkeys', 'PUT /settings/passkeys', 'GET /me/passkeys', 'POST /me/passkeys/register/options', 'POST /me/passkeys/register/verify', 'DELETE /me/passkeys/:id', 'POST /users/:id/passkeys/revoke',
      
      
      
      
      
      
      'GET /pmo/settings/perf57/records',
      'GET /pmo/settings/perf57/settings', 'GET /pmo/settings/perf57/settings/export', 'GET /pmo/settings/perf57/surface',
      'POST /pmo/settings/perf57/records', 'POST /pmo/settings/perf57/records/:id/transition', 'POST /pmo/settings/perf57/run',
      'POST /pmo/settings/perf57/settings/rollback', 'POST /pmo/settings/perf57/tick', 'PUT /pmo/settings/perf57/settings',
      'GET /settings/integration/global', 'PUT /settings/integration/global', 'GET /settings/integration/connectors',
      'POST /settings/integration/connectors', 'GET /settings/integration/links', 'POST /settings/integration/links',
      'PUT /settings/integration/links/:id', 'POST /settings/integration/links/:id/archive', 'GET /settings/integration/identities',
      'POST /settings/integration/identities', 'POST /settings/integration/identities/:id/revoke', 'GET /settings/integration/links/:id/value-maps', 'PUT /settings/integration/links/:id/value-maps',
      'GET /settings/integration/subscriptions', 'POST /settings/integration/subscriptions', 'PUT /settings/integration/subscriptions/:id',
      'POST /settings/integration/subscriptions/:id/archive', 'GET /settings/integration/templates', 'POST /settings/integration/templates',
      'PUT /settings/integration/templates/:id', 'POST /settings/integration/templates/:id/archive', 'PUT /settings/integration/inbound-sources/:id/link',
      'GET /integration/links', 'GET /integration/runs', 'POST /integration/links/:id/run-now',
      'GET /integration/journal', 'GET /integration/dead-letter', 'POST /integration/deliveries/:id/requeue',
      'POST /integration/deliveries/:id/discard', 'POST /integration/outbox/:id/requeue', 'POST /integration/links/:id/pause', 'POST /integration/links/:id/silence',
      'GET /integration/links/:id/policies', 'PUT /integration/links/:id/policies', 'GET /integration/reconciliation',
      'GET /integration/graph', 'GET /integration/ownership', 'PUT /integration/ownership',
      'GET /integration/conflicts', 'POST /integration/conflicts/:id/resolve', 'GET /integration/health',
      'GET /integration/links/:id/health', 'GET /integration/runs/:id/rollback-preview', 'POST /integration/runs/:id/rollback',
      'GET /integration/record-refs', 'GET /integration/records/:id/provenance', 'GET /integration/attachments',
      'POST /integration/links/:id/reconcile', 'GET /integration/feeds/delta', 'GET /integration/feeds/tombstones',
      'GET /settings/due-date-escalation',
      'PUT /settings/due-date-escalation', 'GET /contract-lifecycle/summary', 'GET /contract-lifecycle/expiry',
      'GET /contract-lifecycle', 'GET /contract-lifecycle/:id', 'POST /contract-lifecycle',
      'PUT /contract-lifecycle/:id', 'POST /contract-lifecycle/:id/transition', 'POST /contract-lifecycle/:id/amendments',
      'PUT /contract-lifecycle/:id/amendments/:amendmentId', 'POST /contract-lifecycle/:id/amendments/:amendmentId/approve', 'POST /contract-lifecycle/:id/amendments/:amendmentId/reject',
      'POST /contract-lifecycle/:id/amendments/:amendmentId/apply', 'POST /contract-lifecycle/:id/renewal/start', 'POST /contract-lifecycle/:id/renewal/complete',
      'GET /construction/settings', 'PUT /construction/settings', 'GET /construction',
      'GET /construction/deadlines', 'POST /construction/assess', 'POST /construction/:kind',
      'GET /site-esg-asset/settings', 'PUT /site-esg-asset/settings', 'GET /site-esg-asset',
      'GET /site-esg-asset/esg', 'GET /site-esg-asset/assets', 'POST /site-esg-asset/assess',
      'POST /site-esg-asset/:kind', 'GET /pmo/risks/aggregation', 'GET /pmo/risks/exposure-trend',
      'GET /pmo/risks/appetite/settings', 'PUT /pmo/risks/appetite/settings', 'GET /pmo/risks/appetite',
      'GET /pmo/risks/appetite/check', 'POST /pmo/risk-appetite/:kind', 'GET /pmo/risks/settings',
      'PUT /pmo/risks/settings', 'GET /pmo/risks/:riskId/responses', 'POST /pmo/risks/:riskId/responses',
      'PATCH /pmo/risk-responses/:responseId', 'POST /pmo/risks/exposure-snapshots', 'POST /pmo/risks/plc/gate-assessment',
      'POST /pmo/risks/plc/realise-preview', 'POST /pmo/risks/plc/close-preview', 'POST /pmo/risks/plc/ai-proposal',
      'POST /pmo/risks/plc/initiation-assessment', 'POST /pmo/risks/plc/initiation-ai-draft', 'POST /pmo/risks/plc/initiation-ai-drafts',
      'GET /pmo/risks/plc/initiation-ai-drafts', 'GET /pmo/risks/plc/initiation-ai-drafts/:id', 'POST /pmo/risks/plc/initiation-ai-drafts/:id/transition',
      'POST /pmo/risks/plc/roles', 'GET /pmo/risks/plc/settings', 'PUT /pmo/risks/plc/settings',
      'GET /pmo/risks/plc/links', 'POST /pmo/risks/plc/links', 'POST /pmo/risks/plc/register-bind',
      'POST /pmo/risks/plc/realise', 'POST /pmo/risks/plc/close', 'POST /pmo/risks/plc/exceptions',
      'GET /settings/pmo-predictive', 'PUT /settings/pmo-predictive', 'GET /pmo/risks/predictive',
      'GET /pmo/control-tower', 'POST /pmo/control-tower', 'POST /pmo/control-tower/:id/:action',
      'GET /settings/pmo-finance', 'PUT /settings/pmo-finance', 'GET /pmo-finance/funding',
      'POST /pmo-finance/funding', 'PUT /pmo-finance/funding/:id', 'POST /pmo-finance/funding/:id/disbursements',
      'GET /pmo-finance/fx-rates', 'POST /pmo-finance/fx-rates', 'GET /pmo-finance/cost-classes',
      'POST /pmo-finance/cost-classes', 'GET /pmo-finance/ledger', 'POST /pmo-finance/ledger/entries',
      'POST /pmo-finance/ledger/entries/:entryId/matches', 'POST /pmo-finance/ledger/matches/:matchId/unmatch', 'GET /pmo-finance/ledger/reconciliation',
      'GET /pmo-demands', 'GET /pmo-demands/:x', 'GET /pmo-funding-scenarios',
      'GET /pmo-funding-scenarios/:x', 'GET /settings/pmo-demand', 'POST /pmo-demands',
      'POST /pmo-demands/:x/decide', 'POST /pmo-demands/:x/score', 'POST /pmo-demands/:x/withdraw',
      'POST /pmo-funding-scenarios', 'PUT /settings/pmo-demand', 'GET /settings/pmo-business-case',
      'PUT /settings/pmo-business-case', 'GET /pmo-business-cases', 'POST /pmo-business-cases',
      'GET /pmo-business-cases/leakage-register', 'GET /pmo-business-cases/:x', 'PUT /pmo-business-cases/:x',
      'POST /pmo-business-cases/:x/decide', 'GET /pmo-business-cases/ai-drafts', 'POST /pmo-business-cases/ai-drafts',
      'POST /pmo-business-cases/ai-drafts/:x/decide', 'GET /pmo-business-cases/benefit-dashboard', 'GET /pmo/pmo14/surface',
      'GET /pmo/pmo14/settings', 'PUT /pmo/pmo14/settings', 'POST /pmo/pmo14/settings/rollback',
      'GET /pmo/pmo14/settings/export', 'GET /pmo/pmo14/records', 'POST /pmo/pmo14/records',
      'POST /pmo/pmo14/records/:x/transition', 'POST /pmo/pmo14/tick', 'POST /pmo/pmo14/run',
      'GET /pmo/stage-gates/decision-rights', 'GET /pmo/stage-gates/decisions', 'GET /pmo/stage-gates/maturity',
      'GET /pmo/stage-gates/settings', 'GET /pmo/stage-gates/state', 'POST /pmo/stage-gates/decisions',
      'POST /pmo/stage-gates/definitions', 'POST /pmo/stage-gates/maturity/assessments', 'PUT /pmo/stage-gates/settings/maturity',
      'GET /pmo-wbs/:site/wbs', 'POST /pmo-wbs/:site/wbs/nodes', 'PUT /pmo-wbs/:site/wbs/nodes/:id', 'DELETE /pmo-wbs/:site/wbs/nodes/:id',
      'POST /pmo-wbs/:site/wbs/dependencies', 'DELETE /pmo-wbs/:site/wbs/dependencies/:id', 'GET /pmo-wbs/:site/cpm', 'POST /pmo-wbs/:site/simulate',
      'POST /pmo-wbs/:site/level', 'POST /pmo-wbs/:site/plc/task-context-preview', 'POST /pmo-wbs/:site/plc/sequence-preview',
      'GET /pmo/wbs21/records', 'GET /pmo/wbs21/settings', 'GET /pmo/wbs21/settings/export', 'GET /pmo/wbs21/surface', 'POST /pmo/wbs21/records',
      'POST /pmo/wbs21/records/:x/transition', 'POST /pmo/wbs21/run', 'POST /pmo/wbs21/settings/rollback', 'POST /pmo/wbs21/tick',
      'PUT /pmo/wbs21/settings', 'GET /pmo-wbs/:site/structures/settings', 'PUT /pmo-wbs/:site/structures/settings',
      'GET /pmo-wbs/:site/structures', 'POST /pmo-wbs/:site/structures/nodes', 'GET /pmo-wbs/:site/dictionary',
      'PUT /pmo-wbs/:site/wbs/nodes/:id/structure', 'POST /pmo-wbs/:site/control-accounts', 'GET /pmo-wbs/:site/coding/next',
      'GET /pmo-reports/metrics', 'GET /pmo-reports/metrics/:x', 'PUT /pmo-reports/metrics/:x', 'DELETE /pmo-reports/metrics/:x',
      'GET /pmo-reports/metrics/:x/value', 'GET /pmo-reports/metrics/:x/drill', 'GET /pmo-reports/portfolio', 'GET /pmo-reports/settings',
      'PUT /pmo-reports/settings', 'GET /pmo-reports/schedules', 'PUT /pmo-reports/schedules', 'DELETE /pmo-reports/schedules/:x',
      'POST /pmo-reports/schedules/:x/run', 'GET /pmo-reports/runs', 'GET /pmo-reports/runs/:x',
      'GET /reports/visibility', 'GET /reports/visibility/depth', 'GET /reports/visibility/reconciliation', 'POST /reports/visibility/reconciliation/runs',
      'POST /reports/visibility/reconciliation/register', 'PUT /reports/visibility/roles/:x', 'POST /reports/visibility/members', 'GET /reports/visibility/metrics/:x/value', 'GET /bi/odata/$metadata',
      'POST /project-portfolios', 'POST /project-portfolios/assign', 'GET /ai/design48/mobile/records', 'GET /ai/design48/mobile/settings',
      'GET /ai/design48/mobile/settings/export', 'GET /ai/design48/mobile/surface',
      'POST /ai/design48/mobile/records', 'POST /ai/design48/mobile/records/:id/transition',
      'POST /ai/design48/mobile/run', 'POST /ai/design48/mobile/settings/rollback', 'POST /ai/design48/mobile/tick',
      'PUT /ai/design48/mobile/settings', 'GET /perf/settings', 'GET /perf/settings/export', 'PUT /perf/settings',
      'POST /perf/settings/rollback', 'POST /perf/plan', 'POST /pmo-wbs/:site/plc/launch-scenario-preview', 'GET /pmo/governance/business-cases', 'GET /pmo/governance/decisions',
      'GET /pmo/governance/gate-assurance', 'GET /pmo/governance/goals-alignment', 'GET /pmo/governance/readiness',
      'GET /pmo/governance/reprioritization', 'GET /pmo/governance/workforce', 'GET /pmo/plc-creation/initiation/dashboard',
      'GET /pmo/plc-creation/initiation/packages', 'GET /pmo/plc-creation/initiation/packages/:id', 'GET /pmo/plc-creation/initiation/users',
      'GET /pmo/plc-creation/records', 'GET /pmo/plc-creation/settings', 'GET /pmo/plc-creation/settings/export', 'GET /pmo/plc-creation/surface',
      'GET /pmo/plc-foundation/records', 'GET /pmo/plc-foundation/settings', 'GET /pmo/plc-foundation/settings/export',
      'GET /pmo/plc-foundation/surface', 'GET /pmo/plc-surfaces/records', 'GET /pmo/plc-surfaces/settings',
      'GET /pmo/plc-surfaces/settings/export', 'GET /pmo/plc-surfaces/surface', 'GET /pmo/plc/automation',
      'GET /pmo/plc/relations', 'GET /pmo/plc/template', 'GET /pmo/plc/trace',
      'GET /pmo/plc32/records', 'GET /pmo/plc32/settings', 'GET /pmo/plc32/settings/export',
      'GET /pmo/plc32/surface', 'GET /settings/pmo-governance', 'POST /pmo/governance/appraise',
      'POST /pmo/governance/business-cases', 'POST /pmo/governance/decisions', 'POST /pmo/governance/gate-assurance',
      'POST /pmo/governance/readiness', 'POST /pmo/governance/reprioritization', 'POST /pmo/governance/reprioritization/:id/decide',
      'POST /pmo/governance/workforce', 'POST /pmo/plc-creation/gate-decisions', 'POST /pmo/plc-creation/gate-decisions/:id/redeliver',
      'POST /pmo/plc-creation/initiation/ai-drafts/:id/apply', 'POST /pmo/plc-creation/initiation/packages',
      'POST /pmo/plc-creation/initiation/packages/:id/activate', 'POST /pmo/plc-creation/initiation/packages/:id/ai-drafts',
      'POST /pmo/plc-creation/initiation/packages/:id/decide', 'POST /pmo/plc-creation/initiation/packages/:id/dissolve',
      'POST /pmo/plc-creation/initiation/packages/:id/exception-escalate', 'POST /pmo/plc-creation/initiation/packages/:id/steering-decide',
      'POST /pmo/plc-creation/initiation/packages/:id/steering-meetings', 'POST /pmo/plc-creation/initiation/packages/:id/steering-vote',
      'POST /pmo/plc-creation/initiation/packages/:id/submit', 'POST /pmo/plc-creation/initiation/tick', 'POST /pmo/plc-creation/records',
      'POST /pmo/plc-creation/records/:id/transition', 'POST /pmo/plc-creation/relations/link', 'POST /pmo/plc-creation/run',
      'POST /pmo/plc-creation/settings/rollback', 'POST /pmo/plc-creation/tick', 'POST /pmo/plc-foundation/records',
      'POST /pmo/plc-foundation/records/:id/transition', 'POST /pmo/plc-foundation/run', 'POST /pmo/plc-foundation/settings/rollback',
      'POST /pmo/plc-foundation/tick', 'POST /pmo/plc-surfaces/records', 'POST /pmo/plc-surfaces/records/:id/transition',
      'POST /pmo/plc-surfaces/run', 'POST /pmo/plc-surfaces/settings/rollback', 'POST /pmo/plc-surfaces/tick',
      'POST /pmo/plc/automation/event/preview', 'POST /pmo/plc/automation/plan', 'POST /pmo/plc/automation/trigger/plan',
      'POST /pmo/plc/project-copy/approve', 'POST /pmo/plc/project-copy/preview', 'POST /pmo/plc/relations/plan',
      'POST /pmo/plc/site-hub/automation/plan', 'POST /pmo/plc/site-hub/automation/source-event', 'POST /pmo/plc/template/preview',
      'POST /pmo/plc/trace/plan',
      'POST /pmo/plc32/records', 'POST /pmo/plc32/records/:id/transition', 'POST /pmo/plc32/run', 'POST /pmo/plc32/settings/rollback',
      'POST /pmo/plc32/tick', 'PUT /pmo/plc-creation/settings', 'PUT /pmo/plc-foundation/settings', 'PUT /pmo/plc-surfaces/settings',
      'PUT /pmo/plc32/settings', 'PUT /settings/pmo-governance', 'GET /portfolios', 'POST /portfolios', 'GET /portfolios/:id',
      'PATCH /portfolios/:id', 'DELETE /portfolios/:id', 'POST /portfolios/:id/sites', 'PATCH /portfolios/:id/sites/:siteId',
      'DELETE /portfolios/:id/sites/:siteId', 'POST /portfolios/:id/status-updates', 'POST /pmo/metrics/telecom/assess',
      'POST /pmo/stage-gates/assurance/assess', 'GET /settings/rollout-plan', 'PUT /settings/rollout-plan', 'POST /settings/rollout-plan/overrides',
      'GET /pmo/rollout-plans', 'POST /pmo/rollout-plans/import', 'POST /pmo/rollout-plans/ai-draft', 'GET /pmo/rollout-plans/metrics',
      'GET /pmo/rollout-plans/:id', 'POST /pmo/rollout-plans/:id/preview', 'POST /pmo/rollout-plans/:id/decide', 'POST /pmo/rollout-plans/:id/apply',
      'GET /settings/client-setup/migration-import', 'PUT /settings/client-setup/migration-import', 'GET /settings/client-setup/migration-import/entities',
      'POST /settings/client-setup/migration-import/runs', 'GET /settings/client-setup/migration-import/runs', 'GET /settings/client-setup/migration-import/runs/:id',
      'POST /settings/client-setup/migration-import/runs/:id/apply', 'POST /settings/client-setup/migration-import/runs/:id/undo', 'GET /settings/client-setup/migration-import/runs/:id/report.csv',
      'GET /settings/client-setup/commercial-checklist', 'PUT /settings/client-setup/commercial-checklist', 'GET /settings/client-setup/commercial-checklist/items',
      'POST /settings/client-setup/commercial-checklist/items', 'PATCH /settings/client-setup/commercial-checklist/items/:id', 'POST /settings/client-setup/commercial-checklist/reset',
      'GET /settings/client-setup/day0/settings', 'PUT /settings/client-setup/day0/settings', 'GET /settings/client-setup/day0',
      'POST /settings/client-setup/day0/steps', 'POST /settings/client-setup/day0/completion',
      'GET /settings/automation-blueprints/settings', 'PUT /settings/automation-blueprints/settings', 'GET /settings/automation-blueprints',
      'POST /settings/automation-blueprints/previews', 'POST /settings/automation-blueprints/instances',
      'POST /settings/automation-blueprints/instances/:id/activation', 'POST /settings/automation-blueprints/instances/:id/deactivation',
      'POST /settings/automation-blueprints/instances/:id/deletion',
      'GET /settings/imports/excel-security', 'PUT /settings/imports/excel-security',
      'GET /trust/status', 'POST /trust/keys', 'POST /trust/keys/rotate', 'POST /trust/keys/revoke', 'POST /trust/oauth/clients', 'POST /trust/oauth/clients/revoke',
      'POST /trust/oauth/token', 'POST /trust/oauth/test', 'POST /trust/devices/revoke', 'POST /trust/devices/wipe-report',
      'POST /trust/settings', 'POST /trust/key-provider/test', 'POST /trust/secrets/wipe',
      'POST /trust/seal/setup', 'POST /trust/seal/unlock', 'POST /trust/seal/lock',
      'POST /trust/vc/issue', 'POST /trust/vc/verify', 'POST /trust/vc/test',
      'GET /pmo-requests', 'GET /pmo-requests/:id/letter', 'GET /pmo-requests/dashboard', 'GET /settings/pmo-cycle',
      'POST /daily-plans/:date/regions/:region_id/generate-requests', 'POST /daily-plans/:date/regions/:region_id/sites/:site_id/needs',
      'POST /pmo-requests/:id/transition', 'PUT /settings/pmo-cycle',
      'GET /pmo/dashboards/hubs', 'GET /pmo/dashboards/hubs/settings', 'PUT /pmo/dashboards/hubs/settings',
      'GET /pmo/dashboards/templates', 'PUT /pmo/dashboards/templates', 'GET /pmo/dashboards/templates/:key/preview',
      'GET /pmo/dashboards', 'POST /pmo/dashboards/from-template', 'GET /pmo/dashboards/mine',
      'GET /pmo/dashboards/defaults', 'PUT /pmo/dashboards/defaults', 'GET /pmo/dashboards/cross-filter',
      'PUT /pmo/dashboards/cross-filter', 'GET /pmo/dashboards/prefs', 'PUT /pmo/dashboards/prefs',
      'GET /pmo/dashboards/:key',
      'GET /integrations/jira/status', 'GET /integrations/jira/issues', 'POST /integrations/jira/run',
      
      // contract 0.15.232 (migration 0243): the workspace logo and where it shows outside the app
      'PUT /settings/identity/logo', 'PATCH /settings/identity/logo', 'PATCH /settings/identity/logo/display', 'PUT /settings/identity/product-name', 'GET /ui/public/product-name',
      'GET /ui/public/manifest', 'GET /ui/public/identity', 'GET /ui/public/logo/:purpose', 'GET /ui/assets/:key',
      // contract 0.15.206: who sees the restricted financial summary of the dashboard
      'GET /settings/dashboard-finance-readers', 'PUT /settings/dashboard-finance-readers',
      // contract 0.15.4: the per-site workflow locks and the status of the sites of an import

      'POST /sites/workflow-locks', 'PUT /sites/:id/workflow-locks', 'GET /master-import/runs/:id/sites', 'GET /import-batches/:id/sites', 'GET /settings/calendars', 'GET /settings/holidays', 'POST /settings/holidays', 'PATCH /settings/holidays/:id', 'DELETE /settings/holidays/:id', 'POST /settings/holidays/:id/confirm', 'PUT /settings/weekend-days', 'POST /tasks/:task_id/delay-periods/:period_id/decision', 'GET /tasks/:task_id/checklist', 'GET /time/week', 'PUT /time/entries', 'POST /time/week/submit', 'POST /time/week/decide', 'GET /time/team', 'POST /time/timer/start', 'POST /time/timer/stop', 'POST /tasks/:task_id/checklist', 'PATCH /tasks/:task_id/checklist/:item_id', 'DELETE /tasks/:task_id/checklist/:item_id', 'DELETE /matrix/cells/:id', 'PUT /registers/hlc/records/:id/purchase-requests', 'GET /registers/dismantle/order-options', 'GET /registers/dismantle/rn-options', 'GET /registers/warehouse/order-options', 'GET /registers/car_dispatcher/order-options', 'GET /registers/financial_advances/order-options', 'GET /registers/issues/order-options', 'GET /registers/change_control/order-options', 'GET /registers/quality/order-options', 'GET /registers/financial_advances/advance-options', 'GET /registers/site-relations/:site_id', 'GET /registers/site-linked/:site_id', 'GET /registers/links/orphans', 'GET /registers/:key/links', 'GET /registers/:key/link-suggest/:field', 'GET /registers/:key/link-options/:field', 'GET /registers/:key/save-warnings', 'GET /registers/invoices/order-options', 'GET /registers/invoices/supplier-options', 'GET /settings/register-rules', 'PUT /settings/register-rules/:key', 'GET /settings/task-source-rules', 'PUT /settings/task-source-rules', 'GET /settings/register-links', 'PUT /settings/register-links', 'GET /settings/link-fills', 'PUT /settings/link-fills', 'GET /settings/register-state', 'PUT /settings/register-state/:key', 'GET /registers/issues/risk-options', 'GET /registers/risks/:entity_id/issues', 'POST /registers/risks/:entity_id/create-issues', 'GET /registers/procurement/:entity_id/receipts', 'GET /registers/:key/:entity_id/related', 'GET /entities/:kind/:id/related', 'GET /registers/contractor-companies', 'POST /registers/hlc/legacy-migration', 'GET /registers/:key/fields', 'POST /registers/:key/fields', 'PUT /registers/:key/fields-order', 'GET /registers/:key/fields/:code/impact', 'PATCH /registers/:key/fields/:code', 'PUT /registers/:key/fields/:code/default', 'PUT /registers/:key/fields/:code/prefill-from-last', 'PUT /registers/:key/fields/:code/warn-duplicates', 'DELETE /registers/:key/fields/:code', 'POST /registers/:key/sections', 'PATCH /registers/:key/sections/:id', 'DELETE /registers/:key/sections/:id', 'PATCH /registers/:key', 'POST /registers/:key/records/:id/transfer', 'POST /registers/:key/records/:id/lock', 'DELETE /registers/:key/records/:id/lock', 'POST /registers/:key/columns/:field/lock', 'DELETE /registers/:key/columns/:field/lock', 'GET /search', 'POST /search/site-ids', 'GET /settings/site-merge/preview', 'POST /settings/site-merge', 'GET /settings/gecol-order-warnings', 'PUT /settings/gecol-order-warnings', 'GET /settings/derive-rules', 'PUT /settings/derive-rules', 'GET /settings/ready-notify', 'PUT /settings/ready-notify', 'GET /settings/structural-freeze', 'PUT /settings/structural-freeze', 'POST /settings/structural-freeze/lift', 'GET /site-master/sections', 'GET /site-master/:menu/rows', 'PATCH /site-master/columns/:ord/sections', 'GET /site-master/columns', 'POST /site-master/columns', 'GET /site-master/columns/:ord', 'PATCH /site-master/columns/:ord', 'DELETE /site-master/columns/:ord', 'POST /site-master/columns/:ord/type-preview', 'POST /site-master/columns/:ord/deactivate', 'POST /site-master/columns/:ord/reactivate', 'GET /custom-fields', 'GET /custom-fields/:id', 'POST /custom-fields', 'PATCH /custom-fields/:id', 'GET /site-master/sites/:siteId/sources', 'POST /sites/:id/admin-edits', 'GET /sites/:id/admin-edits', 'GET /settings/sla-rules', 'GET /settings/sla-tasks', 'PUT /settings/sla-tasks/:task_code/no-sla', 'GET /issues/stopped-rows', 'GET /settings/issue-task-map', 'PUT /settings/issue-task-map/:task_code', 'GET /settings/sla-rule-sets', 'POST /settings/sla-rule-sets', 'GET /settings/sla-rule-sets/:id', 'PATCH /settings/sla-rule-sets/:id', 'POST /settings/sla-rule-sets/:id/preview', 'POST /settings/sla-rule-sets/:id/publish', 'POST /users/:id/purge', 'GET /workflow/versions', 'POST /workflow/versions', 'GET /workflow/versions/:version', 'GET /dashboard/warehouse-stock', 'PUT /workflow/versions/:version', 'PUT /workflow/versions/:version/lock-mode', 'POST /workflow/versions/:version/remove', 'GET /workflow/version-archive', 'POST /workflow/version-archive/:id/restore', 'POST /workflow/versions/:version/delete', 'POST /workflow/versions/:version/discard', 'POST /workflow/versions/:version/migrations', 'POST /workflow/site-migrations/:id/revert', 'POST /workflow/versions/:version/publish', 'POST /workflow/versions/:version/tasks', 'POST /workflow/versions/:version/tasks/insert-preview', 'POST /workflow/versions/:version/tasks/insert', 'GET /workflow/versions/:version/sla-weight', 'GET /workflow/versions/:version/weight-totals', 'PUT /workflow/versions/:version/tasks/:task/sla-rule', 'POST /workflow/versions/:version/tasks/:task/sla-rules/:rule/remove', 'PUT /workflow/versions/:version/tasks/:task/estimate', 'PUT /workflow/versions/:version/tasks/:task/weight', 'PUT /workflow/versions/:version/tasks/:task/closing', 'PUT /workflow/versions/:version/tasks/:task/successors', 'PATCH /workflow/versions/:version/tasks/:task', 'PUT /workflow/versions/:version/tasks/:task/predecessors', 'PUT /workflow/versions/:version/milestones/:code/task-order', 'PATCH /workflow/versions/:version/milestones/:code', 'PATCH /workflow/versions/:version/gates/:code', 'POST /workflow/versions/:version/migration-preview', 'GET /workflow/site-migrations', 'GET /settings/task-definitions',

      

'GET /boards/sites', 'GET /boards/tasks',
      'GET /settings/kanban-wip', 'PUT /settings/kanban-wip', 'GET /settings/dashboard', 'PUT /settings/dashboard', 'GET /settings/dashboard/snapshot-schedule',
      'PUT /settings/dashboard/snapshot-schedule', 'GET /settings/dashboard/tab-activities', 'PUT /settings/dashboard/tab-activities', 'GET /settings/dashboard/progress-rag',
      'PUT /settings/dashboard/progress-rag', 'GET /settings/dashboard/site-complexity-weighting', 'PUT /settings/dashboard/site-complexity-weighting', 'GET /settings/integrations/outbound', 'PUT /settings/integrations/outbound/enabled', 'POST /settings/integrations/outbound/destinations',
      'PUT /settings/integrations/outbound/destinations/:id', 'POST /settings/integrations/outbound/destinations/:id/archive', 'GET /settings/integrations/outbound/deliveries',
      'GET /settings/integrations/github/repos', 'POST /settings/integrations/github/repos', 'DELETE /settings/integrations/github/repos/:id', 'GET /integrations/github/links', 'POST /integrations/github/webhook',
      'GET /settings/integrations/inbound', 'PUT /settings/integrations/inbound/sources/:id', 'POST /settings/integrations/inbound/sources',
      'POST /settings/integrations/inbound/sources/:id/archive', 'POST /settings/integrations/inbound/sources/:id/keys', 'POST /settings/integrations/inbound/sources/:id/preview',
      'GET /settings/integrations/inbound/sources/:id/requests', 'POST /settings/integrations/inbound/requests/:id/retry', 'POST /settings/integrations/inbound/keys/:keyId/revoke',
      'POST /inbound/:code',
      'GET /settings/integration/global', 'PUT /settings/integration/global', 'GET /settings/integration/links', 'POST /settings/integration/links', 'PUT /settings/integration/links/:id', 'POST /settings/integration/links/:id/archive',
      'GET /settings/integration/identities', 'POST /settings/integration/identities', 'POST /settings/integration/identities/:id/revoke', 'PUT /settings/integration/links/:id/value-maps', 'GET /settings/integration/subscriptions', 'POST /settings/integration/subscriptions',
      'PUT /settings/integration/subscriptions/:id', 'POST /settings/integration/subscriptions/:id/archive', 'GET /settings/integration/templates', 'POST /settings/integration/templates', 'PUT /settings/integration/templates/:id', 'POST /settings/integration/templates/:id/archive',
      'PUT /settings/integration/inbound-sources/:id/link', 'GET /integration/links', 'GET /integration/runs', 'POST /integration/links/:id/run-now', 'GET /integration/journal', 'GET /integration/dead-letter',
      'POST /integration/deliveries/:id/requeue', 'POST /integration/deliveries/:id/discard', 'POST /integration/links/:id/pause', 'POST /integration/links/:id/silence', 'GET /integration/links/:id/policies', 'PUT /integration/links/:id/policies',
      'GET /integration/reconciliation', 'GET /integration/graph', 'GET /integration/ownership', 'PUT /integration/ownership', 'GET /integration/conflicts', 'POST /integration/conflicts/:id/resolve',
      'GET /integration/health', 'GET /integration/links/:id/health', 'GET /integration/runs/:id/rollback-preview', 'POST /integration/runs/:id/rollback', 'GET /integration/record-refs', 'GET /integration/records/:id/provenance',
      'GET /integration/attachments', 'POST /integration/links/:id/reconcile', 'GET /integration/feeds/delta', 'GET /integration/feeds/tombstones',
      'GET /settings/integrations/external', 'PUT /settings/integrations/external/:kind', 'POST /settings/integrations/external/:kind/sync/links', 'GET /settings/integrations/external/:kind/sync/links', 'POST /settings/integrations/external/:kind/sync/links/:id/push', 'POST /scim/v2/Users', 'PUT /scim/v2/Users/:id', 'PATCH /scim/v2/Users/:id', 'GET /scim/v2/Users/:id', 'GET /scim/v2/Users', 'DELETE /scim/v2/Users/:id', 'GET /scim/v2/Groups', 'POST /integrations/esign/envelopes', 'GET /integrations/esign/envelopes', 'GET /integrations/esign/envelopes/:id', 'POST /integrations/esign/envelopes/:id/send', 'POST /integrations/esign/callback', 'POST /integrations/sync/:kind/webhook', 'GET /releases', 'GET /releases/hub', 'POST /releases', 'PUT /releases/:id', 'POST /releases/:id/items',
      'GET /settings/dashboard/forecast-window', 'PUT /settings/dashboard/forecast-window',
      'GET /settings/warranty-default-months', 'PUT /settings/warranty-default-months', 'GET /settings/weather', 'PUT /settings/weather', 'GET /weather/forecast', 'GET /warranty-dlp/default-months', 'GET /settings/dashboard/curve-source', 'PUT /settings/dashboard/curve-source',
      'GET /dashboard/progress-curve', 'GET /settings/dashboard/forecast-method', 'PUT /settings/dashboard/forecast-method', 'GET /settings/dashboard/health-bands', 'PUT /settings/dashboard/health-bands',
      'GET /dashboard/flow', 'GET /settings/dashboard/flow', 'PUT /settings/dashboard/flow', 'GET /settings/change-log', 'GET /settings/goals',
      'PUT /settings/goals', 'GET /goals/progress', 'GET /settings/pm-schedules', 'PUT /settings/pm-schedules', 'POST /pm-schedules/:id/generate',
      'GET /dashboard/extras', 'GET /dashboard/issues-trend', 'GET /dashboard/on-air-board', 'GET /dashboard/ops', 'GET /settings/dashboard/custom-widgets',
      'PUT /settings/dashboard/custom-widgets', 'GET /dashboard/custom-widgets/:code', 'PUT /dashboard/pipeline-variant', 'POST /project-status/manual-items/:item_code/plan', 'GET /documents/grid',
      'GET /documents/grid/view', 'PUT /documents/grid/view', 'POST /sites/:site_id/document-overrides', 'POST /document-overrides/:override_id/revert', 'POST /files/:file_id/move',
      'POST /document-library/:doc_type_id/delete', 'GET /registers/:key/records/:id/time-in-state', 'GET /reports/state-durations', 'GET /users/invitations', 'POST /users/invitations',
      'POST /users/invitations/:id/resend', 'POST /users/invitations/:id/revoke', 'GET /invitations/:token', 'POST /invitations/:token/accept', 'GET /public/intake/:token', 'POST /public/intake/:token', 'GET /intake-forms', 'POST /intake-forms', 'GET /intake-forms/:id/submissions', 'PATCH /intake-forms/:id', 'POST /intake-forms/:id/replace-link', 'DELETE /intake-forms/:id',
      'POST /registers/car_dispatcher/records/:id/extend', 'POST /registers/financial_advances/records/:id/top-up', 'GET /fleet/availability', 'POST /field-trips',
      'GET /field-trips/open', 'GET /field-trips/status', 'POST /field-trips/escalate', 'GET /registers/procurement/records/:id/readiness', 'POST /list-catalogues/:code/values/import',
      'GET /entity-locks', 'POST /entity-locks/columns/:x/:x', 'DELETE /entity-locks/columns/:x/:x', 'POST /entity-locks/:x/:x', 'DELETE /entity-locks/:x/:x',
      'GET /warehouse/item-columns', 'POST /warehouse/item-columns', 'PATCH /warehouse/item-columns/:code', 'GET /warehouse/items', 'POST /warehouse/items', 'GET /warehouse/items/:id',
      'PATCH /warehouse/items/:id', 'DELETE /warehouse/items/:id', 'GET /warehouse/stock', 'GET /warehouse/gate-log', 'POST /warehouse/gate-log', 'GET /warehouse/demand',
      'GET /warehouse/movements', 'POST /warehouse/movements', 'GET /warehouse/movements/:id', 'POST /warehouse/movements/:id/cancel', 'GET /as-built/items', 'POST /as-built/items',
      'GET /as-built/items/:id', 'PATCH /as-built/items/:id', 'POST /tasks/:id/overrides', 'POST /overrides/:override_id/revert', 'GET /me/tasks',  'GET /me/menu-counts','GET /me/day', 'GET /me/tasks.ics',
      'GET /settings/comment-threads', 'PUT /settings/comment-threads', 'GET /exports/parts', 'POST /exports/master', 'GET /exports/master', 'GET /exports/master/:id/download',
      'GET /exports/schedules', 'PUT /exports/schedules', 'DELETE /exports/schedules/:id', 'GET /exports/unattended', 'PUT /exports/unattended', 'GET /settings/dlp',
      'POST /settings/dlp/versions', 'GET /settings/table-display', 'PUT /settings/table-display', 'GET /settings/ui-features', 'PUT /settings/ui-features',
      'GET /mailbox/module', 'PUT /mailbox/module', 'GET /mailbox/account', 'PUT /mailbox/account', 'DELETE /mailbox/account', 'POST /mailbox/sync', 'GET /mailbox/messages', 'GET /mailbox/messages/:id', 'POST /mailbox/messages/:id/read', 'POST /mailbox/send', 'GET /mailbox/sync-log', 'GET /mailbox/shared', 'PUT /mailbox/shared', 'GET /mailbox/shared/:id/items', 'POST /mailbox/shared/:id/items', 'POST /mailbox/shared/items/:id/claim', 'POST /mailbox/shared/items/:id/done',
      'GET /settings/idle-task-alert', 'PUT /settings/idle-task-alert', 'GET /settings/expiry-radar', 'PUT /settings/expiry-radar', 'GET /settings/notification-policy/catalogue',
      'GET /settings/notification-policy', 'PUT /settings/notification-policy', 'GET /settings/notifications-module', 'PUT /settings/notifications-module',
      'POST /settings/holidays/import', 'GET /daily-plans', 'GET /daily-plans/needs-action', 'GET /daily-plans/export',
      'POST /daily-plans/import', 'GET /daily-plans/:date/regions/:regionId/history', 'GET /daily-plans/:date/regions/:regionId/triage', 'POST /daily-plans/:date/regions/:regionId/claim',
      'DELETE /daily-plans/:date/regions/:regionId/claim', 'POST /daily-plans/:date/regions/:regionId/triage', 'GET /warehouse/items/:id/history', 'POST /daily-plans/:date/regions/:regionId/sites',
      'PATCH /daily-plans/:date/regions/:regionId/sites/:siteId', 'DELETE /daily-plans/:date/regions/:regionId/sites/:siteId', 'POST /daily-plans/:date/regions/:regionId/lock', 'POST /daily-plans/:date/regions/:regionId/unlock',
      'GET /settings/daily-plan', 'PUT /settings/daily-plan', 'GET /absences', 'POST /absences',
      'GET /absences/:id', 'PATCH /absences/:id', 'DELETE /absences/:id', 'GET /reassignments/alerts',
      'GET /reassignments/eligible-users', 'POST /tasks/reassign', 'POST /tasks/:id/act-on-behalf', 'GET /staff-registry',
      'POST /staff-registry', 'GET /staff-registry/visibility', 'PUT /staff-registry/visibility', 'POST /staff-registry/bulk-deactivate',
      'GET /staff-registry/import/template', 'POST /staff-registry/import', 'GET /staff-registry/:employeeId', 'PATCH /staff-registry/:employeeId',
      'POST /staff-registry/:employeeId/deactivate', 'POST /staff-registry/:employeeId/reactivate', 'GET /users/:id/effective-access', 'GET /users/:id/mfa-exemption',
      'PUT /users/:id/mfa-exemption', 'POST /users/:id/mfa-exemption/revoke', 'POST /groups', 'POST /me/notify-admins', 'POST /auth/employee-id',
      'GET /settings/data-reset', 'PUT /settings/data-reset/settings', 'POST /settings/data-reset/requests', 'GET /settings/data-reset/plan', 'GET /settings/data-reset/narrow-options',
      'GET /settings/data-reset/requests/:id', 'POST /settings/data-reset/requests/:id/approve', 'POST /settings/data-reset/requests/:id/cancel', 'POST /settings/data-reset/requests/:id/run', 'POST /settings/data-reset/requests/:id/retry-files',
      'POST /settings/data-reset/requests/:id/archive', 'GET /settings/data-reset/requests/:id/archive/download', 'GET /library/forms', 'POST /library/forms/:id/preview', 'POST /library/forms/:id/generate',
      'GET /library/generated/:id/download', 'POST /library/generated/:id/void', 'GET /settings/wiki-pages', 'PUT /settings/wiki-pages', 'GET /wiki',
      'POST /wiki', 'GET /wiki/stale', 'GET /wiki/:id', 'PUT /wiki/:id', 'POST /wiki/:id/verify',
      'POST /wiki/:id/hide', 'GET /library/archive', 'GET /library/archive/rows', 'POST /library/archive/zip', 'GET /library/form-templates',
      'POST /library/form-templates', 'GET /library/form-templates/:id/html', 'POST /library/form-templates/:id/approve', 'POST /library/form-templates/:id/retire', 'GET /settings/library-archive',
      'PUT /settings/library-archive', 'GET /settings/document-marks', 'PUT /settings/document-marks/:code', 'GET /settings/structure-policy', 'PUT /settings/structure-policy',
      'GET /structure-proposals', 'POST /structure-proposals', 'POST /structure-proposals/upload', 'GET /structure-proposals/:id', 'GET /structure-proposals/:id/differences',
      'POST /structure-proposals/:id/decision', 'POST /structure-proposals/:id/revert', 'GET /settings/party-type-map', 'PUT /settings/party-type-map', 'GET /settings/company-document-types',
      'PUT /settings/company-document-types', 'GET /companies/compliance', 'GET /companies/:id/compliance', 'GET /companies/:id/contacts', 'POST /companies/:id/contacts',
      'PATCH /companies/:id/contacts/:contact_id', 'GET /companies/:id/documents', 'POST /companies/:id/documents', 'PATCH /companies/:id/documents/:doc_id', 'GET /companies/:id/documents/:doc_id/file',
      'GET /settings/company-onboarding-items', 'PUT /settings/company-onboarding-items', 'GET /companies/onboarding', 'POST /companies/onboarding-bulk', 'POST /companies/import',
      'GET /companies/:id/onboarding', 'PUT /companies/:id/onboarding/:item', 'GET /bi/datasets', 'GET /bi/datasets/:x', 'GET /settings/bi-feed',
      'PUT /settings/bi-feed',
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
