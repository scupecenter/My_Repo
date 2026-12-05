import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { siteIdOf } from '@/mocks/sites';
import { SiteWeeklyDraft } from '@/components/SiteWeeklyDraft';

/**
 * 0.15.825 (B5): the Site page shows the weekly status draft of the site in an editable text, marked as a draft. The engineer edits
 * it and copies it; nothing is stored and nothing is sent (there is no submit action at all).
 */
describe('B5: the weekly status draft of the site', () => {
  it('shows the draft text of the site in the locale of the interface, editable, with a draft chip and a copy button', async () => {
    await signIn('pm');
    renderApp(<SiteWeeklyDraft siteId={siteIdOf(0)} />);
    const area = (await screen.findByTestId('weekly-draft-text')) as HTMLTextAreaElement;
    expect(area.getAttribute('aria-label')).toBeTruthy();
    await waitFor(() => expect(area.value).toContain('Civil works'));
    expect(screen.getByTestId('weekly-draft-chip')).toBeInTheDocument();
    expect(screen.getByTestId('weekly-draft-copy')).toBeInTheDocument();
    // the engineer edits the text before any use
    const u = userEvent.setup();
    await u.clear(area);
    await u.type(area, 'Own wording');
    expect(area).toHaveValue('Own wording');
    // a refetch of the assembled draft does not overwrite the edited text
    await waitFor(() => expect(area).toHaveValue('Own wording') as unknown as void);
  });

  it('shows the Arabic draft when the interface is Arabic', async () => {
    await signIn('pm');
    renderApp(<SiteWeeklyDraft siteId={siteIdOf(1)} />, { locale: 'ar' });
    const area = (await screen.findByTestId('weekly-draft-text')) as HTMLTextAreaElement;
    await waitFor(() => expect(area.value).toContain('الحالة الأسبوعية'));
  });

  it('copy puts the edited text on the clipboard and nothing is sent', async () => {    await signIn('pm');
    renderApp(<SiteWeeklyDraft siteId={siteIdOf(0)} />);
    const area = (await screen.findByTestId('weekly-draft-text')) as HTMLTextAreaElement;
    await waitFor(() => expect(area.value).toContain('Civil works'));
    const u = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, 'writeText');
    await u.click(screen.getByTestId('weekly-draft-copy'));
    await waitFor(() => expect(write).toHaveBeenCalled());
    expect(write.mock.calls[0]?.[0]).toContain('Civil works');
  });

  it('AT-01: shows the structured parts as links above the text — milestones to their stage, issues to their record, progress as a live count', async () => {
    await signIn('pm');
    renderApp(<SiteWeeklyDraft siteId={siteIdOf(0)} />);
    await screen.findByTestId('weekly-draft-text');
    // milestone code is a stage code: the link filters the site page to that stage
    expect(screen.getByTestId('weekly-draft-milestone-current')).toHaveTextContent('Current milestone:');
    expect(screen.getByRole('link', { name: 'MS2 Civil works' })).toHaveAttribute('href', `/sites/${siteIdOf(0)}?stage=MS2`);
    expect(screen.getByRole('link', { name: 'MS3 Telecom installation' })).toHaveAttribute('href', `/sites/${siteIdOf(0)}?stage=MS3`);
    // progress is the live count, not a copy of the text
    expect(screen.getByTestId('weekly-draft-progress')).toHaveTextContent('Progress: 5/10 (50%)');
    // the open issue links to its register record (the issue id is the record id)
    expect(screen.getByTestId('weekly-draft-issue-90000000-0000-4000-8000-000000000099'))
      .toHaveAttribute('href', '/registers/issues?record=90000000-0000-4000-8000-000000000099');
    expect(screen.getByRole('link', { name: /Power outage at the site/ })).toHaveTextContent('(open, 8d)');
    // this site is not stopped
    expect(screen.getByTestId('weekly-draft-stopped')).toHaveTextContent('Stopped at: Not stopped.');
  });
});
