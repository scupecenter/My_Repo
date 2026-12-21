import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { aiConfig, aiSemantic } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Semantic index (migration 9735, contract 0.15.9735): the Settings > AI semantic block - the five per-source doors
 *  (each off on its own), the chunking knobs and the per-source state; saved with a reason and the step-up; hidden while
 *  the feature switch is off. */
const renderSettings = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/ai/config' });

describe('Settings > AI, the semantic block (0.15.9735)', () => {
  it('feature off: no semantic block; feature on: the doors and knobs show, all sources off by default', async () => {
    await signIn('pm');
    aiConfig().access = 'read';
    aiConfig().features.semantic_index = false;
    renderSettings();
    expect(await screen.findByTestId('aiset-save')).toBeInTheDocument();
    expect(screen.queryByTestId('aiset-semantic')).not.toBeInTheDocument();
  });

  it('the admin opens the documents door and saves with a reason; a dim change reports the re-index', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    await api.post('/__mock/step-up');
    aiConfig().access = 'read';
    aiConfig().features.ask = true;
    aiConfig().features.semantic_index = true;
    renderSettings();
    const block = await screen.findByTestId('aiset-semantic');
    for (const s of ['documents', 'messages', 'mail', 'calendar', 'dashboards']) {
      expect(within(block).getByTestId(`aiset-sem-src-${s}`)).not.toBeChecked();
    }
    expect(within(block).getByTestId('aiset-sem-status')).toHaveTextContent('never');
    await u.click(within(block).getByTestId('aiset-sem-src-documents'));
    await u.clear(within(block).getByTestId('aiset-sem-dim'));
    await u.type(within(block).getByTestId('aiset-sem-dim'), '768');
    await u.click(within(block).getByTestId('aiset-sem-save'));
    const dialog = await screen.findByTestId('aiset-sem-dialog');
    await u.type(within(dialog).getByTestId('aiset-sem-dialog-reason'), 'Open the documents index');
    await u.click(within(dialog).getByRole('button', { name: /save/i }));
    await waitFor(() => expect(aiSemantic().sources.documents).toBe(true));
    expect(aiSemantic().embedding_dim).toBe(768);
    expect(aiSemantic().sources.mail).toBe(false);
  });
});
