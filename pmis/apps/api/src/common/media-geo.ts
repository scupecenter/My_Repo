import { Prisma } from '../generated/prisma/client';
import type { DbService } from '../db/db.service';
import { exifWallToInstant, readExifDate } from './exif';
import { readMediaGeo, type GeoCfg } from './geo';

export interface GeoSettings extends GeoCfg {
  enabled: boolean; max_distance_m: number; flag_missing: boolean;
  updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

export async function getMediaGeoSettings(db: DbService, job = false): Promise<GeoSettings> {
  // ML-06: the scheduled scan has no signed-in person; its own reader answers only inside the media_geo_scan job context (6202)
  if (job) return (await db.tx.$queryRaw<{ r: GeoSettings }[]>(Prisma.sql`SELECT media_geo_job_state() AS r`))[0]!.r;
  return (await db.tx.$queryRaw<{ r: GeoSettings }[]>(Prisma.sql`SELECT media_geo_state() AS r`))[0]!.r;
}

export async function writeMediaGeo(db: DbService, kind: 'document_file' | 'snag_photo', id: string, bytes: Buffer, mime: string, cfg: GeoSettings, device: { lat: number | null; lon: number | null } | null, job = false): Promise<boolean> {
  const m = readMediaGeo(bytes, mime, cfg);
  const wall = m.taken_at === null && m.source === 'exif' ? readExifDate(bytes) : null;
  const meta: Record<string, unknown> = { ...m, taken_at: m.taken_at ?? (wall ? exifWallToInstant(wall).toISOString() : null) };
  if (m.lat === null && device && device.lat !== null && device.lon !== null) { meta.lat = device.lat; meta.lon = device.lon; meta.source = 'device'; }
  await db.tx.$executeRaw`SAVEPOINT geo_put`;
  try {
    if (job) await db.tx.$executeRaw(Prisma.sql`SELECT media_geo_put_job(${kind}::text, ${id}::uuid, ${JSON.stringify(meta)}::jsonb)`);
    else await db.tx.$executeRaw(Prisma.sql`SELECT media_geo_put(${kind}::text, ${id}::uuid, ${JSON.stringify(meta)}::jsonb)`);
    await db.tx.$executeRaw`RELEASE SAVEPOINT geo_put`;
  } catch {
    await db.tx.$executeRaw`ROLLBACK TO SAVEPOINT geo_put`;
    return false;
  }
  return meta.lat !== null && meta.lat !== undefined;
}

/** After an upload: reads the file in hand and keeps its point. Never fails the upload (a scan problem leaves the file unscanned; the admin scan picks it up). */
export async function recordMediaGeo(db: DbService, kind: 'document_file' | 'snag_photo', id: string, bytes: Buffer, mime: string, device: { lat: number | null; lon: number | null } | null = null): Promise<void> {
  if (!/^image\/(jpeg|png|tiff)$/i.test(mime) && !(device && device.lat !== null)) return;
  try {
    const cfg = await getMediaGeoSettings(db);
    if (cfg.enabled) await writeMediaGeo(db, kind, id, bytes, mime, cfg, device);
  } catch {
    /* the file is stored; the scan can still read it later */
  }
}
