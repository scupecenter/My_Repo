import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { resetLinkTriggers } from '@/mocks/handlers.settings';
import { renderApp, signIn } from '@/test/utils';
import { LinkProposals } from '../LinkProposals';
import { SettingsRoutes } from './Settings';

/** 0.15.488 (migration 0629): link triggers propose, never write. */
describe('Link triggers (0.15.488)', () => {
  afterEach(resetLinkTriggers);
  it('adds a trigger that starts switched off, then shows the dry run without writing', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/triggers' });
    await screen.findByTestId('link-triggers');
    expect(screen.getByTestId('lt-empty')).toBeInTheDocument();
    await u.selectOptions(await screen.findByTestId('lt-link'), 'invoices.procurement_record_id');
    await u.selectOptions(screen.getByTestId('lt-src'), 'due_date');
    const dst = screen.getByTestId('lt-dst');
    expect(Array.from(dst.querySelectorAll('option')).map((o) => o.textContent)).not.toContain('stage (list)');
    await u.selectOptions(dst, 'delivery_date');
    expect(screen.getByTestId('lt-add')).toBeDisabled();
    await u.type(screen.getByTestId('lt-reason'), 'keep dates in step');
    await u.click(screen.getByTestId('lt-add'));
    const row = await screen.findByTestId(/^lt-row-/);
    const box = row.querySelector('[role="switch"]') as HTMLElement;
    expect(box).toHaveAttribute('aria-checked', 'false');
    await u.click(row.querySelector('[data-testid^="lt-preview-"]') as HTMLElement);
    expect(await screen.findByTestId(/^lt-preview-result-/)).toHaveTextContent('1');
  }, 30_000);

  it('adds a draft rule that starts switched off, then shows its dry run (Q7, 0.15.4922)', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/triggers' });
    await screen.findByTestId('link-triggers');
    await u.selectOptions(await screen.findByTestId('lr-link'), 'invoices.procurement_record_id');
    await u.selectOptions(screen.getByTestId('lr-from'), 'delivery_date');
    const to = screen.getByTestId('lr-to');
    expect(Array.from(to.querySelectorAll('option')).map((o) => o.textContent)).not.toContain('title (text)');
    expect(screen.getByTestId('lr-add')).toBeDisabled();
    await u.selectOptions(to, 'due_date');
    await u.type(screen.getByTestId('lr-reason'), 'open the follow-up draft');
    await u.click(screen.getByTestId('lr-add'));
    const row = (await screen.findByTestId(/^lt-draft-/)).closest('li') as HTMLElement;
    expect((row.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(false);
    await u.click(row.querySelector('[data-testid^="lt-preview-"]') as HTMLElement);
    expect(await screen.findByTestId(/^lt-preview-result-/)).toHaveTextContent('PO-001');
  }, 30_000);

  it('adds a draft rule on the event "linked record moves to a state" (Q6, 0.15.3906)', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/triggers' });
    await screen.findByTestId('link-triggers');
    await u.selectOptions(await screen.findByTestId('lr-link'), 'invoices.procurement_record_id');
    await u.selectOptions(screen.getByTestId('lr-event'), 'target_state_changed');
    await u.selectOptions(screen.getByTestId('lr-state'), 'in_approval');
    await u.type(screen.getByTestId('lr-reason'), 'follow the order into approval');
    expect(screen.getByTestId('lr-add')).toBeEnabled();
    expect(Array.from(screen.getByTestId('lr-state').querySelectorAll('option')).map((o) => o.getAttribute('value'))).toEqual(['entry', 'in_review', 'in_approval', 'voided']);
    await u.selectOptions(screen.getByTestId('lr-event'), 'approved');
    expect(screen.queryByTestId('lr-state')).toBeNull();
  }, 30_000);

  it('lists the open proposals and closes one by dismissing it', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/link-proposals" element={<LinkProposals />} /></Routes>, { route: '/link-proposals' });
    const first = await screen.findByTestId('lp-row-00000000-0000-4000-8000-00000000b001');
    expect(first).toHaveTextContent('PO-001');
    await u.click(screen.getByTestId('lp-dismiss-00000000-0000-4000-8000-00000000b001'));
    await waitFor(() => expect(screen.queryByTestId('lp-row-00000000-0000-4000-8000-00000000b001')).toBeNull());
    await u.click(screen.getByTestId('lp-apply-00000000-0000-4000-8000-00000000b002'));
    await waitFor(() => expect(screen.getByTestId('lp-empty')).toBeInTheDocument());
  }, 30_000);

  it('edits a draft rule: copy pairs, required attachment, and the switch keeps the rule settings (0.15.4102)', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/triggers' });
    await screen.findByTestId('link-triggers');
    await u.selectOptions(await screen.findByTestId('lr-link'), 'invoices.procurement_record_id');
    await u.selectOptions(screen.getByTestId('lr-from'), 'delivery_date');
    await u.selectOptions(screen.getByTestId('lr-to'), 'due_date');
    await u.click(screen.getByTestId('lr-map-add'));
    await u.selectOptions(screen.getByTestId('lr-from-1'), 'title');
    await u.selectOptions(screen.getByTestId('lr-to-1'), 'title');
    expect((screen.getByTestId('lr-notice') as HTMLInputElement).checked).toBe(false);
    await u.type(screen.getByTestId('lr-upload'), 'delivery_note');
    await u.type(screen.getByTestId('lr-reason'), 'copy the dates and titles');
    await u.click(screen.getByTestId('lr-add'));
    await waitFor(() => expect(screen.getAllByTestId(/^lt-draft-/).some((el) => el.textContent?.includes('delivery_note'))).toBe(true));
    const span = screen.getAllByTestId(/^lt-draft-/).find((el) => el.textContent?.includes('delivery_note')) as HTMLElement;
    const id = (span.getAttribute('data-testid') ?? '').replace('lt-draft-', '');
    expect(span.textContent).toContain('delivery_date\u2192due_date');
    expect(span.textContent).toContain('title\u2192title');

    // Edit: the form fills from the rule, the link stays fixed, and saving keeps the settings.
    await u.click(screen.getByTestId(`lt-edit-${id}`));
    expect(screen.getByTestId('lr-heading')).toHaveFocus();
    expect(screen.getByTestId('lr-heading')).toHaveTextContent(/editing/i);
    expect(screen.getByTestId('lr-link')).toBeDisabled();
    expect((screen.getByTestId('lr-upload') as HTMLInputElement).value).toBe('delivery_note');
    expect(screen.getByTestId('lr-from-1')).toBeInTheDocument();
    await u.click(screen.getByTestId('lr-cancel'));
    expect((screen.getByTestId('lr-upload') as HTMLInputElement).value).toBe('');
    await u.click(screen.getByTestId(`lt-edit-${id}`));
    const cap = screen.getByTestId('lr-cap');
    await u.clear(cap);
    await u.type(cap, '5');
    await u.type(screen.getByTestId('lr-reason'), 'lower the daily cap');
    await u.click(screen.getByTestId('lr-add'));
    await waitFor(() => expect(screen.getByTestId(`lt-draft-${id}`).textContent).toContain('cap 5'));
    expect(screen.getByTestId(`lt-draft-${id}`).textContent).toContain('delivery_note');

    // The on/off switch keeps the rule's settings.
    vi.spyOn(window, 'prompt').mockReturnValue('switch it on');
    await u.click(screen.getByTestId(`lt-enabled-${id}`));
    await waitFor(() => expect((screen.getByTestId(`lt-enabled-${id}`) as HTMLInputElement).checked).toBe(true));
    expect(screen.getByTestId(`lt-draft-${id}`).textContent).toContain('delivery_note');
    expect(screen.getByTestId(`lt-draft-${id}`).textContent).toContain('cap 5');
  }, 30_000);

  it('rule form: pair and attachment errors are announced, edit moves focus to the form (keyboard)', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/triggers' });
    await screen.findByTestId('link-triggers');
    await u.selectOptions(await screen.findByTestId('lr-link'), 'invoices.procurement_record_id');
    expect(screen.queryByTestId('lr-map-error')).toBeNull();
    await u.selectOptions(screen.getByTestId('lr-from'), 'delivery_date');
    expect(screen.getByTestId('lr-map-error')).toHaveAttribute('role', 'status');
    expect(screen.getByTestId('lr-from')).toHaveAccessibleName(/1/);
    await u.type(screen.getByTestId('lr-upload'), 'bad name!');
    expect(screen.getByTestId('lr-upload')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByTestId('lr-upload')).toHaveAccessibleDescription(/letters, digits/i);
    expect(screen.getByTestId('lr-upload-error')).toHaveAttribute('role', 'alert');
  }, 30_000);

  it('has English and Arabic wording', () => {
    for (const k of ['title', 'intro', 'empty', 'dry_run', 'add', 'rule_title', 'rule_help', 'draft_kind', 'dry_draft', 'draft_kind_state', 'state_voided', 'rule_edit', 'rule_save', 'rule_cancel', 'rule_notice', 'rule_notice_tag', 'rule_upload', 'rule_upload_tag', 'rule_pair_add', 'rule_pair_remove']) {
      expect((en.linkTriggers as Record<string, string>)[k]).toBeTruthy();
      expect((ar.linkTriggers as Record<string, string>)[k]).toBeTruthy();
    }
    expect(ar.linkProposals.apply).toBeTruthy();
  });
});
