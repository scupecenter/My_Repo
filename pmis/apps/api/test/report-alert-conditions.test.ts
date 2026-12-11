import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
import {
  DEFAULT_CONDITION_SETTINGS,
  countLeaves,
  evaluateTree,
  migrateLegacyCondition,
  relativeChange,
  treeDepth,
  treeProblem,
  type ConditionGroup,
} from '../src/reports/report-alert-conditions.evaluate';

/**
 * Migration 10320 (C1-13): advanced alert conditions for report schedules.
 * The pure evaluator is covered without a database; the HTTP surface runs
 * against the test database like the alert-rules suite (advisory lock
 * 770320 serialises this file against the other report suites).
 */
describe('relativeChange', () => {
  it('is null without a previous value or on a zero previous value', () => {
    expect(relativeChange(12, null)).toBeNull();
    expect(relativeChange(12, undefined)).toBeNull();
    expect(relativeChange(12, 0)).toBeNull();
  });
  it('measures the percentage against the previous run', () => {
    expect(relativeChange(110, 100)).toBeCloseTo(10);
    expect(relativeChange(90, 100)).toBeCloseTo(-10);
    expect(relativeChange(5, -10)).toBeCloseTo(150);
  });
});

const relGroup = (op: 'relative_increase' | 'relative_decrease' | 'relative_either', value = 10): ConditionGroup => ({
  kind: 'group', op: 'and',
  children: [{ kind: 'condition', metric: 'value', op, value }],
});

describe('evaluateTree — relative change', () => {
  const s = { ...DEFAULT_CONDITION_SETTINGS };
  it('never fires on the first run (no previous value)', () => {
    expect(evaluateTree(relGroup('relative_increase'), 200, null, s).hit).toBe(false);
    expect(evaluateTree(relGroup('relative_either'), 50, null, s).hit).toBe(false);
  });
  it('fires on a rise past the threshold and not on a small rise', () => {
    expect(evaluateTree(relGroup('relative_increase'), 115, 100, s).hit).toBe(true);
    expect(evaluateTree(relGroup('relative_increase'), 105, 100, s).hit).toBe(false);
  });
  it('respects the direction: a fall does not fire an increase leaf', () => {
    expect(evaluateTree(relGroup('relative_increase'), 80, 100, s).hit).toBe(false);
    expect(evaluateTree(relGroup('relative_decrease'), 80, 100, s).hit).toBe(true);
  });
  it('either fires on a move in either direction', () => {
    expect(evaluateTree(relGroup('relative_either'), 85, 100, s).hit).toBe(true);
    expect(evaluateTree(relGroup('relative_either'), 115, 100, s).hit).toBe(true);
    expect(evaluateTree(relGroup('relative_either'), 102, 100, s).hit).toBe(false);
  });
  it('ignores tiny absolute values (min_absolute)', () => {
    const tiny = { ...s, min_absolute: 100 };
    expect(evaluateTree(relGroup('relative_increase', 10), 11, 10, tiny).hit).toBe(false);
    expect(evaluateTree(relGroup('relative_increase', 10), 220, 200, tiny).hit).toBe(true);
  });
});

describe('evaluateTree — multiple conditions', () => {
  const s = { ...DEFAULT_CONDITION_SETTINGS };
  const two: ConditionGroup = {
    kind: 'group', op: 'and',
    children: [
      { kind: 'condition', metric: 'value', op: 'gt', value: 100 },
      { kind: 'condition', metric: 'value', op: 'lt', value: 200 },
    ],
  };
  it('and needs every leaf, or needs one', () => {
    expect(evaluateTree(two, 150, null, s).hit).toBe(true);
    expect(evaluateTree(two, 250, null, s).hit).toBe(false);
    expect(evaluateTree({ ...two, op: 'or' }, 250, null, s).hit).toBe(true);
    expect(evaluateTree({ ...two, op: 'or' }, 50, null, s).hit).toBe(true);
  });
  it('names only the conditions that fired', () => {
    const r = evaluateTree(two, 250, null, s);
    expect(r.leaves.filter((l) => l.fired).map((l) => l.leaf.op)).toEqual(['gt']);
    expect(r.leaves.filter((l) => !l.fired).map((l) => l.leaf.op)).toEqual(['lt']);
  });
  it('evaluates nested groups (3 levels)', () => {
    const nested: ConditionGroup = {
      kind: 'group', op: 'or',
      children: [two, { kind: 'condition', metric: 'value', op: 'eq', value: 7 }],
    };
    expect(evaluateTree(nested, 7, null, s).hit).toBe(true);
    expect(evaluateTree(nested, 50, null, s).hit).toBe(false);
  });
});

describe('tree limits and legacy migration', () => {
  const s = { ...DEFAULT_CONDITION_SETTINGS };
  it('rejects more than 10 conditions and deeper than 3 levels', () => {
    const many: ConditionGroup = { kind: 'group', op: 'and', children: Array.from({ length: 11 }, () => ({ kind: 'condition', metric: 'value' as const, op: 'gt' as const, value: 1 })) };
    expect(countLeaves(many)).toBe(11);
    expect(treeProblem(many, s)).toMatch(/At most 10/);
    const deep: ConditionGroup = { kind: 'group', op: 'and', children: [{ kind: 'group', op: 'and', children: [{ kind: 'group', op: 'and', children: [{ kind: 'group', op: 'and', children: [{ kind: 'condition', metric: 'value', op: 'gt', value: 1 }] }] }] }] };
    expect(treeDepth(deep)).toBe(4);
    expect(treeProblem(deep, s)).toMatch(/at most 3/);
  });
  it('wraps a legacy single condition into a one-condition group', () => {
    expect(migrateLegacyCondition({ op: 'gt', value: 100 })).toEqual({
      kind: 'group', op: 'and',
      children: [{ kind: 'condition', metric: 'value', op: 'gt', value: 100 }],
    });
    expect(() => migrateLegacyCondition({ op: 'between', value: 1 })).toThrow();
  });
});

let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770320)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770320)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const PATH = '/reports/alert-conditions';
const SCHEDULE = 'c1-13-test-schedule';

describe('report alert conditions routes (10320)', () => {
  it('reads the settings defaults and tests a tree without saving', async () => {
    const cfg = await admin.api.call('get', `${PATH}/settings`);
    expect(cfg.status).toBe(200);
    expect(cfg.body.relative_threshold_pct).toBe(10);
    expect(cfg.body.max_conditions).toBe(10);
    const test = await admin.api.call('post', `${PATH}/test`, {
      body: { conditions: relGroup('relative_increase'), value: 115, previous_value: 100 },
    });
    expect(test.status).toBe(200);
    expect(test.body.hit).toBe(true);
    expect(test.body.pct_change).toBeCloseTo(15);
    expect(test.body.matched).toHaveLength(1);
    const first = await admin.api.call('post', `${PATH}/test`, {
      body: { conditions: relGroup('relative_increase'), value: 115 },
    });
    expect(first.body.hit).toBe(false);
  });

  it('saves a set, records the first run without a hit, then fires on the second run', async () => {
    const save = await admin.api.call('put', `${PATH}/${SCHEDULE}`, {
      body: {
        report_key: 'c1-13-test-report',
        conditions: { kind: 'group', op: 'and', children: [{ kind: 'condition', metric: 'value', op: 'gt', value: 100 }] },
        reason: 'C1-13 test: alert above 100.',
      },
    });
    expect(save.status).toBe(200);
    expect(save.body.schedule_id).toBe(SCHEDULE);
    const first = await admin.api.call('post', `${PATH}/${SCHEDULE}/run`, { body: { value: 150 } });
    expect(first.status).toBe(200);
    expect(first.body.hit).toBe(false);
    expect(first.body.first_run).toBe(true);
    const second = await admin.api.call('post', `${PATH}/${SCHEDULE}/run`, { body: { value: 150 } });
    expect(second.status).toBe(200);
    expect(second.body.hit).toBe(true);
    expect(second.body.previous_value).toBe(150);
    const got = await admin.api.call('get', `${PATH}/${SCHEDULE}`);
    expect(got.status).toBe(200);
    expect(got.body.last_hit).toBe(true);
    expect(got.body.hits).toHaveLength(1);
    expect(got.body.hits[0].value).toBe(150);
    const del = await admin.api.call('delete', `${PATH}/${SCHEDULE}`, { body: { reason: 'C1-13 test cleanup.' } });
    expect(del.status).toBe(200);
    const gone = await admin.api.call('get', `${PATH}/${SCHEDULE}`);
    expect(gone.status).toBe(404);
  });

  it('refuses a tree with more than 10 conditions', async () => {
    const res = await admin.api.call('put', `${PATH}/c1-13-too-many`, {
      body: {
        report_key: 'c1-13-test-report',
        conditions: { kind: 'group', op: 'and', children: Array.from({ length: 11 }, () => ({ kind: 'condition', metric: 'value', op: 'gt', value: 1 })) },
        reason: 'C1-13 test: too many conditions.',
      },
    });
    expect(res.status).toBe(422);
  });
});
