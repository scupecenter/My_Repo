import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import type { GateCondition } from '@/api/types';
import { ConditionsEditor } from './Conditions';
import type { M, P } from './model';

const tasks = [{ task_code: 'T1', name_en: 'Survey' }, { task_code: 'T2', name_en: 'Design' }] as unknown as P[];
const milestones = [{ code: 'M1', name_en: 'Kick-off' }] as unknown as M[];

function Demo({ start }: { start: GateCondition[] }) {
  const [v, setV] = useState(start);
  return <><ConditionsEditor value={v} onChange={setV} prefix="g" tasks={tasks} milestones={milestones} permits={[]} /><output data-testid="out">{JSON.stringify(v)}</output></>;
}

describe('workflow conditions use the Chooser for task and milestone references (part 6)', () => {
  it('picks a task reference through the Chooser and keeps the test id and the stored value', async () => {
    const u = userEvent.setup();
    renderApp(<Demo start={[{ type: 'task', ref: 'T1' }]} />);
    const input = screen.getByTestId('g-cref-0');
    expect(input.tagName).toBe('INPUT');
    await u.click(input);
    await u.click(await screen.findByTestId('g-cref-0-opt-T2'));
    expect(screen.getByTestId('out').textContent).toContain('"ref":"T2"');
  });
  it('offers the milestones of the version for a milestone condition', async () => {
    const u = userEvent.setup();
    renderApp(<Demo start={[{ type: 'milestone', ref: '' }]} />);
    await u.click(screen.getByTestId('g-cref-0'));
    await u.click(await screen.findByTestId('g-cref-0-opt-M1'));
    expect(screen.getByTestId('out').textContent).toContain('"ref":"M1"');
  });
});
