# ARCH46-24: upload and AI memory exhaustion

- Large uploads (documents, snag photos, message and chat files, company files,
  voice notes, blank forms) stream to a private temp file instead of memory.
  The `upload.max_mb` setting cap is enforced inside the multipart parser, so
  an oversize file is refused 413 while it streams; `upload.max_concurrent`
  (Settings > Security > Limits, default 4) refuses excess uploads 429. The
  temp file is removed when the handler finishes or fails. Type sniffing reads
  the head, hashing streams, and storage virus-scans and encrypts by streaming
  (`putUploadedFile`); a photo stamp is drawn only on images up to 64 MB,
  larger photos keep the stamp as metadata.
- One AI provider answer is capped on the wire by `ai.max_response_kb`
  (default 1024 KB): the streaming reader and the embeddings reader cancel and
  refuse past the cap instead of buffering.
- Migration 1581 gains the two limit keys; no new path, table or grant.
