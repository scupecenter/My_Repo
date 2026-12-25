import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { aiConfig, save } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';
import { AiSettings } from '../settings/AiSettings';
import { AiPage } from './AiPage';

/**
 * Governed AI actions: the unified Action Proposal Card (risk badge,
 * Before -> After, source record, citations, expiry countdown), Approve &
 * Execute with Undo inside its window, Edit before execute, Reject with an
 * optional reason, the admin/reviewer AI Actions Log, and the schema-driven
 * Actions Governance section of AI Settings (off by default, TTL 24h, undo
 * 60m, auto only for low-risk reversible capabilities).
 */
const ID = '00000000-0000-4000-8000-0000000000a1';
const renderAi = (locale: 'en' | 'ar' = 'en') =>
  renderApp(<Routes><Route path="/ai" element={<AiPage />} /></Routes>, { route: '/ai', locale });

async function openActions(locale: 'en' | 'ar' = 'en') {
  const u = userEvent.setup();
  await signIn('pm');
  aiConfig().access = 'read';
  save();
  renderAi(locale);
  await u.click(await screen.findByTestId('ai-tab-actions'));
  return u;
}

describe('AI actions proposal card', () => {
  it('shows title, low risk badge, Before -> After, source, citations and expiry', async () => {
    await openActions();
    const card = await screen.findByTestId(`aiact-card-${ID}`);
    expect(card).toHaveTextContent('Classify ticket category');
    expect(screen.getByTestId(`aiact-risk-${ID}`)).toHaveTextContent('Low risk');
    const preview = screen.getByTestId(`aiact-preview-${ID}`);
    expect(preview).toHaveTextContent('general');
    expect(preview).toHaveTextContent('rf');
    expect(screen.getByTestId(`aiact-source-${ID}`)).toHaveTextContent('Task T-1');
    expect(screen.getByTestId(`aiact-citations-${ID}`)).toHaveTextContent('Task T-1');
    expect(screen.getByTestId(`aiact-expiry-${ID}`)).toHaveTextContent(/Expires in/);
    expect(screen.getByTestId(`aiact-approve-${ID}`)).toBeEnabled();
  });

  it('edit before execute changes the After value and keeps the proposal waiting', async () => {
    const u = await openActions();
    await u.click(await screen.findByTestId(`aiact-edit-open-${ID}`));
    const field = screen.getByTestId(`aiact-edit-${ID}-category`);
    await u.clear(field);
    await u.type(field, 'power');
    await u.click(screen.getByTestId(`aiact-edit-save-${ID}`));
    await waitFor(() => expect(screen.getByTestId(`aiact-preview-${ID}`)).toHaveTextContent('power'));
    expect(screen.getByTestId(`aiact-status-${ID}`)).toHaveTextContent('Waiting for your approval');
  });

  it('approve & execute runs it, then Undo inside the window undoes it', async () => {
    const u = await openActions();
    await u.click(await screen.findByTestId(`aiact-approve-${ID}`));
    await waitFor(() => expect(screen.getByTestId(`aiact-status-${ID}`)).toHaveTextContent('Executed'));
    expect(screen.getByTestId(`aiact-undo-window-${ID}`)).toHaveTextContent(/Undo within/);
    await u.click(screen.getByTestId(`aiact-undo-${ID}`));
    await waitFor(() => expect(screen.getByTestId(`aiact-status-${ID}`)).toHaveTextContent('Undone'));
  });

  it('reject takes an optional reason and closes the proposal', async () => {
    const u = await openActions();
    await u.type(await screen.findByTestId(`aiact-reject-reason-${ID}`), 'Not now');
    await u.click(screen.getByTestId(`aiact-reject-${ID}`));
    await waitFor(() => expect(screen.getByTestId(`aiact-status-${ID}`)).toHaveTextContent('Rejected'));
  });

  it('proposal-only Impact Evaluation (170-172) has no Approve & Execute', async () => {
    await openActions();
    const id2 = '00000000-0000-4000-8000-0000000000a2';
    const card = await screen.findByTestId(`aiact-card-${id2}`);
    expect(card).toHaveTextContent('Impact Evaluation');
    expect(screen.getByTestId(`aiact-proposal-only-${id2}`)).toHaveTextContent('Proposal only');
    expect(screen.getByTestId(`aiact-proposal-only-note-${id2}`)).toHaveTextContent('can_execute=false');
    expect(screen.queryByTestId(`aiact-approve-${id2}`)).not.toBeInTheDocument();
    expect(screen.getByTestId(`aiact-reject-${id2}`)).toBeEnabled();
  });

  it('renders in Arabic RTL with the same card', async () => {
    await openActions('ar');
    expect(await screen.findByTestId(`aiact-approve-${ID}`)).toHaveTextContent('موافقة وتنفيذ');
    expect(screen.getByTestId(`aiact-risk-${ID}`)).toHaveTextContent('مخاطر منخفضة');
    expect(document.documentElement.dir).toBe('rtl');
  });
});

describe('AI Actions Log', () => {
  it('lists acting user, approver, mode, capability, project, before/after, status and undo status', async () => {
    const u = await openActions();
    await u.click(await screen.findByTestId('aiact-sub-log'));
    const row = await screen.findByTestId('aiact-log-row-00000000-0000-4000-8000-0000000000c1');
    expect(row).toHaveTextContent('mock-user');
    expect(row).toHaveTextContent('Confirm before executing');
    expect(row).toHaveTextContent('ticket.classify');
    expect(row).toHaveTextContent('general -> rf');
    expect(row).toHaveTextContent('Executed');
    expect(row).toHaveTextContent('Available');
  });
});

describe('AI Actions Governance settings', () => {
  it('is off by default with TTL 24 and undo 60; auto is closed for medium capabilities', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    aiConfig().access = 'read_write';
    save();
    renderApp(<Routes><Route path="/s" element={<AiSettings />} /></Routes>, { route: '/s' });
    const enabled = await screen.findByTestId('aiactset-enabled');
    expect(enabled).not.toBeChecked();
    expect(screen.getByTestId('aiactset-proposal-ttl')).toHaveValue(24);
    expect(screen.getByTestId('aiactset-undo-window')).toHaveValue(60);
    // Items 170-172: proposal-only rows are badged, auto closed, and
    // confirm/auto modes are never offered (ceiling is propose).
    for (const cap of ['change_control.impact_evaluation', 'change_control.risk_review', 'change_control.governance_memo']) {
      expect(screen.getByTestId(`aiactset-proposal-only-${cap}`)).toHaveTextContent('Proposal only');
      expect(screen.getByTestId(`aiactset-auto-${cap}`)).toBeDisabled();
    }
    await u.click(screen.getByTestId('aiactset-mode-change_control.impact_evaluation'));
    expect(document.querySelector('[role="option"][data-value="confirm"]')).toHaveAttribute('aria-disabled', 'true');
    expect(document.querySelector('[role="option"][data-value="auto"]')).toHaveAttribute('aria-disabled', 'true');
    expect(document.querySelector('[role="option"][data-value="propose"]')).not.toHaveAttribute('aria-disabled', 'true');
    await u.keyboard('{Escape}');
    expect(screen.getByTestId('aiactset-auto-ticket.classify')).toBeEnabled();
    expect(screen.getByTestId('aiactset-auto-task.create_draft')).toBeDisabled();
    await u.click(screen.getByTestId('aiactset-mode-task.create_draft'));
    const auto = document.querySelector('[role="option"][data-value="auto"]');
    expect(auto).toHaveAttribute('aria-disabled', 'true');
    await u.keyboard('{Escape}');
    // enabling and saving still needs the audited reason, like every AI Settings block
    await u.click(enabled);
    await u.click(screen.getByTestId('aiactset-save'));
    const dialog = await screen.findByTestId('aiactset-dialog');
    await u.type(within(dialog).getByTestId('aiactset-dialog-reason'), 'Enable governed actions');
    await u.click(within(dialog).getByTestId('aiactset-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('aiactset-dialog')).not.toBeInTheDocument());
  });
});
