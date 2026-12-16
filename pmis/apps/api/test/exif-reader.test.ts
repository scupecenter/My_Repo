import { describe, expect, it } from 'vitest';
import { exifWallToInstant, readExifDate } from '../src/documents/exif';
import { readExif } from '../src/media/exif-reader';
import { readMediaGeo, type GeoCfg } from '../src/common/geo';
import { jpegWithExif } from './doc-helpers';
import { exif, jpeg } from './geo-fixtures';

/** ENG-21: the shared EXIF reader answers the same as the two views that callers used before (date and geotag). */
const cfg: GeoCfg = { panorama: true, panorama_min_ratio: 2, panorama_min_width_px: 3000, drone_makes: ['DJI'] };

describe('readExif (shared EXIF reader)', () => {
  it('gives the capture date, the point, the camera and the size from one read', () => {
    const b = jpeg({ exif: exif({ make: 'Canon', lat: [32, 53, 2400, 'N'], lon: [13, 11, 1200, 'E'], alt: 21.5 }), w: 4000, h: 3000 });
    const f = readExif(b, 'image/jpeg', cfg);
    expect([f.source, f.make, f.width_px, f.height_px, f.alt_m]).toEqual(['exif', 'Canon', 4000, 3000, 21.5]);
    expect(f.capture_wall).toBeNull();
    expect(f.orientation).toBeNull();
    expect(f.gps_error_m).toBeNull();
  });
  it('reads DateTimeOriginal as a wall clock, and the views keep their old answers', () => {
    const b = jpegWithExif('2026:03:04 10:20:30');
    expect(readExif(b).capture_wall?.toISOString()).toBe('2026-03-04T10:20:30.000Z');
    expect(readExifDate(b)?.toISOString()).toBe('2026-03-04T10:20:30.000Z');
    expect(exifWallToInstant(readExif(b).capture_wall as Date).toISOString()).toBe('2026-03-04T08:20:30.000Z');
    expect(readExifDate(jpegWithExif('2026:13:45 99:99:99'))).toBeNull();
    const g = jpeg({ exif: exif({ make: 'DJI', lat: [32, 0, 0, 'N'], lon: [13, 0, 0, 'E'] }) });
    expect(readMediaGeo(g, 'image/jpeg', cfg)).toMatchObject({ media_kind: 'drone', source: 'exif' });
  });
  it('answers empty for bytes that are not an image', () => {
    expect(readExif(Buffer.from('plain text, not an image'), 'image/jpeg')).toMatchObject({ source: 'none', capture_wall: null });
    expect(readExif(Buffer.alloc(0)).source).toBe('none');
  });
});
