import { describe, expect, it } from 'vitest';
import { levelSkill, type LevelTask } from '../src/capacity/capacity-levelling';

const W = ['2026-12-07', '2026-12-14', '2026-12-21'];
const t = (id: string, week: number, days: number, due: string | null): LevelTask => ({ task_id: id, site_id: 's', site_code: `S${id}`, task_code: 'c', week, days, planned_date: null, due_date: due });

describe('C-093 levelling', () => {
  it('moves the task with the most slack to the first week with room', () => {
    const m = levelSkill(10, W, [t('a', 0, 6, null), t('b', 0, 6, '2026-12-10'), t('c', 1, 8, null)]);
    expect(m).toEqual([expect.objectContaining({ task_id: 'a', from_week: 0, to_week: 2 })]);
  });
  it('never moves past the due date, and suggests nothing without capacity', () => {
    expect(levelSkill(10, W, [t('a', 0, 6, '2026-12-10'), t('b', 0, 6, '2026-12-10')])).toEqual([]);
    expect(levelSkill(0, W, [t('a', 0, 6, null)])).toEqual([]);
  });
});
