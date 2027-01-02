# File protection item 6 — EXIF/GPS strip, CDR, isolated processing (2026-12-16)

- Every document, snag-photo and blank-form upload is sanitised before storage, in an isolated worker thread
  with hard limits (memory, wall clock, concurrency, input size, pixel count, archive entries/expansion):
  EXIF/GPS stripped and images re-encoded with orientation baked in (capture date and geotag are read from
  the original bytes into database metadata only), HEIC GPS/identity scrubbed in place, PDF CDR
  (JavaScript/OpenAction/AA/Launch/embedded files/RichMedia/external links neutralised length-preserving,
  XMP and Info metadata removed, dangerous compressed object streams refused), OOXML CDR (docProps,
  embeddings, ActiveX, macros, custom XML and external relationships removed), SVG metadata removed.
- Complete settings at `GET`/`PUT /settings/file-protection` (admin.settings, reason, If-Match, audited;
  migration 12241): every strip/CDR/isolation/retention knob, safest defaults on before the door is opened.
- A file that cannot be sanitised is refused 422 `file_rejected` with the sanitize reason code, unless an
  admin explicitly chose `on_sanitize_failure=keep_original`.
- Contract 0.15.12241. Tests: `test/file-sanitize.test.ts` (real JPEG/PDF/DOCX bytes through the worker).
