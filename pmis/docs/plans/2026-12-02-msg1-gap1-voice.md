# MSG-1 GAP-1: voice notes in Connect > Chat

Stacked on M1 (#1916, `m1-open-messaging`). No migration, no table, no key, no RLS.

## What it does
A microphone button in the message composer records a voice note in the browser (MediaRecorder) and attaches it through the existing M1 attachment path: upload, scan quarantine, claim on send, audited download. The attachment chip shows a microphone icon for a voice note.

## Settings (no new setting)
The button shows only when an audio type is on Settings > Connect > Messaging > allowed file types (webm, ogg, m4a, mp3 or wav) and the browser can record. Today's default list has none of them, so voice is OFF until an admin adds one. The size limit and the attachment count are the existing M1 settings. A recording stops by itself after 5 minutes.

## Content check
`apps/api/src/messages/voice.ts` decides the type from the bytes (Ogg, Wave, M4A, MP3; a WebM recording is already known to the shared check). Everything else still goes through the shared sniff, which refuses programs, scripts and archives. The messaging upload is the only caller, so the Documents module is not widened.

## Tests
API `voice-sniff.test.ts` (byte checks, refusals; run with the web runner here, CI runs it in the API job). Web `connectChat.test.tsx`: no button without an audio type; record, stop and attach shows the file chip.

## Not in this step
Playback inside the thread (the chip downloads the file, as every attachment does); transcription (not planned).

## CON-1 (FT-10): @-mentions (added 2026-12-07)
Typing "@" in a composer (reply or new message) suggests people from the messaging contacts and the thread's participants; a pick writes "@Display Name" as plain text. On reading, a known "@Display Name" is drawn as a chip; unknown names stay plain text. Client-side convention over the stored body: no migration, table, key, RLS or server change. Notifying the mentioned person is deliberately out of this step.
