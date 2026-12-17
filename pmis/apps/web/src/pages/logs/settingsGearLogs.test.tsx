import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { screenSettingsPath, type ScreenKey } from '@/lib/screenSettings';
import { SystemLog } from '@/pages/logs/SystemLog';
import { FieldChanges } from '@/pages/logs/FieldChanges';
import { IntegrityRuns } from '@/pages/logs/IntegrityRuns';
import { Deployments, JobRuns } from '@/pages/logs/JobRuns';
import { MailDelivery } from '@/pages/logs/MailDelivery';
import { Assignments } from '@/pages/Assignments';
import { Users } from '@/pages/Users';
import { renderApp, signIn } from '@/test/utils';
import { QueryClient } from '@tanstack/react-query';
import { registerQueryClient, teardownQueryClients } from '@/test/queryClients';

const NEW_SCREENS: ScreenKey[] = ['system_log', 'field_changes', 'job_runs', 'mail_delivery', 'integrity_runs'];

describe('settings gear: log pages', () => {
  beforeEach(() => localStorage.clear());

  it.each(NEW_SCREENS)('%s points at the security retention section', (k) => {
    expect(screenSettingsPath(k)).toBe('/admin/settings/security/retention');
  });

  it('SystemLog shows the gear, tagged with its screen and linked to retention settings', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/logs/system" element={<SystemLog />} /></Routes>, { route: '/logs/system' });
    const gear = await screen.findByTestId('screen-settings-link');
    expect(gear.getAttribute('data-screen')).toBe('system_log');
    expect(gear.getAttribute('href')).toBe('/admin/settings/security/retention');
  });

  it.each([
    ['field_changes', FieldChanges],
    ['integrity_runs', IntegrityRuns],
    ['job_runs', JobRuns],
    ['job_runs', Deployments],
    ['mail_delivery', MailDelivery],
  ] as const)('the %s page shows the gear linked to retention settings (%#)', async (key, Page) => {
    await signIn('pm');
    renderApp(<Routes><Route path="/x" element={<Page />} /></Routes>, { route: '/x' });
    const gear = await screen.findByTestId('screen-settings-link');
    expect(gear.getAttribute('data-screen')).toBe(key);
    expect(gear.getAttribute('href')).toBe('/admin/settings/security/retention');
  });

  it.each([['users', Users], ['assignments', Assignments]] as const)('the %s page shows its gear', async (key, Page) => {
    await signIn('pm');
    renderApp(<Routes><Route path="/x" element={<Page />} /></Routes>, { route: '/x' });
    const gear = await screen.findByTestId('screen-settings-link');
    expect(gear.getAttribute('data-screen')).toBe(key);
    expect(gear.getAttribute('href')).toBe(screenSettingsPath(key));
  });
  it('query teardown leaves no cache or timer behind for the next environment', async () => {
    const qc = registerQueryClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    let notifications = 0;
    const unsubscribe = qc.getQueryCache().subscribe(() => { notifications += 1; });
    const late = qc.fetchQuery({
      queryKey: ['teardown-probe'],
      queryFn: () => new Promise<string>((resolve) => { setTimeout(() => resolve('late'), 30); }),
    }).then(() => 'settled', () => 'settled');
    await teardownQueryClients();
    const afterTeardown = notifications;
    await new Promise((resolve) => { setTimeout(resolve, 60); });
    await late;
    unsubscribe();
    // The late resolution must not resurrect the cleared cache or notify after teardown:
    // that post-teardown notification is what fired into a dead jsdom window on CI cf4520.
    expect(qc.getQueryCache().getAll()).toHaveLength(0);
    expect(notifications).toBe(afterTeardown);
  });
});
