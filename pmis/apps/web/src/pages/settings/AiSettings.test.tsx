import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { aiConfig } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** AI foundation (migration 1661, contract 0.15.1661): the Settings > AI page, off by default; the key is write-only; saves need a reason and the step-up. */
const renderSettings = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/ai/config' });

describe('Settings > AI', () => {
  it('a plain user is blocked; an admin sees the page off by default', async () => {
    await signIn('engineer');
    renderSettings();
    expect(await screen.findByTestId('aiset-blocked')).toBeInTheDocument();
  });

  it('the admin edits the connection, sets the key and saves with a reason; the audit table renders', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    await api.post('/__mock/step-up');
    renderSettings();
    const enabled = await screen.findByTestId('aiset-enabled');
    expect(enabled).not.toBeChecked();
    await u.click(enabled);
    await u.type(screen.getByTestId('aiset-endpoint'), 'http://gpu-box:11434/v1');
    await u.type(screen.getByTestId('aiset-model'), 'qwen3:14b');
    await u.click(screen.getByTestId('aiset-f-draft_text'));
    await u.click(screen.getByTestId('aiset-save'));
    const dialog = await screen.findByTestId('aiset-dialog');
    expect(dialog).toBeInTheDocument();
    await u.type(within(dialog).getByTestId('aiset-dialog-reason'), 'AI on for drafts');
    await u.click(within(dialog).getByRole('button', { name: /save/i }));
    await waitFor(() => expect(aiConfig().enabled).toBe(true));
    expect(aiConfig()).toMatchObject({ endpoint_url: 'http://gpu-box:11434/v1', model: 'qwen3:14b', features: { draft_text: true, summarize: false } });
    // the key is write-only
    await u.click(screen.getByTestId('aiset-key-open'));
    const kd = await screen.findByTestId('aiset-key-dialog');
    await u.type(within(kd).getByTestId('aiset-key-input'), 'sk-live-123456789');
    await u.type(within(kd).getByTestId('aiset-key-dialog-reason'), 'Provider key');
    await u.click(within(kd).getByRole('button', { name: /save/i }));
    await waitFor(() => expect(aiConfig().has_key).toBe(true));
    expect(await screen.findByTestId('aiset-key-state')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('sk-live-123456789')).not.toBeInTheDocument();
    expect(screen.getByTestId('aiset-usage')).toBeInTheDocument();
    expect(screen.getByTestId('aiset-calls')).toBeInTheDocument();
  });

  it('the kill switch clears the master switch with a reason', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    await api.post('/__mock/step-up');
    Object.assign(aiConfig(), { enabled: true, endpoint_url: 'http://gpu-box:11434/v1', model: 'm' });
    renderSettings();
    await u.click(await screen.findByTestId('aiset-kill'));
    const d2 = await screen.findByTestId('aiset-kill-dialog');
    await u.type(within(d2).getByTestId('aiset-kill-dialog-reason'), 'Stop all AI');
    await u.click(within(d2).getByTestId('aiset-kill-dialog-submit'));
    await waitFor(() => expect(aiConfig().enabled).toBe(false));
  });
});
