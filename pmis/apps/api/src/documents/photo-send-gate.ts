import { Prisma } from '../generated/prisma/client';
import { photoGapsFromRows, type PhotoGapRow, type PhotoGap } from './photo-missing.rules';

export { photoGapLabels } from './photo-missing.rules';
export type { PhotoGap };

export async function blockingPhotoGaps(tx: Pick<Prisma.TransactionClient, '$queryRaw'>, taskId: string): Promise<PhotoGap[]> {
  const rows = await tx.$queryRaw<PhotoGapRow[]>(Prisma.sql`
    SELECT ds.id::text AS slot_id, dt.code AS doc_code, dt.name_en, dt.name_ar, ds.candidate_label, v.spec, dt.photo_rules AS dt_photo_rules,
      coalesce(t.historical_no_documents, false) AS historical, f.mime_type, f.is_current, f.superseded_by::text AS superseded_by, f.shot_type
    FROM document_slots ds
    JOIN task_instances t ON t.id = ds.task_id
    JOIN document_types dt ON dt.id = ds.doc_type_id AND dt.is_active
    LEFT JOIN document_type_versions v ON v.id = ds.doc_type_version_id
    LEFT JOIN document_files f ON f.slot_id = ds.id AND f.withdrawn_at IS NULL
    WHERE ds.task_id = ${taskId}::uuid AND ds.status::text <> 'not_required'`);
  return photoGapsFromRows(rows);
}

