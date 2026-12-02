# One EXIF reader (ENG-21)

Status: draft for review. Contract and schema: no change in this step (no endpoint, no table).

## Audit of the readers on main (read-only, 2026-12-02)
| Place | What it read | Now |
|---|---|---|
| `apps/api/src/documents/exif.ts` `readExifDate` | capture date (JPEG, TIFF, HEIC) | view over `readExif` |
| `apps/api/src/media/geo.ts` `readMediaGeo` | GPS point, altitude, GPS time, make, model, pixel size, panorama, drone | view over `readExif` |
| `documents.service.ts` `uploadInto` | capture date of a slot photo | calls `readExif` |
| `qc/snags.service.ts` `uploadPhoto` | capture date for the "before the snag" check | calls `readExif` |
| `media/geo.service.ts` `write` (upload and scan) | point, kind, capture date | one `readExif` call |
| `media/thumbs.ts` | orientation by sharp, strips EXIF | not a reader; unchanged |
| `web AnnotatePhoto.tsx` | writes a copy with no EXIF | unchanged (the server flags unknown date) |
| N-132 in-app camera (#1936) | no EXIF in a canvas JPEG; device point and time are sent as form fields | uses the same reader; device fields stay separate |
| timelapse | no code on main or on the open branches searched | will call `readExif` when built |

## Interface (for Pkg E and later code)
`apps/api/src/media/exif-reader.ts`
```ts
readExif(data: Buffer, mime?: string, cfg?: GeoCfg): ExifFacts
interface ExifFacts extends GeoMeta {   // lat, lon, alt_m, taken_at (GPS time), source, media_kind, make, model, width_px, height_px
  capture_wall: Date | null;   // DateTimeOriginal, then CreateDate, then DateTime, as the camera wall clock read as UTC
  orientation: number | null;  // 1..8
  gps_error_m: number | null;  // GPSHPositioningError
}
distanceM(aLat, aLon, bLat, bLon): number
```
Convert `capture_wall` with `exifWallToInstant(wall)` (documents/exif.ts, Africa/Tripoli). `readExifDate` and `readMediaGeo` stay as views with the same answers. Pure functions, never throw, an unreadable file gives an empty answer.

## Preservation check
The old and new readers were run side by side on 434 samples (JPEG with and without date, bad dates, PNG, HEIC, truncated and random bytes, GPS hemispheres, panorama, drone XMP, 400 fuzzed files). No difference in the date or the geotag answer.
