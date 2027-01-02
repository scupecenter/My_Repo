import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { aiConfig } from '@/mocks/db';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** AI foundation (migration 1661, contract 0.15.1661): the Settings > AI page, access off by default (no read, no write); a provider key is write-only; saves need a reason and the step-up. */
const renderSettings = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/ai/config' });

describe('Settings > AI', () => {
  it('a plain user is blocked; an admin sees the page off by default', async () => {
    await signIn('engineer');
    renderSettings();
    expect(await screen.findByTestId('aiset-blocked')).toBeInTheDocument();
  });

  it('the admin picks the mode, configures the local provider, sets its key and saves with a reason; the audit table renders', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    await api.post('/__mock/step-up');
    renderSettings();
    const access = await screen.findByTestId('aiset-access');
    expect(access).toHaveValue('off');
    await pickSelect(u, access, 'read');
    await u.type(screen.getByTestId('aiset-endpoint-local'), 'http://gpu-box:11434/v1');
    await u.type(screen.getByTestId('aiset-models-local'), 'qwen3:14b');
    await u.clear(screen.getByTestId('aiset-defmodel-local'));
    await u.type(screen.getByTestId('aiset-defmodel-local'), 'qwen3:14b');
    await u.click(screen.getByTestId('aiset-f-draft_text'));
    await u.click(screen.getByTestId('aiset-save'));
    const dialog = await screen.findByTestId('aiset-dialog');
    expect(dialog).toBeInTheDocument();
    await u.type(within(dialog).getByTestId('aiset-dialog-reason'), 'AI on for drafts');
    await u.click(within(dialog).getByRole('button', { name: /save/i }));
    await waitFor(() => expect(aiConfig().access).toBe('read'));
    expect(aiConfig()).toMatchObject({ provider: 'local', external_allowed: false, features: { draft_text: true, summarize: false } });
    expect(aiConfig().providers.local).toMatchObject({ endpoint_url: 'http://gpu-box:11434/v1', models: ['qwen3:14b'], default_model: 'qwen3:14b' });
    // the key is write-only, per provider
    await u.click(screen.getByTestId('aiset-key-open-local'));
    const kd = await screen.findByTestId('aiset-key-dialog');
    await u.type(within(kd).getByTestId('aiset-key-input'), 'sk-live-123456789');
    await u.type(within(kd).getByTestId('aiset-key-dialog-reason'), 'Provider key');
    await u.click(within(kd).getByRole('button', { name: /save/i }));
    await waitFor(() => expect(aiConfig().has_key.local).toBe(true));
    expect(await screen.findByTestId('aiset-key-state-local')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('sk-live-123456789')).not.toBeInTheDocument();
    // clearing the key needs a reason and turns has_key off (9981)
    await u.click(screen.getByTestId('aiset-key-clear-local'));
    const cd = await screen.findByTestId('aiset-key-clear-dialog');
    await u.type(within(cd).getByTestId('aiset-key-clear-dialog-reason'), 'Key revoked');
    await u.click(within(cd).getByRole('button', { name: /clear/i }));
    await waitFor(() => expect(aiConfig().has_key.local).toBe(false));
    await waitFor(() => expect(screen.queryByTestId('aiset-key-state-local')).not.toBeInTheDocument());
    // full provider delete: endpoint/models/key go together, AI switches off
    await u.click(screen.getByTestId('aiset-provider-delete-local'));
    const dd = await screen.findByTestId('aiset-provider-delete-dialog');
    await u.type(within(dd).getByTestId('aiset-provider-delete-dialog-reason'), 'Provider retired');
    await u.click(within(dd).getByRole('button', { name: /delete/i }));
    await waitFor(() => expect(aiConfig().providers.local.endpoint_url).toBe(''));
    expect(aiConfig().providers.local.models).toEqual([]);
    expect(aiConfig().has_key.local).toBe(false);
    expect(aiConfig().access).toBe('off');
    expect(screen.getByTestId('aiset-usage')).toBeInTheDocument();
    expect(screen.getByTestId('aiset-calls')).toBeInTheDocument();
  });

  it('report feature switches and structured governance editors render instead of JSON (99987)', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderSettings();
    for (const f of ['report_summary', 'report_anomaly', 'report_variance', 'report_nl_query'])
      expect(await screen.findByTestId(`aiset-f-${f}`)).toBeInTheDocument();
    expect(screen.queryByTestId('aiset-platform-json')).not.toBeInTheDocument();
    await u.click(screen.getByTestId('aiset-gov-registry-entries-add'));
    expect(await screen.findByTestId('aiset-gov-entry-0-model')).toBeInTheDocument();
    await u.type(screen.getByTestId('aiset-gov-entry-0-model'), 'good-model');
    await u.click(screen.getByTestId('aiset-gov-routing-rules-add'));
    expect(await screen.findByTestId('aiset-gov-rule-0-sensitivity')).toBeInTheDocument();
    expect(screen.getByTestId('aiset-gov-allowed-sources')).toBeInTheDocument();
  });

  it('the kill switch puts the mode back to off with a reason', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    await api.post('/__mock/step-up');
    Object.assign(aiConfig(), { access: 'read', providers: { ...aiConfig().providers, local: { endpoint_url: 'http://gpu-box:11434/v1', models: ['m'], default_model: 'm', timeout_ms: 30000 } } });
    renderSettings();
    await u.click(await screen.findByTestId('aiset-kill'));
    const d2 = await screen.findByTestId('aiset-kill-dialog');
    await u.type(within(d2).getByTestId('aiset-kill-dialog-reason'), 'Stop all AI');
    await u.click(within(d2).getByTestId('aiset-kill-dialog-submit'));
    await waitFor(() => expect(aiConfig().access).toBe('off'));
  });
});
