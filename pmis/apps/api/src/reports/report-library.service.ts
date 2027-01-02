import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parse, uuidSchema } from '../common/zod';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';
import { DoorService } from '../platform/db-door';
import { isValidFolderName, normalizeTagSlug, type LibraryFolderRow, type LibraryReport } from './report-library';

/**
 * C1-1 (migration 10260): report library organisation — folders and tags.
 * The database decides (report_* functions): who reads a folder, a tag or a report, who may manage the
 * library (action reports.manage_folders), and what is audited. The API only validates the shape of the
 * caller's input. A report is a saved view (saved_views.id); a report the caller may not read answers 404,
 * exactly like GET /saved-views/{id}.
 */
const reason = z.string().trim().min(3).max(1000);
const folderSchema = z.object({
  id: uuidSchema.optional(), parent_id: uuidSchema.nullable().optional(),
  name: z.string().trim().min(1).max(80), version: z.number().int().min(1).optional(), reason,
}).strict();
const tagSchema = z.object({ id: uuidSchema.optional(), name: z.string().trim().min(1).max(80), reason }).strict();
const mergeSchema = z.object({ keep_id: uuidSchema, drop_id: uuidSchema, reason }).strict();
const assignFolderSchema = z.object({ report_id: uuidSchema, folder_id: uuidSchema.nullable(), reason }).strict();
const assignTagsSchema = z.object({ report_id: uuidSchema, tag_ids: z.array(uuidSchema).max(50), reason }).strict();
const deleteSchema = z.object({ reason }).strict();

export interface LibraryDto {
  folders: LibraryFolderRow[];
  tags: { id: string; slug: string; name: string; report_count: number; row_version: number }[];
  reports: LibraryReport[];
}

@Injectable()
export class ReportLibraryService extends DoorService {
  constructor(db: DbService) {
    super(db);
  }


  /** The library in one call: folders, tags and the readable reports, with favourites merged in. */
  async library(q: Record<string, unknown>): Promise<LibraryDto> {
    const folderId = typeof q.folder_id === 'string' && q.folder_id !== '' ? q.folder_id : null;
    const tagId = typeof q.tag_id === 'string' && q.tag_id !== '' ? q.tag_id : null;
    const text = typeof q.q === 'string' ? q.q : null;
    if (folderId !== null && !uuidSchema.safeParse(folderId).success) throw problems.validation([{ path: '/folder_id', code: 'invalid' }]);
    if (tagId !== null && !uuidSchema.safeParse(tagId).success) throw problems.validation([{ path: '/tag_id', code: 'invalid' }]);
    if (text !== null && text.length > 200) throw problems.validation([{ path: '/q', code: 'invalid_length' }]);
    const [folders, tags, reports, pins] = await Promise.all([
      this.run<LibraryFolderRow[]>(Prisma.sql`SELECT report_folders_json() AS r`),
      this.run<LibraryDto['tags']>(Prisma.sql`SELECT report_tags_json() AS r`),
      this.run<{ reports: LibraryReport[] }>(Prisma.sql`SELECT report_library_json(${folderId}::uuid, ${tagId}::uuid, ${text}::text) AS r`),
      this.run<{ view_id: string }[]>(Prisma.sql`SELECT home_pins() AS r`),
    ]);
    const fav = new Set((pins ?? []).map((p) => p.view_id));
    const showCounts = await this.run<boolean>(Prisma.sql`SELECT public.settings_effective('reports.library.show_counts'::text, NULL, NULL, NULL) AS r`)
      .catch(() => true);
    return {
      folders: folders ?? [],
      tags: (tags ?? []).map((t) => ({ ...t, report_count: showCounts === false ? 0 : t.report_count })),
      reports: (reports?.reports ?? []).map((r) => ({ ...r, favourite: fav.has(r.id) })),
    };
  }

  /** Tag suggestions for one report, from the reports of the same screen. */
  async suggest(reportId: string): Promise<{ tags: { id: string; slug: string; name: string; used_by: number }[] }> {
    if (!uuidSchema.safeParse(reportId).success) throw problems.validation([{ path: '/report_id', code: 'invalid', message: 'report_id is a uuid.' }]);
    const enabled = await this.run<boolean>(Prisma.sql`SELECT public.settings_effective('reports.library.suggest_tags'::text, NULL, NULL, NULL) AS r`)
      .catch(() => true);
    if (enabled === false) return { tags: [] };
    const tags = await this.run<{ id: string; slug: string; name: string; used_by: number }[]>(Prisma.sql`SELECT report_tag_suggest(${reportId}::uuid) AS r`);
    return { tags: tags ?? [] };
  }

  async saveFolder(body: unknown): Promise<unknown> {
    const b = parse(folderSchema, body);
    if (!isValidFolderName(b.name)) throw problems.validation([{ path: '/name', code: 'invalid' }]);
    if (b.parent_id && b.id === b.parent_id) throw problems.validation([{ path: '/parent_id', code: 'invalid', message: 'A folder cannot be its own parent.' }]);
    return this.run(Prisma.sql`SELECT report_folder_save(${b.id ?? null}::uuid, ${b.parent_id ?? null}::uuid, ${b.name}::text, ${b.version ?? null}::int, ${b.reason}::text) AS r`);
  }

  async deleteFolder(id: string, body: unknown): Promise<unknown> {
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid' }]);
    const b = parse(deleteSchema, body);
    return this.run(Prisma.sql`SELECT report_folder_delete(${id}::uuid, ${b.reason}::text) AS r`);
  }

  async saveTag(body: unknown): Promise<unknown> {
    const b = parse(tagSchema, body);
    const slug = normalizeTagSlug(b.name);
    if (!slug) throw problems.validation([{ path: '/name', code: 'invalid', message: 'A tag needs a letter or a digit.' }]);
    return this.run(Prisma.sql`SELECT report_tag_save(${b.id ?? null}::uuid, ${b.name}::text, ${b.reason}::text) AS r`);
  }

  async mergeTags(body: unknown): Promise<unknown> {
    const b = parse(mergeSchema, body);
    return this.run(Prisma.sql`SELECT report_tag_merge(${b.keep_id}::uuid, ${b.drop_id}::uuid, ${b.reason}::text) AS r`);
  }

  async deleteTag(id: string, body: unknown): Promise<unknown> {
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid' }]);
    const b = parse(deleteSchema, body);
    return this.run(Prisma.sql`SELECT report_tag_delete(${id}::uuid, ${b.reason}::text) AS r`);
  }

  async assignFolder(body: unknown): Promise<unknown> {
    const b = parse(assignFolderSchema, body);
    return this.run(Prisma.sql`SELECT report_assign_folder(${b.report_id}::uuid, ${b.folder_id ?? null}::uuid, ${b.reason}::text) AS r`);
  }

  async assignTags(body: unknown): Promise<unknown> {
    const b = parse(assignTagsSchema, body);
    return this.run(Prisma.sql`SELECT report_assign_tags(${b.report_id}::uuid, ${b.tag_ids}::uuid[], ${b.reason}::text) AS r`);
  }
}
