# Per-photo QC review (Q-02)

## Goal
A reviewer accepts or rejects each photo inside a task photo slot. Off by default per placement.

## Switch
`photo_rules.review_required` on the placement (document type), edited in Settings > Documents > photo rules. Default off: nothing below applies and slot behaviour is unchanged.

## Model (migration 2600, additive)
- `document_files.qc_status` (`pending` | `accepted` | `rejected`, default `pending`), `qc_reason`, `qc_by`, `qc_at`. No new table.
- Slot review state is derived from its current photos: any rejected = rejected, all accepted = accepted, else pending.
- The slot status keeps using the existing statuses (`uploaded`, `in_review`, `approved`, `rejected`). A rejection goes through the existing `wf_reject` with this slot named, so the task returns to entry and only that slot reopens.
- Guard (`doc_files_guard`): an accepted photo cannot be superseded or withdrawn; a decision is final; content columns still never change.
- Rejected photos are never deleted. A rejected photo leaves the current set (`is_current` false, `withdrawn_at` null) and stays as a version with reason, reviewer and time, so the slot's count and max-files room are right for the replacement.
- DB door: trigger `task_instances_photo_gate` refuses a forward move (next level or final approval) while `doc_photo_qc_open(task) > 0`; the API check gives the friendly message. Switch off = 0 = no effect.
- Queue: `doc_photo_queue()` (definer) returns only slots in the caller's regions at a level the caller holds (System Admin sees all in region scope).

## Rules
- Decisions: `POST /tasks/{id}/slots/{slot}/photo-review` with `decisions[{file_id, decision, reason}]`. A reject needs a reason. The reviewer needs the rights of the current level (checked in the database with `wf_require_actor`).
- `can_upload` for a review-required photo slot: `missing` or `rejected` only (not `uploaded`).
- Re-upload goes into the same slot through the existing upload path.
- Review and approval are refused (409) while a review-required slot holds a current photo that is not accepted (`doc_photo_qc_open`).
- Notification `photo_rejected` to each rejected photo's uploader, link `/tasks/{task}?slot={slot}`.
- `photo_rejected` is a governed type in the notification catalogue (entry 26, recipients: the uploader; in-app on, email off by default).
- Queue: `GET /photo-qc/queue`, page `/photo-qc` (link on the Approvals page), thumbnails, per-photo accept/reject, 44px touch targets.
- `camera_only` is enforced on the server: an upload to such a placement must be an image sent with `capture_source=camera` (set by the camera button). A browser cannot prove the source cryptographically, so this blocks picked files, not a forged request.

## Not in scope
Register-record photo slots and Daily Plan / Status Update photo fields keep the existing behaviour. No new permission key.
