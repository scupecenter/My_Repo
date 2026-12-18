import { randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { makeSite } from './wf-helpers';

/** A stored video file (site, document type, slot, file) in region 5; returns the file id, which is the media_ref of a video comment (9182). */
export async function makeVideoFile(db: PgClient, uploadedBy: string, region = 5): Promise<string> {
  const u = randomUUID().slice(0, 8);
  const site = await makeSite(db, region);
  const dt = await db.query(`INSERT INTO document_types (code, name_en, updated_at) VALUES ($1, 'Video', now()) RETURNING id`, [`VID${u}`]);
  const slot = await db.query(`INSERT INTO document_slots (site_id, region_id, doc_type_id, status) VALUES ($1, $2, $3, 'uploaded') RETURNING id`, [site.id, region, dt.rows[0].id]);
  const file = await db.query(
    `INSERT INTO document_files (slot_id, file_group_id, original_name, stored_name, storage_key, mime_type, size_bytes, sha256, uploaded_by)
     VALUES ($1, gen_random_uuid(), 'site-walk.mp4', 'site-walk.mp4', $2, 'video/mp4', 10, 'x', $3) RETURNING id`,
    [slot.rows[0].id, `vid/${u}`, uploadedBy],
  );
  return file.rows[0].id as string;
}
