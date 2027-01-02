import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { dateAfter, daysFromToday } from '@/components/AssignTemplates';
import { renderApp, signIn, pickSelect, readSelectOptions } from '@/test/utils';
import { Assignments } from './Assignments';

describe('assignment templates (N-046)', () => {
  it('dates are stored relative: days from today, never a past date', () => {
    const now = new Date(2026, 10, 29);
    expect(daysFromToday('2026-12-09', now)).toBe(10);
    expect(daysFromToday('2026-11-01', now)).toBeNull();
    expect(daysFromToday('', now)).toBeNull();
    expect(dateAfter(10, now)).toBe('2026-12-09');
  });

  describe('in the Assign dialog', () => {
    beforeEach(async () => { await signIn('pm'); await api.post('/__mock/step-up'); });
    it('saves the choices as a template, then applies it after they changed', async () => {
      renderApp(<Assignments />);
      const u = userEvent.setup();
      const sel = await screen.findByTestId('assignments-role');
      await waitFor(async () => expect((await readSelectOptions(u, sel)).length).toBeGreaterThan(3));
      await pickSelect(u, sel, 3);
      await u.click(screen.getByTestId('assignments-assign'));
      const dlg = await screen.findByTestId('assign-dialog');
      await pickSelect(u, within(dlg).getByTestId('assign-level'), 'review');
      await u.type(within(dlg).getByTestId('assign-tpl-name'), 'Reviewer');
      await u.click(within(dlg).getByTestId('assign-tpl-save'));
      await waitFor(async () => expect((await readSelectOptions(u, within(dlg).getByTestId('assign-tpl-select'))).length).toBeGreaterThan(1));
      await pickSelect(u, within(dlg).getByTestId('assign-level'), 'view');
      await pickSelect(u, within(dlg).getByTestId('assign-tpl-select'), 1);
      await u.click(within(dlg).getByTestId('assign-tpl-apply'));
      expect(within(dlg).getByTestId('assign-level')).toHaveValue('review');
    });
  });
});
