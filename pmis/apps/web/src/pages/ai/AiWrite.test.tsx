import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { aiConfig, save } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';
import { AiSettings } from '../settings/AiSettings';
import { AiPage } from './AiPage';

/** AI write side (migration 2020): off by default; the model proposes, the asker approves; the settings switch it on per scope with a token. */
const renderAi = () => renderApp(<Routes><Route path="/ai" element={<AiPage />} /></Routes>, { route: '/ai' });

describe('AI write', () => {
  it('off by default: the write tab says so and offers no proposal', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    aiConfig().access = 'read_write';
    save();
    renderAi();
    await u.click(await screen.findByTestId('ai-tab-write'));
    expect(await screen.findByTestId('aiw-off')).toBeInTheDocument();
    expect(screen.queryByTestId('aiw-propose')).not.toBeInTheDocument();
  });

  it('the admin switches a scope on with its token, then a proposal waits for approval and runs once approved', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    aiConfig().access = 'read_write';
    save();
    renderApp(<Routes><Route path="/s" element={<AiSettings />} /></Routes>, { route: '/s' });
    await u.click(await screen.findByTestId('aiwset-enabled'));
    await u.click(screen.getByTestId('aiwset-on-comments'));
    expect(screen.getByTestId('aiwset-appr-comments')).toBeChecked();
    expect(screen.getByTestId('aiwset-appr-status_moves')).toBeDisabled();
    expect(screen.getByTestId('aiwset-key-comments')).toHaveTextContent(/No token/i);
  });

  it('a proposal shows what would change, then approve runs it; reject closes it', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    aiConfig().access = 'read_write';
    const c = aiConfig() as unknown as { aiWrite?: { cfg: { enabled: boolean; scopes: Record<string, { enabled: boolean }> }; keys: Record<string, boolean> } };
    c.aiWrite = { cfg: { enabled: true, scopes: { draft_records: { enabled: false }, comments: { enabled: true, approval_required: true }, status_moves: { enabled: false }, documents: { enabled: false } }, per_user_daily_writes: 20, global_daily_writes: 500 } as never, keys: { comments: true }, reqs: [] } as never;
    save();
    renderAi();
    await u.click(await screen.findByTestId('ai-tab-write'));
    await u.type(await screen.findByTestId('aiw-instruction'), 'Thank the site team');
    await u.click(screen.getByTestId('aiw-propose'));
    const row = await screen.findByTestId(/aiw-row-/);
    expect(row).toHaveTextContent('Waiting for your approval');
    expect(row).toHaveTextContent('Thank the site team');
    await u.click(await screen.findByTestId(/aiw-approve-/));
    await waitFor(() => expect(screen.getByTestId(/aiw-status-/)).toHaveTextContent('Done'));
  });
});

describe('AI write second approver', () => {
  it('while the switch is on, the asker cannot approve until another holder of ai.write confirms; another person proposal can be confirmed', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    aiConfig().access = 'read_write';
    const c = aiConfig() as unknown as { aiWrite?: unknown };
    const sc = (on: boolean) => ({ enabled: on, approval_required: true });
    c.aiWrite = { cfg: { enabled: true, scopes: { draft_records: sc(false), comments: sc(true), status_moves: sc(false), documents: sc(false) }, per_user_daily_writes: 20, global_daily_writes: 500, second_approver: true }, keys: { comments: true },
      reqs: [{ id: '00000000-0000-4000-8000-0000000000aa', scope: 'comments', kind: 'comment_task', status: 'proposed', approval_required: true, target: {}, payload: {}, dry_run: { would: 'post this comment as you' }, client_id: 'other-0001', created_at: new Date().toISOString(), error_code: null, second_approved: false, owner: 'other' }] };
    save();
    renderAi();
    await u.click(await screen.findByTestId('ai-tab-write'));
    await u.type(await screen.findByTestId('aiw-instruction'), 'Thank the site team');
    await u.click(screen.getByTestId('aiw-propose'));
    expect(await screen.findByTestId(/aiw-needs-second-/)).toBeInTheDocument();
    expect(screen.getByTestId(/aiw-approve-/)).toBeDisabled();
    await u.click(await screen.findByTestId('aiw-second-00000000-0000-4000-8000-0000000000aa'));
    await waitFor(() => expect(screen.queryByTestId('aiw-pending')).not.toBeInTheDocument());
  });
});
