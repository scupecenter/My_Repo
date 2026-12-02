import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { oneParam, type Query } from '../common/query';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { MediaService } from './media.service';

/**
 * N-131 Photo timelapse (contract 0.15.2550, migration 2550). A read-only view over the Media gallery: the frames are the gallery's own items of one site
 * (same visibility, same filters, same thumbnails), ordered by the day the photo was taken (the file's own date when it has one, else the upload time) and
 * grouped by day, week or month. One frame per group, the last photo of the group; `count` says how many photos the group holds. Nothing is stored.
 * The setting media.timelapse (Settings > Documents > Media) switches it on (OFF by default) and sets the grouping, the frame cap and the play speed.
 */
const putBody = z.object({
  enabled: z.boolean(), group_by: z.enum(['day', 'week', 'month']), max_frames: z.number().int(), include_snag_photos: z.boolean(), frame_ms: z.number().int(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export interface TimelapseSettings {
  enabled: boolean; group_by: 'day' | 'week' | 'month'; max_frames: number; include_snag_photos: boolean; frame_ms: number;
  updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

type Item = { uploaded_at: string | Date; mime_type: string; geo: { taken_at?: string | Date | null } | null; [k: string]: unknown };
const PAGES = 15; // 15 pages of 200 = at most 3000 photos of one site are looked at
const UUID = z.guid();
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const iso = (d: string | Date): string => (d instanceof Date ? d.toISOString() : new Date(d).toISOString());
const takenAt = (it: Item): string => iso(it.geo?.taken_at ?? it.uploaded_at);

/** The first day of the group a moment belongs to (UTC): the day, the Monday of its week, or the first of its month. */
export function periodStart(at: string, by: 'day' | 'week' | 'month'): string {
  const d = new Date(at);
  if (by === 'month') return `${at.slice(0, 7)}-01`;
  if (by === 'week') {
    const day = (d.getUTCDay() + 6) % 7; // Monday = 0
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
  }
  return at.slice(0, 10);
}

/** Keeps at most `max` frames: always the first and the last, the others spread evenly. */
export function sampleFrames<T>(frames: T[], max: number): T[] {
  if (frames.length <= max) return frames;
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(frames[Math.round((i * (frames.length - 1)) / (max - 1))]!);
  return out;
}

@Injectable()
export class TimelapseService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly media: MediaService,
  ) {}

  async getSettings(): Promise<TimelapseSettings> {
    return (await this.db.tx.$queryRaw<{ r: TimelapseSettings }[]>(Prisma.sql`SELECT media_timelapse_state() AS r`))[0]!.r;
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<TimelapseSettings> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: TimelapseSettings }[]>(Prisma.sql`SELECT admin_set_media_timelapse(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`))[0]!.r;
  }

  /** GET /media/timelapse?site_id=&uploaded_from=&uploaded_to= */
  async frames(q: Query) {
    const site = oneParam(q, 'site_id');
    if (site === undefined || !UUID.safeParse(site).success) throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'site_id is required (a uuid).' }]);
    const from = oneParam(q, 'uploaded_from'); const to = oneParam(q, 'uploaded_to');
    for (const [k, v] of [['uploaded_from', from], ['uploaded_to', to]] as const) {
      if (v !== undefined && !DATE.test(v)) throw problems.validation([{ path: `/${k}`, code: 'invalid', message: `${k} is a date (YYYY-MM-DD).` }]);
    }
    const cfg = await this.getSettings();
    const base = { enabled: cfg.enabled, group_by: cfg.group_by, max_frames: cfg.max_frames, frame_ms: cfg.frame_ms };
    if (!cfg.enabled) return { ...base, total_photos: 0, truncated: false, frames: [] };

    const all: Item[] = [];
    let cursor: string | undefined;
    let more = false;
    for (let i = 0; i < PAGES; i++) {
      const r = (await this.media.list({
        site_id: site, limit: '200', ...(from ? { uploaded_from: from } : {}), ...(to ? { uploaded_to: to } : {}),
        ...(cfg.include_snag_photos ? {} : { source: 'documents' }), ...(cursor ? { cursor } : {}),
      })) as { enabled: boolean; items: Item[]; page: { next_cursor: string | null } };
      if (!r.enabled) return { ...base, total_photos: 0, truncated: false, frames: [] }; // the gallery itself is off
      all.push(...r.items.filter((x) => x.mime_type.startsWith('image/')));
      cursor = r.page.next_cursor ?? undefined;
      if (!cursor) break;
      if (i === PAGES - 1) more = true;
    }
    all.sort((a, b) => takenAt(a).localeCompare(takenAt(b)));
    const groups = new Map<string, { last: Item; count: number }>();
    for (const it of all) {
      const key = periodStart(takenAt(it), cfg.group_by);
      const g = groups.get(key);
      groups.set(key, { last: it, count: (g?.count ?? 0) + 1 });
    }
    const frames = [...groups.entries()].map(([period, g]) => ({ period, taken_at: takenAt(g.last), count: g.count, item: g.last }));
    const kept = sampleFrames(frames, cfg.max_frames);
    return { ...base, total_photos: all.length, truncated: more || kept.length < frames.length, frames: kept };
  }
}
