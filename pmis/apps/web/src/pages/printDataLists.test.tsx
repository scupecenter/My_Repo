import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Delegation } from './Delegation';
import { Roles } from './Roles';
import { Workload } from './Workload';
import { AuditLog } from './logs/AuditLog';

/** R3-15: the data-list pages print the live list from the More menu, like registers (Print / Save as PDF from E15). */
describe('Print / Save as PDF on the data-list pages', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const cases: [string, string, ReactElement, string][] = [
    ['Workload', 'pm', <Workload />, '/workload'],
    ['Roles', 'pm', <Roles />, '/admin/roles'],
    ['Delegation', 'pm', <Delegation />, '/admin/delegation'],
    ['Audit log', 'pm', <AuditLog />, '/logs/audit'],
  ];
  for (const [name, user, el, route] of cases) {
    it(`${name} has Print in the More menu and prints`, async () => {
      await signIn(user as 'pm');
      const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
      renderApp(el, { route });
      const u = userEvent.setup();
      await u.click(await screen.findByTestId('more-menu'));
      await u.click(await screen.findByTestId('print-view'));
      expect(print).toHaveBeenCalledOnce();
    }, 30_000);
  }
});
