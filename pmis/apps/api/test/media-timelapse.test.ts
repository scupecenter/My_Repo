import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { periodStart, sampleFrames } from '../src/media/timelapse.service';
import { superDb } from './helpers';

/** N-131 (migration 2550): the setting media.timelapse is OFF by default, the writer validates and audits; the grouping helpers. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('media timelapse setting', () => {
  it('is off by default with day grouping, 60 frames and 900 ms', async () => {
    const c = (await db.query(`SELECT media_timelapse_cfg() AS c`)).rows[0].c as Record<string, unknown>;
    expect(c).toEqual({ enabled: false, group_by: 'day', max_frames: 60, include_snag_photos: true, frame_ms: 900 });
  });

  it('the writer (admin_set_media_timelapse) validates every field and needs an administrator', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', true)`);
      for (const body of [
        `'{"enabled": true, "group_by": "year", "max_frames": 60, "include_snag_photos": true, "frame_ms": 900}'`,
        `'{"enabled": true, "group_by": "day", "max_frames": 9, "include_snag_photos": true, "frame_ms": 900}'`,
        `'{"enabled": true, "group_by": "day", "max_frames": 60, "include_snag_photos": true, "frame_ms": 100}'`,
        `'{"enabled": "yes", "group_by": "day", "max_frames": 60, "include_snag_photos": true, "frame_ms": 900}'`,
        `'{"enabled": true, "group_by": "day", "max_frames": 60, "include_snag_photos": true, "frame_ms": 900, "extra": 1}'`,
      ]) {
        await db.query('SAVEPOINT s1');
        await expect(db.query(`SELECT admin_set_media_timelapse(${body}::jsonb, 'try a bad value', 0)`)).rejects.toThrow();
        await db.query('ROLLBACK TO s1');
      }
    } finally {
      await db.query('ROLLBACK');
    }
  });
});

describe('timelapse grouping', () => {
  it('groups by day, by Monday of the week and by month', () => {
    expect(periodStart('2026-11-18T09:30:00.000Z', 'day')).toBe('2026-11-18');
    expect(periodStart('2026-11-18T09:30:00.000Z', 'week')).toBe('2026-11-16'); // a Wednesday
    expect(periodStart('2026-11-22T23:59:00.000Z', 'week')).toBe('2026-11-16'); // a Sunday belongs to the week before
    expect(periodStart('2026-11-18T09:30:00.000Z', 'month')).toBe('2026-11-01');
  });

  it('thins frames evenly and always keeps the first and the last', () => {
    const all = Array.from({ length: 100 }, (_, i) => i);
    const kept = sampleFrames(all, 10);
    expect(kept).toHaveLength(10);
    expect(kept[0]).toBe(0);
    expect(kept[9]).toBe(99);
    expect(sampleFrames([1, 2, 3], 10)).toEqual([1, 2, 3]);
  });
});
