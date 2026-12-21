## FT-13: pinned annotations, door and grant proofs (migration 4266)

### Security
- The two new tables of 4266 (`media_annotations`, `annotation_rounds`) get an `app_grants.sql` line: the application role keeps SELECT and loses INSERT, UPDATE, DELETE and TRUNCATE. Pins and rounds are written only through the definer doors.
- `media_annotation_region` now refuses a session with no signed-in actor (it was granted to the application role with no proof in its body).
