# Plan: per-photo QC review (Q-02)
1. Migration 2600 (columns, guard, three functions) mirrored byte-identical in prisma.
2. API: photo_rules.review_required in the library zod; DTO fields; can_upload tighten; decision and queue endpoints; approve gate; `photo_rejected` kind; camera_only enforcement.
3. Contract: new paths and fields, schema.d.ts regenerated.
4. Web: PhotoReview component, DocSlots integration, PhotoQc page and route, Settings switch, EN and AR strings.
5. Tests: PhotoReview component test. DB-backed API tests run in CI.
6. Follow-up: notification preference catalogue entry for `photo_rejected`; offline field sync sends `capture_source` for camera photos.
