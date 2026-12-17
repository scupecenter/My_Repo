# Stories: mobile readiness (design now, build later)

Source: owner-answers-2026-11-04.md, "Mobile app". These stories set API and data requirements for v1 so that the later mobile app needs no schema change.
Status (checked against main 2026-12-04): a requirements or decisions record (rules, stories, questions, answers). It has no single piece of code to check; the code and the tests are the current truth.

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
- **Built (migration 7222):** the admin setting `qc.web_upload_allowed` (`web_upload_allowed` in `/settings/documents-qc`, default true = web upload allowed until go-live; Settings > Documents > Media > Photo proof; a change needs a reason and is audited). When it is false, a snag fix photo and a file of a camera-only photo slot (`photo_rules.camera_only`) are refused with 422 `file_rejected`, reason `camera_signature_required`, unless the upload carries the camera signature: the `in_app_camera` flag together with a valid `stamp` (MB-02). Limit: the signature is made by the client, so it keeps the web form out and does not stop someone who scripts the request.

## MB-05 Offline capture
- **Given** a photo captured offline
  **When** the device syncs
  **Then** the original capture timestamp is kept.
  **And** the upload time is stored separately.
  **And** the EXIF rule (DL-06) uses the capture time.

## MB-06 Deferred features
- HSE incidents and clock-in are deferred to the mobile app. No v1 screens are built for them (owner-answers-2026-11-04.md).
- **MB-04 audit note:** the server always writes the site fields and the engineer from the database (the client's values are dropped), and stores `received_at` (server time) beside the client's `captured_at`, so a late upload shows both. `qc.web_upload_allowed` is read through `calc_setting` with a default of true and saved only by `admin_save_documents_qc`; like `qc.geofence_radius_m` it is not a guarded settings key and needs no seed.
