import { describe, expect, it } from 'vitest';
import { levelWbsSchedule, type LevelWbsNode, type LevelWbsPreview } from '../src/pmo-wbs/pmo-wbs-levelling';

const W = ['2026-12-07', '2026-12-14', '2026-12-21'];
const n = (id: string, week: number, days: number, finish: string | null): LevelWbsNode => ({ id, code: `N-${id}`, skill: 'carpentry', week, days, planned_finish: finish });
const preview = (nodes: LevelWbsNode[], capacity = 10): LevelWbsPreview => ({
  site_id: 's', site_code: 'S', horizon_weeks: 3, weeks: W,
  skills: [{ skill: 'carpentry', capacity_days: capacity }], nodes,
});

describe('PMO-06 levelling', () => {
  it('moves the node with the most slack to the first week with room', () => {
    const m = levelWbsSchedule(preview([n('a', 0, 6, null), n('b', 0, 6, '2026-12-10'), n('c', 1, 8, null)]));
    expect(m).toEqual([expect.objectContaining({ node_id: 'a', code: 'N-a', from_week: 0, to_week: 2, days: 6 })]);
  });
  it('never moves past the planned finish, and suggests nothing without capacity', () => {
    expect(levelWbsSchedule(preview([n('a', 0, 6, '2026-12-10'), n('b', 0, 6, '2026-12-10')]))).toEqual([]);
    expect(levelWbsSchedule(preview([n('a', 0, 6, null)], 0))).toEqual([]);
  });
  it('caps the moves at max_moves and ignores other skills', () => {
    const many = Array.from({ length: 5 }, (_, i) => n(`n${i}`, 0, 6, null));
    expect(levelWbsSchedule(preview(many, 20), 1)).toHaveLength(1);
    expect(levelWbsSchedule(preview(many, 20))).toHaveLength(2);
    const other: LevelWbsNode = { id: 'x', code: 'N-x', skill: 'welding', week: 0, days: 50, planned_finish: null };
    expect(levelWbsSchedule(preview([other]))).toEqual([]);
  });
});
