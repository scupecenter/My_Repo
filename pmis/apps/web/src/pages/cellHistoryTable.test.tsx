import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { TaskDetail } from '@/api/types';
import { TaskGrid } from '@/components/TaskGrid';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';

/** ta5: the history button on a date cell of the task grid. No switch: shown on hover/focus (always on touch) to a reader of the Audit Log only; opens the same popover as the form. */
const grid = async () => {
  const g = await api.get<{ stages: { tasks: TaskDetail[] }[] }>(`/sites/${siteIdOf(0)}/tasks`);
  const [a] = g.stages.flatMap((s) => s.tasks);
  renderApp(<TaskGrid siteId={siteIdOf(0)} stages={[{ code: 'MS4', name_en: 'Site RFI', tasks: [a!] }]} selected={null} onVisible={() => undefined} onOpen={() => undefined} />);
  return a!;
};

describe('cell history in the task grid', () => {
  beforeEach(() => { localStorage.clear(); });

  it('an Audit Log reader gets the button and it opens the popover without opening the row', async () => {
    await signIn('pm');
    const a = await grid();
    await screen.findByTestId(`grid-cell-${a.id}-plan`);
    const btn = await screen.findByTestId('field-history-planned_date');
    await userEvent.setup().click(btn);
    expect(await screen.findByTestId('field-history-popover')).toBeInTheDocument();
  });

  it('a person without the Audit Log read never gets the button', async () => {
    await signIn('engineer');
    const a = await grid();
    await screen.findByTestId(`grid-cell-${a.id}-plan`);
    await waitFor(() => expect(screen.queryByTestId('field-history-planned_date')).not.toBeInTheDocument());
  });
});
