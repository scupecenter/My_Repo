import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { MyWork } from './MyWork';
import { SecurityLog } from './SecurityLog';
import { Dashboard } from './Dashboard';
import { TemplatesPage } from './Templates';
import { AuditLog } from './logs/AuditLog';
import { SystemLog } from './logs/SystemLog';
import { LibraryArchive } from './library/Archive';
import { LibraryMedia } from './library/Media';

/** E15 rollout gaps: the remaining lists and views print through the one engine (Print / Save as PDF), like the registers. */
describe('Print / Save as PDF rollout gaps', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  const prints = async (ui: React.ReactElement, route: string, testid: string, titlePart: string) => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderApp(<Routes><Route path={route} element={ui} /></Routes>, { route });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId(testid));
    expect(print).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-print-title]')?.textContent).toContain(titlePart);
  };

  it('My Work prints the list', async () => {
    await signIn('pm');
    await prints(<MyWork />, '/my-work', 'my-work-print', 'My Work');
  });

  it('the Audit Log prints the view with its filters', async () => {
    await signIn('pm');
    await prints(<AuditLog />, '/admin/logs/audit', 'audit-print', 'Audit');
  });

  it('the Security Log prints the view', async () => {
    await signIn('pm');
    await prints(<SecurityLog />, '/admin/security-log', 'seclog-print', 'Security');
  });

  it('the System Log prints the view', async () => {
    await signIn('pm');
    await prints(<SystemLog />, '/admin/logs/system', 'syslog-print', 'System');
  });

  it('the Dashboard prints through the engine (head, filters, orientation)', async () => {
    await signIn('pm');
    await prints(<Dashboard />, '/dashboard', 'dash-print', 'Dashboard');
  });

  it('Templates prints the list', async () => {
    await signIn('pm');
    await prints(<TemplatesPage />, '/templates', 'tpl-print', 'Templates');
  });

  it('the Library Archive prints the view', async () => {
    await signIn('pm');
    await prints(<LibraryArchive />, '/library/archive', 'lib-archive-print', 'Archive');
  });

  it('Library Media prints the view', async () => {
    await signIn('pm');
    await prints(<LibraryMedia />, '/library/media', 'media-print', 'Media');
  });
});
