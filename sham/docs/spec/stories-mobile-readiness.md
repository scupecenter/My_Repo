# Stories: mobile readiness (design now, build later)

Source: owner-answers-2026-11-04.md, "Mobile app". These stories set API and data requirements for v1 so that the later mobile app needs no schema change.
Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Source: owner-answers-2026-11-04.md, "Mobile app". These stories set API and data requirements for v1 so that the later mobile app needs no schema change.

## MB-01 My tasks only
- **Given** a site engineer on the mobile client
  **When** they open the task list
  **Then** the API returns only the tasks assigned to them, either directly or through a claimed group task.

## MB-02 Photo stamp metadata
- **Given** a photo taken with the in-app camera
  **When** it is uploaded
  **Then** these fields are stored as metadata and drawn visibly on the image: site ID, name, address, registered coordinates, device GPS, date and time, engineer, and task.
- The v1 API accepts and stores these fields on upload.
- **Built (migration 7221):** the in-app camera sends the form field `stamp` (JSON: site_id, site_name, address, site_lat, site_lon, device_lat, device_lon, captured_at, engineer, task; checked by `media/photo-stamp.ts`, a bad stamp is a 422). It is stored with the photo (`snag_photos.stamp_meta`, new `document_files.stamp_meta`, plus `burned_in`) and drawn on a band at the bottom of JPEG and PNG images (EXIF kept; the capture date is read from the original bytes first). The stored and hashed file is the stamped one. Snag photos and document photo slots. If the image cannot be drawn on (other format, too large after drawing) the metadata is stored with `burned_in: false`. Field screen: the camera builds the stamp; the field outbox keeps it until sent.

## MB-03 Geofence flag
- **Given** a photo whose device GPS is more than 300 m from the site's registered coordinates (the distance is configurable)
  **When** it is uploaded
  **Then** it is accepted with the flag "outside geofence" for the reviewer.
- **Built (migration 7220), snag fix photos:** the upload writes `snag_photos.distance_m`, `geofence_result` (inside, outside, no_gps) and `geofence_radius_m`. The photo point is the device point of the in-app camera, else the GPS point inside the file. The radius is the setting `qc.geofence_radius_m` (default 300 m, 50 to 5000; Settings > Documents > Media > Photo proof; `geofence_radius_m` in `/settings/documents-qc`; a change needs a reason and is audited). A photo without a point, or a site without coordinates, is `no_gps`. The photo is never refused for distance; the snag list shows the chip "Outside geofence".

## MB-04 Proof tasks need the in-app camera
- **Given** a proof slot (MOS proof on B8, B9 and D5, and QC fix photos)
  **When** a file without the in-app camera signature is uploaded while the admin switch `qc.require_in_app_camera` is on (default false, meant to stay off until the mobile app is live)
  **Then** it is refused.
  **And** while the switch is off, the web upload is allowed.
  - ASSUMPTION: this admin setting and the web upload until go-live.

## MB-05 Offline capture
- **Given** a photo captured offline
  **When** the device syncs
  **Then** the original capture timestamp is kept.
  **And** the upload time is stored separately.
  **And** the EXIF rule (DL-06) uses the capture time.

## MB-06 Deferred features
- HSE incidents and clock-in are deferred to the mobile app. No v1 screens are built for them (owner-answers-2026-11-04.md).
