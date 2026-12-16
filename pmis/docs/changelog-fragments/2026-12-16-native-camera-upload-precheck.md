# Native camera wiring and one client-side upload check (file protection item 8)

- The Capacitor camera is now wired to the upload surfaces: Field, document slots and snag photos capture through `takePhotoFile()` on native (permission checked and requested first, source forced to the device camera, result returned as an uploadable File). Only that capture is marked `in_app_camera: true`; a web `<input capture>` photo no longer claims it, so `qc.require_in_app_camera` honestly requires the native app.
- Android gains `RECORD_AUDIO`, `READ_MEDIA_IMAGES` and `READ_MEDIA_VIDEO`; iOS gains `NSMicrophoneUsageDescription` and `NSPhotoLibraryUsageDescription` (only the Add variant existed).
- One client-side check before sending (`lib/uploadPrecheck.ts`: size, emptiness, format allowlist, camera files judged by MIME type) now serves document slots, snag photos and field photos with each surface's own limits. The server byte checks (magic bytes, virus scan) are unchanged.
