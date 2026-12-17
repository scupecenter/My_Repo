import { z } from 'zod';
import { Prisma } from '../generated/prisma/client';
import { loadSharp } from './thumbs';

/**
 * MB-02 photo stamp: the fields an in-app camera sends with a photo (site id, name, address, registered coordinates, device GPS, date and time, engineer, task).
 * They are stored as metadata (snag_photos.stamp_meta, document_files.stamp_meta) and drawn visibly on the image (burnStamp). The multipart field is `stamp`, a JSON object.
 */
const text = (n: number) => z.string().trim().max(n).optional();
const coord = (min: number, max: number) => z.number().min(min).max(max).nullable().optional();
const stampSchema = z
  .object({
    site_id: text(64), site_name: text(200), address: text(300),
    site_lat: coord(-90, 90), site_lon: coord(-180, 180), device_lat: coord(-90, 90), device_lon: coord(-180, 180),
    captured_at: z.string().trim().max(40).refine((v) => !Number.isNaN(Date.parse(v)), 'not a date').optional(),
    engineer: text(200), task: text(200),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined && x !== null && x !== ''), 'the stamp is empty');
export type Stamp = z.infer<typeof stampSchema>;

/** The `stamp` form field to a checked stamp; null when the field is absent. Problems come back as validation errors, never as a thrown 500. */
export function parseStamp(raw: unknown): { stamp: Stamp | null; errors: { path: string; code: string; message: string }[] } {
  if (raw === undefined || raw === null || raw === '') return { stamp: null, errors: [] };
  let v: unknown = raw;
  if (typeof raw === 'string') {
    try { v = JSON.parse(raw); } catch { return { stamp: null, errors: [{ path: '/stamp', code: 'invalid', message: 'The stamp is a JSON object.' }] }; }
  }
  const r = stampSchema.safeParse(v);
  if (!r.success) return { stamp: null, errors: r.error.issues.map((i) => ({ path: `/stamp${i.path.length ? '/' + i.path.join('/') : ''}`, code: 'invalid', message: i.message })) };
  return { stamp: r.data, errors: [] };
}

const xml = (s: string): string => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] as string);
const pt = (lat: number | null | undefined, lon: number | null | undefined): string | null => (typeof lat === 'number' && typeof lon === 'number' ? `${lat.toFixed(6)}, ${lon.toFixed(6)}` : null);

/** The lines drawn on the image, in a fixed order; empty fields are left out. */
export function stampLines(s: Stamp): string[] {
  const out: (string | null)[] = [
    [s.site_id, s.site_name].filter(Boolean).join('  '),
    s.address ?? null,
    pt(s.site_lat, s.site_lon) ? `Site ${pt(s.site_lat, s.site_lon)}` : null,
    pt(s.device_lat, s.device_lon) ? `GPS ${pt(s.device_lat, s.device_lon)}` : null,
    [s.captured_at ? new Date(s.captured_at).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : null, s.engineer].filter(Boolean).join('  '),
    s.task ?? null,
  ];
  return out.filter((x): x is string => !!x && x.trim() !== '');
}

/** The image with the stamp drawn on a dark band at its bottom edge (JPEG keeps its EXIF block; PNG stays PNG). Null when the image cannot be drawn on (other formats, no sharp): the metadata is stored all the same. */
export async function burnStamp(input: Buffer, mime: string, s: Stamp): Promise<Buffer | null> {
  const lines = stampLines(s);
  if (!lines.length || !['image/jpeg', 'image/png'].includes(mime)) return null;
  const sharp = await loadSharp();
  if (!sharp) return null;
  try {
    const meta = await sharp(input, { failOn: 'none', limitInputPixels: 100_000_000 }).metadata();
    const rot = (meta.orientation ?? 1) >= 5;
    const w = (rot ? meta.height : meta.width) ?? 0, h = (rot ? meta.width : meta.height) ?? 0;
    if (w < 200 || h < 120) return null;
    const fs = Math.max(12, Math.round(w / 48)), lh = Math.round(fs * 1.3), pad = Math.round(fs * 0.6);
    const bandH = Math.min(h, lines.length * lh + pad * 2);
    const text = lines.map((l, i) => `<text x="${pad}" y="${pad + fs + i * lh}" font-size="${fs}" fill="#ffffff" font-family="DejaVu Sans, Arial, sans-serif">${xml(l.slice(0, 140))}</text>`).join('');
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${bandH}"><rect width="${w}" height="${bandH}" fill="#000000" fill-opacity="0.62"/>${text}</svg>`);
    let img = sharp(input, { failOn: 'none', limitInputPixels: 100_000_000 }).rotate().composite([{ input: svg, top: h - bandH, left: 0 }]);
    img = mime === 'image/png' ? img.png() : img.keepExif().jpeg({ quality: 90 });
    return await img.toBuffer();
  } catch {
    return null;
  }
}

const NO_TASK = { taskId: null, fallback: null };

/** MB-04: the camera signature of a proof photo is the in-app camera flag together with a valid photo stamp (MB-02). A person can still fake it from a script: it keeps the web form out, not a determined insider. */
export function hasCameraSignature(inApp: unknown, stamp: Stamp | null): boolean {
  return (inApp === true || inApp === 'true') && stamp !== null;
}
export const CAMERA_SIGNATURE_DETAIL = 'Proof photos must be taken with the in-app camera. Open the mobile app and take the photo there.';
/**
 * The stamp the server trusts: the site fields and the engineer come from the database (the site by its code, the engineer from the signed-in person), never from the
 * client, so a device cannot forge them. The device GPS, the capture time and the task text stay as the client sent them. A client field that the database cannot fill
 * is dropped, not kept. The stamp is empty-safe: when the site is unknown to the database the site fields are left out.
 */
export async function serverStamp(
  tx: { $queryRaw: <T>(q: Prisma.Sql) => Promise<T> },
  stamp: Stamp,
  siteCode: string,
  task: { taskId: string | null; fallback: string | null } = NO_TASK,
): Promise<Stamp> {
  const rows = await tx.$queryRaw<{ site_code: string; name: string | null; address: string | null; lat: number | null; lon: number | null; engineer: string | null; task: string | null }[]>(Prisma.sql`
    SELECT si.site_code, si.name, si.address, si.latitude::float8 AS lat, si.longitude::float8 AS lon,
           (SELECT u.display_name FROM users u WHERE u.id = app_actor()) AS engineer,
           (SELECT td.code || ' ' || td.name_en FROM task_instances ti JOIN task_definitions td ON td.id = ti.task_def_id WHERE ti.id = ${task.taskId}::uuid) AS task
    FROM sites si WHERE si.site_code = ${siteCode}`);
  const r = rows[0];
  const out: Stamp = { ...stamp };
  for (const k of ['site_id', 'site_name', 'address', 'site_lat', 'site_lon', 'engineer', 'task'] as const) delete out[k];
  if (r) {
    out.site_id = r.site_code;
    if (r.name) out.site_name = r.name;
    if (r.address) out.address = r.address;
    if (r.lat !== null) out.site_lat = r.lat;
    if (r.lon !== null) out.site_lon = r.lon;
    if (r.engineer) out.engineer = r.engineer;
  }
  // the task comes from the database too: the task the snag blocks (or the document's task), else the snag title; never the client's text
  const t = r?.task ?? task.fallback;
  if (t) out.task = t;
  return out;
}
