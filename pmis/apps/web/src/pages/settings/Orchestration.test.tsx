import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { ENGINE_DOOR_ROUTES, orchestrationCountsReconcile, type Orchestration as Orch } from '@/api/enginesCatalogue';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Alerts > Orchestration: the read-only registry of every engine over GET /engines/catalogue, admin.settings view only. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/orchestration' });

describe('Settings, orchestration registry', () => {
  it('lists engines with layer, triggers, links, settings door, job codes and live health; counts reconcile', async () => {
    await signIn('pm');
    page();
    const row = await screen.findByTestId('orch-engine-automation');
    expect(row).toHaveTextContent('event:engine_event');
    expect(row).toHaveTextContent('notifications');
    expect(row).toHaveTextContent('automation_flows');
    expect(screen.getByTestId('orch-engine-allocation_capacity')).toHaveTextContent('PMO');
    expect(screen.getByTestId('orch-counts')).toHaveTextContent('3');
    expect(screen.getByTestId('orch-counts-ok')).toBeTruthy();
    expect(screen.queryByTestId('orch-counts-mismatch')).toBeNull();
  });

  it('links the driving doors and each settings door, and activates nothing itself', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('orch-engine-automation');
    expect(screen.getByTestId('orch-driving-open-flows')).toHaveAttribute('href', '/admin/settings/alerts/automation');
    expect(screen.getByTestId('orch-driving-open-event_intake')).toHaveAttribute('href', '/admin/settings/alerts/automation');
    expect(screen.getByTestId('orch-driving-open-scheduler')).toHaveAttribute('href', '/admin/logs/job-runs');
    expect(screen.getByTestId('orch-driving-open-pmo_ticks')).toBeTruthy();
    expect(screen.getByTestId('orch-door-automation')).toHaveAttribute('href', '/admin/settings/alerts/automation');
    expect(screen.getByTestId('orch-automation-settings')).toHaveTextContent('master=false');
    // No activation control anywhere on the screen: doors are links only. Scoped to the
    // orchestration section: the Settings shell around it has its own change-preview switch.
    const section = within(screen.getByTestId('page-orchestration'));
    expect(section.queryByRole('button', { name: /activate|enable|turn on/i })).toBeNull();
    expect(section.queryByRole('switch')).toBeNull();
    expect(section.queryByRole('checkbox')).toBeNull();
  });

  it('filters rows by search', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await screen.findByTestId('orch-engine-automation');
    await u.type(screen.getByTestId('orch-search'), 'allocation');
    // the shared search box debounces typing, so the filter lands after a pause
    await waitFor(() => expect(screen.queryByTestId('orch-engine-automation')).toBeNull());
    expect(screen.getByTestId('orch-engine-allocation_capacity')).toBeTruthy();
  });

  it('blocks a caller without admin.settings view and shows no engine rows', async () => {
    await signIn('reviewer');
    page();
    expect(await screen.findByTestId('orch-blocked')).toBeTruthy();
    expect(screen.queryByTestId('orch-engine-automation')).toBeNull();
  });

  it('counts reconcile only when layers, health and rows all sum to the engine count', () => {
    const base = {
      engine_count: 2, layers: { pmis: 0, pmo: 1, both: 1 }, health_counts: { ok: 1, off: 1 }, engines: [{}, {}],
    } as unknown as Orch;
    expect(orchestrationCountsReconcile(base)).toBe(true);
    expect(orchestrationCountsReconcile({ ...base, engine_count: 3 })).toBe(false);
    expect(orchestrationCountsReconcile({ ...base, health_counts: { ok: 1 } })).toBe(false);
    expect(ENGINE_DOOR_ROUTES.automation).toBe('/admin/settings/alerts/automation');
  });
});
