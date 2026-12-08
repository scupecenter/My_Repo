# Photo stamp: operations note (N-132)

- Turn it on in Settings > Documents > Media > Photo stamp. Default OFF. Saving needs a reason.
- The original photo is never changed. A stamped copy is a second object under `docs/`; a failed stamp never fails the upload (the original is kept and no copy is made).
- Block mode needs the in-app camera or a phone that sends a position; a gallery photo has none and is refused with `location_required`.
- Data reset: `media_geo` rows go with their files; the stamped objects are removed with the file's storage key set by the reset job only if listed there, so run the storage check after a reset.
