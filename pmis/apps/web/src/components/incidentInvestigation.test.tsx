import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { api } from '@/api/client';
import type { RegisterRecord } from '@/api/types';
import { IncidentInvestigation } from './IncidentInvestigation';
import { IncidentSafetyIndicators } from './IncidentSafetyIndicators';

const ENTITY = '11111111-2222-4333-8444-555555555555';
const record = { entity_id: ENTITY } as unknown as RegisterRecord;

async function areaOn(on: boolean) {
  const g = await api.get<{ config: Record<string, unknown>; version: number }>('/settings/advanced-ops');
  const config = { ...g.config, incident_investigation: { enabled: on, require_capa_verification: true, external_notify: false } };
  await api.put('/settings/advanced-ops', { body: { config, reason: 'test' }, version: g.version });
}

/** GAP2-09 (migrations 9120 + 8930): the incident investigation UI on the incident record. */
describe('Incident investigation (GAP2-09)', () => {
  it('is hidden while the area switch is off', async () => {
    await signIn('pm');
    await areaOn(false);
    renderApp(<IncidentInvestigation record={record} canEdit />);
    expect(screen.queryByTestId('incident-inv')).not.toBeInTheDocument();
    expect(screen.queryByTestId('incident-indicators')).not.toBeInTheDocument();
  });

  it('opens, edits, manages CAPA, refuses an early close and closes once verified', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    await areaOn(true);
    renderApp(<IncidentInvestigation record={record} canEdit />);
    expect(await screen.findByTestId('incident-inv-empty')).toBeInTheDocument();
    await u.click(screen.getByTestId('incident-inv-open'));
    expect(await screen.findByTestId('incident-inv-status')).toHaveTextContent(/investigating/i);

    // root cause, a factor and a timeline row, then save
    await u.type(screen.getByTestId('incident-inv-rc-cat'), 'process');
    await u.type(screen.getByTestId('incident-inv-rc'), 'No permit check before work');
    await u.type(screen.getByTestId('incident-inv-factor-input'), 'Missing checklist');
    await u.click(screen.getByTestId('incident-inv-factor-add'));
    await u.type(screen.getByTestId('incident-inv-tl-at'), '2026-11-20');
    await u.type(screen.getByTestId('incident-inv-tl-event'), 'Incident reported');
    await u.click(screen.getByTestId('incident-inv-tl-add'));
    await u.click(screen.getByTestId('incident-inv-save'));
    expect(await screen.findByTestId('incident-inv-factor-0')).toBeInTheDocument();

    // CAPA: add one; closure stays blocked while it is open
    await u.type(screen.getByTestId('incident-inv-capa-en'), 'Add permit check');
    await u.click(screen.getByTestId('incident-inv-capa-add'));
    expect(await screen.findByTestId('incident-inv-blockers')).toBeInTheDocument();
    expect(screen.getByTestId('incident-inv-close')).toBeDisabled();

    // verify the CAPA, then closure opens
    const row = (await screen.findAllByTestId(/^incident-inv-capa-status-/))[0];
    await u.selectOptions(row, 'verified');
    await u.click((await screen.findAllByTestId(/^incident-inv-capa-save-/))[0]);
    await screen.findByTestId('incident-inv-status');
    await u.click(await screen.findByTestId('incident-inv-close'));
    expect(await screen.findByTestId('incident-inv-closed-banner')).toBeInTheDocument();
    expect(screen.getByTestId('incident-inv-status')).toHaveTextContent(/closed/i);
  });

  it('shows the safety indicators card when the area is on', async () => {
    await signIn('pm');
    await areaOn(true);
    renderApp(<IncidentSafetyIndicators />);
    expect(await screen.findByTestId('incident-indicators')).toBeInTheDocument();
    expect(await screen.findByTestId('ind-inv-closed')).toBeInTheDocument();
    expect(screen.getByTestId('incident-indicators-from')).toBeInTheDocument();
  });
});
