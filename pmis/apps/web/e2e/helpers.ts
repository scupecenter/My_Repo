import { expect, type Page } from '@playwright/test';

/** Synthetic demo accounts of the mock layer (README). Never real secrets. */
export const DEMO = {
  pm: { id: '1001', password: 'Demo-Pm-2026-pass' },
  /** Demo User 06 (1204): has one unanswered announcement in the seed, so the blocking pop-up shows right after sign-in. */
  engineer: { id: '1204', password: 'Demo-Staff-2026-pass' },
  reviewer: { id: '1102', password: 'Demo-Lead-2026-pass' },
  auditor: { id: '1103', password: 'Demo-Audit-2026-pass' },
  pending: { id: '1211', password: 'Demo-Pending-2026-pass' },
  newbie: { id: 'new.employee@example.com', password: 'Demo-First-2026-pass' },
} as const;
export type DemoAccount = keyof typeof DEMO;

/** Local sign-in through the one box. */
export async function login(page: Page, account: DemoAccount) {
  // The "Review the change" step before a settings save is a personal option; the end-to-end flows save directly.
  await page.addInitScript(() => { if (localStorage.getItem('sham.settingsPreview') === null) localStorage.setItem('sham.settingsPreview', 'off'); });
  await page.goto('/login');
  await page.getByTestId('login-identifier').fill(DEMO[account].id);
  await page.getByTestId('login-password').fill(DEMO[account].password);
  await page.getByTestId('login-submit').click();
  // Wait until sign-in has actually landed before returning: a caller that navigates straight
  // after login() would otherwise abort the in-flight sign-in request, lose the session and
  // land back on /login?next=... (2026-12-19 #4065 Web: dash-keyboard en timed out on the
  // sign-in page while its ar twin passed).
  // A two-factor account stays on /login after the password: the enrolment
  // code form (pending enrolment) or the code form is the landed state
  // there (twoFactor.spec.ts), so either leaving /login or one of those
  // forms showing proves the sign-in request completed.
  await expect.poll(async () => {
    if (!/\/login(\?|$)/.test(new URL(page.url()).pathname)) return true;
    return page.locator('[data-testid="enrol-code-form"], [data-testid="two-factor-form"]').first().isVisible().catch(() => false);
  }, { timeout: 30_000 }).toBe(true);
}

/** Answers the step-up dialog of a local session with the account's password. */
export async function stepUp(page: Page, account: DemoAccount = 'pm') {
  await expect(page.getByTestId('stepup-dialog')).toBeVisible();
  await page.getByTestId('stepup-password').fill(DEMO[account].password);
  await page.getByTestId('stepup-continue').click();
  await expect(page.getByTestId('stepup-dialog')).toHaveCount(0);
}

/** Saves a Settings page through the sticky save bar: Save opens the review with the reason, Save again runs the page's own save. */
export async function saveSettingsBar(page: Page, reason: string) {
  await page.getByTestId('settings-save-bar-save').click();
  await page.getByTestId('settings-save-bar-reason').fill(reason);
  await page.getByTestId('settings-save-bar-save').click();
}

/** Runs `act` (which triggers a step-up), then answers the dialog. */
export async function withStepUp(page: Page, act: () => Promise<void>, account: DemoAccount = 'pm') {
  await act();
  await stepUp(page, account);
}

/**
 * Answers the blocking announcement pop-up while one is showing (the seed gives the engineer account one, ADR 0013).
 * `agree` answers every pop-up with Agree; `disagree` with Disagree and the note. Returns how many were answered.
 */
export async function answerAnnouncements(page: Page, decision: 'agree' | 'disagree' = 'agree', note = 'Cannot comply with this') {
  let n = 0;
  for (;;) {
    // Wait on the pop-up's deterministic state marker (AnnouncementPopup) instead of
    // guessing with a fixed wait: 'settled' proves the pending list was fetched and is
    // empty, 'open' proves a pop-up is showing. The old 5s guess expired under CI shard
    // load before the pop-up landed, and its overlay then intercepted the caller's next
    // click until the 60s test budget ran out (#4371 Web, phase4b en light).
    const marker = page.getByTestId('ann-popup-state');
    await expect(marker).toBeAttached();
    await expect(marker).not.toHaveAttribute('data-state', 'loading');
    if ((await marker.getAttribute('data-state')) !== 'open') return n;
    const popup = page.getByTestId('ann-popup');
    // #4267 wait, kept with the state marker: the pop-up showing, or the settled marker
    // once the pending list has loaded with nothing to answer (and no answer in flight).
    // The 30s bound is the suite's standard expect budget; the wait ends as soon as
    // either state is true.
    await expect.poll(async () =>
      (await popup.isVisible().catch(() => false)) || (await page.getByTestId('ann-popup-settled').count()) > 0,
    { timeout: 30_000 }).toBe(true);
    if (!(await popup.isVisible().catch(() => false))) return n;
    const title = await page.getByTestId('ann-popup-title').textContent();
    if (decision === 'agree') await page.getByTestId('ann-popup-agree').click();
    else { await page.getByTestId('ann-popup-disagree').click(); await page.getByTestId('ann-popup-note').fill(note); await page.getByTestId('ann-popup-submit').click(); }
    await expect(page.getByTestId('ann-popup-title').filter({ hasText: title ?? '' })).toHaveCount(0);
    n += 1;
  }
}

/** P7: Sign out lives in the user menu (top bar, account chip). A blocking announcement
 *  pop-up can land while a flow runs and its overlay intercepts the top bar, so answer
 *  any showing pop-up first (twoFactor: both locales timed out on the intercepted click). */
export async function signOutViaMenu(page: Page) {
  for (let attempt = 0; ; attempt++) {
    if (await page.getByTestId('ann-popup').isVisible().catch(() => false)) await answerAnnouncements(page);
    try { await page.getByTestId('topbar-user').click({ timeout: 10_000 }); break; }
    catch (e) { if (attempt >= 2) throw e; }
  }
  await page.getByTestId('user-menu-signout').click();
}
