import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { AccessService } from '../access/access.service';
import { newObjectKey, StorageService } from '../documents/storage.service';
import { distanceM } from '../common/geo';
import { burnStamp, stampTexts, type StampCfg, type StampCorner, type StampLine } from '../common/photo-stamp';

/**
 * The photo stamp and the in-app camera record (N-132, contract 0.15.2570, migration 2570). Off by default. When on, an uploaded photo gets text burned into
 * a COPY (the corner, the lines and the radius are the setting media.photo_stamp, Settings > Documents > Media); the original is stored as uploaded and stays
 * the evidence. The device point, its accuracy and whether the photo came from the in-app camera are recorded on the photo's media_geo row. A photo taken outside
 * the radius of its site is flagged (warn) or refused (block). Nothing here changes a right: it reads the same site and file rows the upload already saw.
 */
const LINES = ['site_name', 'site_name_ar', 'site_code', 'coordinates', 'date_time', 'gps_accuracy', 'uploader', 'task'] as const;
const putBody = z.object({
  enabled: z.boolean(), corner: z.enum(['top_left', 'top_right', 'bottom_left', 'bottom_right']), lines: z.array(z.enum(LINES)).max(4),
  radius_m: z.number().int(), outside_radius: z.enum(['warn', 'block']), reason: z.string().trim().min(3).max(1000),
}).strict();

export interface StampSettings extends StampCfg {
  updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}
/** What the camera (or the form fields of an upload) says about where and when the photo was taken. */
export interface DeviceInfo { lat: number | null; lon: number | null; accuracy_m: number | null; at: Date | null; in_app: boolean }
export interface SiteFacts { site_name: string | null; site_name_ar?: string | null; site_code: string | null; site_lat: number | null; site_lon: number | null; task: string | null }
export interface StampCheck { cfg: StampCfg; distance_m: number | null; outside: boolean | null }

const num = (v: unknown, lo: number, hi: number): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
};

/** The device fields of an upload form: in_app_camera, device_lat, device_lon, device_accuracy_m, captured_at. A bad value reads as missing. */
export function parseDevice(body: Record<string, unknown> | undefined): DeviceInfo {
  const lat = num(body?.device_lat, -90, 90), lon = num(body?.device_lon, -180, 180);
  const ok = lat !== null && lon !== null && !(lat === 0 && lon === 0);
  const at = typeof body?.captured_at === 'string' && !Number.isNaN(Date.parse(body.captured_at)) ? new Date(body.captured_at) : null;
  return {
    lat: ok ? lat : null, lon: ok ? lon : null, accuracy_m: num(body?.device_accuracy_m, 0, 99999), at,
    in_app: body?.in_app_camera === true || body?.in_app_camera === 'true',
  };
}

@Injectable()
export class PhotoStampService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly storage: StorageService,
  ) {}

  async getSettings(): Promise<StampSettings> {
    return (await this.db.tx.$queryRaw<{ r: StampSettings }[]>(Prisma.sql`SELECT media_stamp_state() AS r`))[0]!.r;
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<StampSettings> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: StampSettings }[]>(Prisma.sql`SELECT admin_set_media_stamp(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`))[0]!.r;
  }

  /**
   * Before anything is stored: the distance from the device point to the site and, in block mode, the refusal. Off (the default): nothing is checked, and the
   * answer says so. A photo with no device point cannot be placed: in block mode it is refused (location_required); in warn mode it is kept and not flagged.
   */
  async check(device: DeviceInfo, site: SiteFacts): Promise<StampCheck> {
    const cfg = await this.getSettings();
    if (!cfg.enabled) return { cfg, distance_m: null, outside: null };
    const haveDevice = device.lat !== null && device.lon !== null;
    const haveSite = site.site_lat !== null && site.site_lon !== null;
    const distance = haveDevice && haveSite ? Math.round(distanceM(device.lat as number, device.lon as number, site.site_lat as number, site.site_lon as number)) : null;
    const outside = distance === null ? null : distance > cfg.radius_m;
    if (cfg.outside_radius === 'block' && haveSite) {
      if (!haveDevice) {
        const msg = 'This photo needs the location of the phone: allow location and take it again in the app camera.';
        throw new ProblemException(422, 'file_rejected', { detail: msg, extra: { reason: 'location_required' }, errors: [{ path: '/device_lat', code: 'location_required', message: msg }] });
      }
      if (outside === true) {
        const msg = `The photo was taken about ${distance} m from the site; the limit is ${cfg.radius_m} m.`;
        throw new ProblemException(422, 'file_rejected', { detail: msg, extra: { reason: 'outside_radius', distance_m: distance, radius_m: cfg.radius_m }, errors: [{ path: '/file', code: 'outside_radius', message: msg }] });
      }
    }
    return { cfg, distance_m: distance, outside };
  }

  /**
   * After the original is stored: the camera record and, when the stamp is on, the stamped copy. Never fails the upload: a problem leaves the original alone and
   * removes any copy it had stored.
   */
  async apply(kind: 'document_file' | 'snag_photo', id: string, bytes: Buffer, mime: string, device: DeviceInfo, site: SiteFacts, chk: StampCheck): Promise<void> {
    let copyKey: string | null = null;
    try {
      const meta: Record<string, unknown> = {
        lat: device.lat, lon: device.lon, accuracy_m: device.accuracy_m, in_app: device.in_app, distance_m: chk.distance_m, outside_radius: chk.outside,
      };
      if (chk.cfg.enabled && /^image\/(jpeg|png)$/i.test(mime)) {
        const texts = stampTexts(chk.cfg.lines as StampLine[], {
          site_name: site.site_name, site_name_ar: site.site_name_ar ?? null, site_code: site.site_code, lat: device.lat, lon: device.lon, at: device.at ?? new Date(), accuracy_m: device.accuracy_m,
          uploader: (await this.db.tx.$queryRaw<{ n: string | null }[]>(Prisma.sql`SELECT display_name AS n FROM users WHERE id = app_actor()`))[0]?.n ?? null, task: site.task,
        });
        const burned = await burnStamp(bytes, mime, texts, chk.cfg.corner as StampCorner);
        if (burned) {
          copyKey = newObjectKey('docs');
          await this.storage.store.put(copyKey, burned.buffer);
          Object.assign(meta, {
            stamped_storage_key: copyKey, stamped_sha256: createHash('sha256').update(burned.buffer).digest('hex'), stamped_size_bytes: burned.buffer.length, stamp_lines: chk.cfg.lines,
          });
        }
      }
      if (device.in_app || device.lat !== null || meta.stamped_storage_key !== undefined) {
        await this.db.tx.$executeRaw`SAVEPOINT stamp_put`;
        try {
          await this.db.tx.$executeRaw(Prisma.sql`SELECT media_stamp_put(${kind}::text, ${id}::uuid, ${JSON.stringify(meta)}::jsonb)`);
          await this.db.tx.$executeRaw`RELEASE SAVEPOINT stamp_put`;
        } catch (e) {
          await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT stamp_put`;
          throw e;
        }
      }
    } catch {
      if (copyKey) await this.storage.store.remove(copyKey).catch((err) => { console.warn('photo-stamp.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
    }
  }

  /** The stored stamped copy of a photo, when it has one the caller can see (media_geo row security follows the file). */
  async copyOf(kind: 'document_file' | 'snag_photo', id: string): Promise<{ key: string; sha256: string; size: number; mime: string } | null> {
    const col = kind === 'document_file' ? Prisma.sql`g.doc_file_id` : Prisma.sql`g.snag_photo_id`;
    const rows = await this.db.tx.$queryRaw<{ k: string; s: string; n: bigint; m: string }[]>(Prisma.sql`
      SELECT g.stamped_storage_key AS k, g.stamped_sha256 AS s, g.stamped_size_bytes AS n,
             CASE WHEN ${kind}::text = 'document_file' THEN (SELECT mime_type FROM document_files WHERE id = ${id}::uuid) ELSE (SELECT mime_type FROM snag_photos WHERE id = ${id}::uuid) END AS m
        FROM media_geo g WHERE ${col} = ${id}::uuid AND g.stamped_storage_key IS NOT NULL`);
    const r = rows[0];
    return r ? { key: r.k, sha256: r.s, size: Number(r.n), mime: /png/i.test(r.m ?? '') ? 'image/png' : 'image/jpeg' } : null;
  }
}
