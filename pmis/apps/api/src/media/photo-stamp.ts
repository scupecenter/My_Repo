import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';

// The Arabic site name needs an Arabic font. A bundled Noto Sans Arabic (apps/api/assets/fonts) is added to fontconfig before the first stamp is
// drawn, so the text is shaped and joined the same on every server. No folder, or no fontconfig file: the server's own fonts are used.
function useBundledFonts(): void {
  try {
    if (process.env.FONTCONFIG_FILE?.includes('pmis-stamp-fonts')) return;
    const dir = [resolve(__dirname, '../../assets/fonts'), resolve(process.cwd(), 'assets/fonts'), resolve(process.cwd(), 'apps/api/assets/fonts')].find((d) => existsSync(join(d, 'NotoSansArabic-Bold.ttf')));
    if (!dir) return;
    const cache = join(tmpdir(), 'pmis-stamp-fonts');
    mkdirSync(cache, { recursive: true });
    const conf = join(cache, 'fonts.conf');
    writeFileSync(conf, `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><include ignore_missing="yes">/etc/fonts/fonts.conf</include><dir>${dir}</dir><cachedir>${cache}</cachedir></fontconfig>`);
    process.env.FONTCONFIG_FILE = conf;
  } catch {
    /* the server's own fonts */
  }
}
useBundledFonts();

/**
 * The photo stamp (N-132, contract 0.15.2570): a few lines of text burned into a COPY of a photo at upload. Pure functions: the lines from the setting and
 * the facts of the upload, the SVG overlay (text only, no background box: a white fill with a thin dark outline so it reads on light and dark photos), and
 * the burn with sharp. The uploaded original is never touched; the caller stores the copy under its own key.
 */
export type StampCorner = 'top_left' | 'top_right' | 'bottom_left' | 'bottom_right';
export type StampLine = 'site_name' | 'site_name_ar' | 'site_code' | 'coordinates' | 'date_time' | 'gps_accuracy' | 'uploader' | 'task';
export interface StampCfg { enabled: boolean; corner: StampCorner; lines: StampLine[]; radius_m: number; outside_radius: 'warn' | 'block' }
export interface StampFacts {
  site_name: string | null; site_name_ar?: string | null; site_code: string | null; lat: number | null; lon: number | null; at: Date; accuracy_m: number | null; uploader: string | null; task: string | null;
}

const TZ = 'Africa/Tripoli';
/** "2026-12-02 16:08" in the workspace's time zone (Africa/Tripoli), the same zone the EXIF clock is read in. */
export function stampTime(d: Date): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const g = (t: string): string => p.find((x) => x.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')}`;
}

/** The text of each chosen line, in the chosen order. A line with no value (no coordinates, no accuracy) is left out, never printed empty. */
export function stampTexts(lines: StampLine[], f: StampFacts): string[] {
  const out: string[] = [];
  for (const l of lines) {
    let v: string | null = null;
    if (l === 'site_name') v = f.site_name;
    else if (l === 'site_name_ar') v = f.site_name_ar ?? null;
    else if (l === 'site_code') v = f.site_code;
    else if (l === 'coordinates') v = f.lat !== null && f.lon !== null ? `${f.lat.toFixed(6)}, ${f.lon.toFixed(6)}` : null;
    else if (l === 'date_time') v = stampTime(f.at);
    else if (l === 'gps_accuracy') v = f.accuracy_m !== null ? `GPS \u00B1${Math.round(f.accuracy_m)} m` : null;
    else if (l === 'uploader') v = f.uploader;
    else if (l === 'task') v = f.task;
    if (v !== null && v.trim() !== '') out.push(v.trim().slice(0, 80));
  }
  return out;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The overlay as an SVG the size of the image. Font size follows the short side so the text is the same share of any photo. */
export function stampSvg(texts: string[], corner: StampCorner, w: number, h: number): string {
  const size = Math.max(14, Math.round(Math.min(w, h) * 0.03));
  const pad = Math.round(size * 0.8), gap = Math.round(size * 1.25);
  const right = corner.endsWith('right'), top = corner.startsWith('top');
  const x = right ? w - pad : pad;
  const anchor = right ? 'end' : 'start';
  // lines stack away from the edge: from the top edge down, or from the bottom edge up (the first line is the one nearest the centre of the photo's edge block)
  const rows = texts.map((t, i) => {
    const y = top ? pad + size + i * gap : h - pad - (texts.length - 1 - i) * gap;
    return `<text x="${x}" y="${y}" text-anchor="${anchor}">${esc(t)}</text>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><g font-family="DejaVu Sans, Noto Sans Arabic, Arial, Helvetica, sans-serif" font-size="${size}" font-weight="700" fill="#ffffff" stroke="#000000" stroke-width="${(size / 8).toFixed(2)}" stroke-linejoin="round" paint-order="stroke">${rows}</g></svg>`;
}

/** The stamped copy of an image (JPEG stays JPEG, PNG stays PNG). The orientation of the original is applied first so the text is upright. Null when the bytes are not a readable image. */
export async function burnStamp(bytes: Buffer, mime: string, texts: string[], corner: StampCorner): Promise<{ buffer: Buffer; mime: string; ext: string } | null> {
  if (texts.length === 0) return null;
  try {
    const base = sharp(bytes, { failOn: 'none' }).rotate();
    const { data, info } = await base.clone().toBuffer({ resolveWithObject: true });
    const png = /png/i.test(mime);
    const img = sharp(data).composite([{ input: Buffer.from(stampSvg(texts, corner, info.width, info.height)), top: 0, left: 0 }]);
    const buffer = png ? await img.png().toBuffer() : await img.jpeg({ quality: 90 }).toBuffer();
    return { buffer, mime: png ? 'image/png' : 'image/jpeg', ext: png ? 'png' : 'jpg' };
  } catch {
    return null;
  }
}
