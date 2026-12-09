import { describe, expect, it } from 'vitest';
import { flowCodes, flowPoints } from './dashboardBurn';

const row = (d: string, code: string, seq: number, applicable: number, done: number, ready: number, waiting: number) => ({ snapshot_date: d, code, seq, applicable, done, ready, waiting });
const items = [row('2026-12-02', 'MS2', 2, 10, 1, 4, 5), row('2026-12-02', 'MS1', 1, 12, 6, 3, 3), row('2026-12-09', 'MS1', 1, 12, 8, 2, 2), row('2026-12-09', 'MS2', 2, 11, 2, 4, 5)];

describe('milestone burn helpers (contract 0.15.9521)', () => {
  it('orders the milestone codes by their workflow position', () => {
    expect(flowCodes(items)).toEqual(['MS1', 'MS2']);
  });
  it('adds the milestones up per snapshot date, oldest first, or takes one milestone', () => {
    expect(flowPoints(items, '')).toEqual([
      { date: '2026-12-02', applicable: 22, done: 7, ready: 7, waiting: 8 },
      { date: '2026-12-09', applicable: 23, done: 10, ready: 6, waiting: 7 },
    ]);
    expect(flowPoints(items, 'MS2').map((p) => [p.date, p.applicable - p.done])).toEqual([['2026-12-02', 9], ['2026-12-09', 9]]);
  });
  it('gives no point for an empty list or an unknown milestone', () => {
    expect(flowPoints([], '')).toEqual([]);
    expect(flowPoints(items, 'MS9')).toEqual([]);
  });
});
