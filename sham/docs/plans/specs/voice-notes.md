# Voice notes on a site, a task or a snag

Status: built (draft PR), default OFF. Migration 2520, contract 0.15.2520, mirror `db/sql/2520_voice_notes.sql`.

## Rules (from the request)
- Off by default; one switch in Settings > Screens > Voice notes (setting `voice.config`).
- A short voice note recorded on a site, a task or a snag, stored on the existing encrypted object store through the same scan quarantine as every upload, and linked to the record.
- An optional transcript field, typed by a person. No outside service.
- Works on a phone: the recorder uses the browser microphone, with a file-input fallback that opens the phone recorder.
- Retention: nothing is removed automatically. A retention in days is optional; with it set, an administrator runs the removal.

## Data
Table `voice_notes` (exactly one of site_id, task_id, snag_id; foreign keys cascade). Region row-level security, no grant to the app role, all doors SECURITY DEFINER. The audio columns are immutable (trigger); only the transcript and the withdrawn flag change. Setting `voice.config`: enabled false, max_seconds 120, max_mb 10, retention_days null, transcript true.

## Doors
`GET/PUT /voice-notes/config`, `GET/POST /voice-notes`, `GET /voice-notes/:id/audio` (Range 206), `PUT /voice-notes/:id/transcript`, `POST /voice-notes/:id/withdraw`, `POST /admin/voice-notes/purge`.

## Decisions
- No new permission key. Read: sites or quality view in the region. Write: edit on the target. Withdraw: the author or admin.settings.
- Purge is an administrator run, refused while retention is empty, returns the storage keys to delete.
- The data reset of the sites part deletes notes with their site and their stored objects (plan row, cascaded list, stored-objects union patched).
- Transcript is manual only.
- Provider scope, default OFF: `voice.config` defaults to `enabled` false, `dictation_enabled` false, `commands_enabled` false, `tts_enabled` false and `provider` `browser` (not `external`). The browser `SpeechRecognition`/`webkitSpeechRecognition` path is therefore not invoked by default; it can run only after an administrator explicitly enables voice notes and dictation and the user starts push-to-talk, and any processing then is the browser vendor's. The `external` provider value is a stored setting only in this carrier: no code path here sends audio or transcripts to an external provider.

## Plan
1. Migration and mirror. 2. API module (sniff, scan-then-row, range streaming). 3. OpenAPI and schema.d.ts. 4. Web: recorder, list, settings page, embeds on site, task drawer and snag. 5. Tests and docs.

## Not run
Migration SQL on Postgres (CI is the first run), API tsc and integration tests, e2e, full web tsc.
