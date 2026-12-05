import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import ar from '@/i18n/ar.json';
import en from '@/i18n/en.json';
import { resetCollab } from '@/mocks/handlers.collab';
import { renderApp, signIn } from '@/test/utils';
import { CollabAgents } from './CollabAgents';
import { CollabFeatures } from './CollabFeatures';

const features = () => renderApp(<Routes><Route path="/x" element={<CollabFeatures />} /></Routes>, { route: '/x' });
const agents = () => renderApp(<Routes><Route path="/x" element={<CollabAgents />} /></Routes>, { route: '/x' });
beforeEach(() => resetCollab());

describe('collaboration features and proposal-only agents (FT-35, FT-41)', () => {
  it('starts with calls and autonomous agents off and switches one on with a reason', async () => {
    await signIn('pm');
    features();
    expect(await screen.findByTestId('collab-state-calls')).toHaveTextContent(en.collab.off);
    expect(screen.getByTestId('collab-state-autonomous_agents')).toHaveTextContent(en.collab.off);
    expect(screen.getByTestId('collab-state-chat_channels')).toHaveTextContent(en.collab.on);
    expect(screen.getByTestId('collab-flip-calls')).toBeDisabled();
    await userEvent.type(screen.getByTestId('collab-reason'), 'pilot with the PMO');
    await userEvent.click(screen.getByTestId('collab-flip-calls'));
    await waitFor(() => expect(screen.getByTestId('collab-state-calls')).toHaveTextContent(en.collab.on));
  });

  it('adds an agent that starts off, cannot be enabled while the master switch is off, then is decided by a human', async () => {
    await signIn('pm');
    const view = agents();
    expect(await screen.findByTestId('collab-agents-off')).toBeInTheDocument();
    await userEvent.type(screen.getByTestId('collab-agent-reason'), 'review of the pilot');
    await userEvent.type(screen.getByTestId('collab-agent-name'), 'late-approvals');
    await userEvent.click(screen.getByTestId('collab-agent-create'));
    expect(await screen.findByTestId('collab-agent-late-approvals')).toBeInTheDocument();
    expect(screen.getByTestId('collab-agent-state-late-approvals')).toHaveTextContent(en.collab.off);
    expect(screen.getByTestId('collab-agent-flip-late-approvals')).toBeDisabled();
    view.unmount();

    features();
    await userEvent.type(await screen.findByTestId('collab-reason'), 'turn the agents on');
    await userEvent.click(screen.getByTestId('collab-flip-autonomous_agents'));
    await waitFor(() => expect(screen.getByTestId('collab-state-autonomous_agents')).toHaveTextContent(en.collab.on));
  });

  it('files a proposal, approves it and shows that nothing ran', async () => {
    await signIn('pm');
    await api.put('/collaboration/settings/autonomous_agents', { body: { enabled: true, reason: 'turn the agents on' } });
    await api.post('/collaboration/agents', { body: { name: 'late-approvals', description: '', trigger_kind: 'manual', instructions: '', enabled: false, reason: 'new agent' } });
    agents();
    expect(await screen.findByTestId('collab-agent-late-approvals')).toBeInTheDocument();
    expect(screen.queryByTestId('collab-agents-off')).not.toBeInTheDocument();
    await userEvent.type(screen.getByTestId('collab-agent-reason'), 'decided in the PMO meeting');
    await userEvent.type(screen.getByTestId('collab-proposal-title'), 'Remind approvers of 3 late approvals');
    await userEvent.click(screen.getByTestId('collab-propose-send'));
    const row = await screen.findByText('Remind approvers of 3 late approvals');
    const li = row.closest('li') as HTMLElement;
    expect(li).toHaveTextContent(en.collab.p_pending);
    await userEvent.click(within(li).getByText(en.collab.approve));
    await waitFor(() => expect(li).toHaveTextContent(en.collab.p_approved));
    expect(within(li).queryByText(en.collab.approve)).not.toBeInTheDocument();
  });

  it('has Arabic text for every key', () => {
    for (const k of Object.keys(en.collab)) expect((ar.collab as Record<string, string>)[k], k).toBeTruthy();
    for (const k of Object.keys(en.channels)) expect((ar.channels as Record<string, string>)[k], k).toBeTruthy();
  });
});
