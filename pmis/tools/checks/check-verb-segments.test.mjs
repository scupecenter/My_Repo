import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BASELINE, CANDIDATE_VERBS, countSegments } from './check-verb-segments.mjs';

test('counts classified verb segments per route', () => {
  const src = `
    @Controller('things')
    export class ThingsController {
      @Post(':id/transition') a() {}
      @Post(':id/rollback') b() {}
      @Get() c() {}
    }`;
  const r = countSegments([src]);
  assert.equal(r.routes, 3);
  assert.equal(r.counts.transition, 1);
  assert.equal(r.counts.rollback, 1);
  assert.deepEqual(r.unclassified, {});
});

test('a candidate verb segment is reported unclassified', () => {
  const src = `
    @Controller('things')
    export class ThingsController {
      @Post(':id/abandon') a() {}
    }`;
  const r = countSegments([src]);
  assert.equal(r.unclassified.abandon, 1);
});

test('candidate verbs do not overlap the frozen baseline', () => {
  for (const verb of CANDIDATE_VERBS) assert.equal(BASELINE[verb], undefined, verb);
});
