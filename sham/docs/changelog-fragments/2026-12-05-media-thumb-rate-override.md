## Media gallery thumbnail rate override (AH-1)

### Added
- A new field in Settings > Documents > Media > Thumbnails: "Thumbnails per minute" (from 0 to 2000). Value 0 means working with the global limit `media.thumbnails_per_minute` (Settings > Security > Limits), and a value from 1 to 2000 replaces it for this gallery only.
- One settings source: no new settings key and no second limiter. Only creating a new thumbnail counts; an already-created thumbnail is served without counting.

### Changed
- Migration 8073 widens the validation function `media_gallery_normalize` with the `rate_per_min` key (default 0 and lenient reading of previously stored values). Contract 0.15.8073.
