-- MB-02 photo stamp: the stamp of the in-app camera (site id, name, address, registered coordinates, device GPS, date and time, engineer, task) is stored with the photo.
-- snag_photos.stamp_meta already exists and was never written; document_files gets the same column. Both are written at insert (a stored file never changes).
-- Additive: one nullable column, and the stored text of two existing functions is patched in place (anchored, safe to run twice).
ALTER TABLE document_files ADD COLUMN IF NOT EXISTS stamp_meta jsonb;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.qc_attach_photo(uuid, jsonb)'::regprocedure);
  IF position('stamp_meta' IN def) = 0 THEN
    IF position('evidence_status, evidence_note)' IN def) = 0
       OR position('''EXIF date in the future beyond the tolerance'' END)' IN def) = 0 THEN RAISE EXCEPTION 'qc_attach_photo: anchor not found'; END IF;
    def := replace(def, 'evidence_status, evidence_note)', 'evidence_status, evidence_note, stamp_meta)');
    def := replace(def, '''EXIF date in the future beyond the tolerance'' END)', '''EXIF date in the future beyond the tolerance'' END,' || chr(10) || '          CASE WHEN jsonb_typeof(p_meta -> ''stamp'') = ''object'' THEN p_meta -> ''stamp'' END)');
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.doc_attach_file(uuid, jsonb)'::regprocedure);
  IF position('stamp_meta' IN def) = 0 THEN
    IF position('unknown_capture_date)' IN def) = 0
       OR position('coalesce((p_file ->> ''unknown_capture_date'')::boolean, false))' IN def) = 0 THEN RAISE EXCEPTION 'doc_attach_file: anchor not found'; END IF;
    def := replace(def, 'unknown_capture_date)', 'unknown_capture_date, stamp_meta)');
    def := replace(def, 'coalesce((p_file ->> ''unknown_capture_date'')::boolean, false))', 'coalesce((p_file ->> ''unknown_capture_date'')::boolean, false),' || chr(10) || '          CASE WHEN jsonb_typeof(p_file -> ''stamp'') = ''object'' THEN p_file -> ''stamp'' END)');
    EXECUTE def;
  END IF;
END $$;
