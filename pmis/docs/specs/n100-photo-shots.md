# N-100 part 2: named shots of a photo document (migration 1611, contract 0.15.1611)

The follow-up of the blocking photo minimum (0.15.875): a photo document type can name the shots a photo set needs,
the uploader tags each photo with its shot, and the send gate can ask for every named shot.

## Rules (photo_rules of a document type)

- `shot_types` (existing list, at most 20 names of 60 characters): the shots the type names. Edited in
  Settings > Documents > Document types.
- `shots_required` (new, off by default): every named shot must have at least one current, not superseded image file
  tagged with it. Read with `blocks_send`: the send gate (`POST /tasks/{id}/submit`, the act-on-behalf submit and bulk
  submit) refuses with 422 `mandatory_slots_missing` and names the missing shots in `TaskDetail.missing_for_submit`.
  Without `blocks_send` nothing is blocked and the slot only informs (`shots_missing`). Without `shots_required` the
  count minimum (`min_count`) alone gates, exactly as before; a type may set both (the count and the shots each gate).
- A slot built from an earlier version of the type keeps the rules of its own version (`doc_slot_spec`), so turning the
  flag on never reaches existing slots. Tasks accepted under the historical-load waiver stay exempt.

## The tag (document_files.shot_type)

- One nullable text column on `document_files` (migration 1611, mirror `db/sql/1611_doc_photo_shots.sql`). Null = untagged.
- Set by `doc_set_file_shot(p_file, p_shot)` only: the caller must be the person who uploaded the version (the shape of
  `doc_mark_file`, 0555), the shot must be one of the `shot_types` of the slot's effective photo_rules (422
  `unknown_shot`; null clears the tag), audited as `document_file_shot` with before and after. `doc_attach_file` is
  unchanged: the service calls `doc_set_file_shot` right after the attach, the way it calls `doc_mark_file` for the
  signed / stamped markers.
- The multipart upload (`POST /tasks/{id}/slots/{slot_id}/files`, the register-record path and the Daily Plan / Status
  Update photo fields) takes the optional form field `shot_type`. The API validates it against the slot's named shots
  before any byte is stored (422 `unknown_shot`); the tag is optional and an upload without it is exactly as before.

## Reads

- `DocumentFile.shot_type`: the tag of one version (null = untagged). Shown as a chip on the file row.
- `DocumentSlot.photo_shots`: the shots the type names (null when none). The upload area of a photo slot offers them
  as an optional pick.
- `DocumentSlot.shots_missing`: the named shots no current photo is tagged with yet (null when the type does not ask).
  Shown on the slot like `photos_missing`; informs only.

## Non-goals

No new table, no automation, no grant, permission or visibility change; nothing is blocked unless the type opts in with
`blocks_send` and `shots_required`.
