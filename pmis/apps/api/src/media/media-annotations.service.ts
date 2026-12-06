import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

export type AnnotationStatus = 'open' | 'resolved' | 'approved';
export type AnnotationDecision = 'approve' | 'request_changes' | 'reject';

export interface AnnotationDto {
  id: string; media_kind: 'document_file' | 'snag_photo'; media_id: string; page_no: number;
  x: number; y: number; body: string; author_id: string | null; status: AnnotationStatus;
  task_id: string | null; checklist_item_id: string | null; round: number;
  region_id: number; created_at: string; resolved_at: string | null;
}

export interface AnnotationRoundDto {
  id: string; annotation_id: string; round: number; decision: AnnotationDecision;
  decided_by: string | null; note: string | null; decided_at: string;
}

const kindSchema = z.enum(['document_file', 'snag_photo']);
const addSchema = z.object({
  media_kind: kindSchema,
  media_id: uuidSchema,
  page_no: z.number().int().min(1).optional(),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  body: z.string().trim().min(1).max(2000),
  task_id: uuidSchema.nullable().optional(),
}).strict();
const decideSchema = z.object({
  decision: z.enum(['approve', 'request_changes', 'reject']),
  note: z.string().trim().max(1000).nullable().optional(),
}).strict();
const resolveSchema = z.object({ resolved: z.boolean() }).strict();
const linkTaskSchema = z.object({ task_id: uuidSchema }).strict();

interface Row {
  id: string; media_kind: 'document_file' | 'snag_photo'; media_id: string; page_no: number;
  x: number; y: number; body: string; author_id: string | null; status: AnnotationStatus;
  task_id: string | null; checklist_item_id: string | null; round: number;
  region_id: number; created_at: Date; resolved_at: Date | null;
}

interface RoundRow {
  id: string; annotation_id: string; round: number; decision: AnnotationDecision;
  decided_by: string | null; note: string | null; decided_at: Date;
}

/**
 * Image/PDF proofing (FT-13, contract 0.15.4266, migration 4266): pinned annotations on stored media that become
 * actionable subtasks, with approval rounds. Reading needs the Library view and the media's region in the caller's Sites
 * read scope; a pin linked to a task creates a checklist item on it. Video is not annotated (FT-44).
 */
@Injectable()
export class MediaAnnotationsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  private static dto(r: Row): AnnotationDto {
    // Dates arrive as Date objects from a row read and as strings from a jsonb function result.
    const at = (v: Date | string | null): string | null => (v === null || v === undefined ? null : new Date(v).toISOString());
    return {
      id: r.id, media_kind: r.media_kind, media_id: r.media_id, page_no: r.page_no,
      x: Number(r.x), y: Number(r.y), body: r.body, author_id: r.author_id, status: r.status,
      task_id: r.task_id, checklist_item_id: r.checklist_item_id, round: r.round,
      region_id: r.region_id, created_at: at(r.created_at) as string, resolved_at: at(r.resolved_at),
    };
  }

  private static roundDto(r: RoundRow): AnnotationRoundDto {
    return {
      id: r.id, annotation_id: r.annotation_id, round: r.round, decision: r.decision,
      decided_by: r.decided_by, note: r.note, decided_at: new Date(r.decided_at).toISOString(),
    };
  }

  private async regions(auth: AuthContext): Promise<number[] | null> {
    await this.access.requireModuleView(auth, 'library');
    return this.access.requireRegions('sites', 'view');
  }

  async list(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: AnnotationDto[] }> {
    const kind = parse(kindSchema, q.media_kind);
    const mediaId = parse(uuidSchema, q.media_id);
    const regions = await this.regions(auth);
    const rows = await this.db.tx.$queryRaw<Row[]>`
      SELECT * FROM public.media_annotations
      WHERE media_kind = ${kind}::text AND media_id = ${mediaId}::uuid
        AND (${regions === null ? Prisma.sql`true` : Prisma.sql`region_id = ANY(${regions}::int[])`})
      ORDER BY created_at, id`;
    return { items: rows.map(MediaAnnotationsService.dto) };
  }

  async get(auth: AuthContext, rawId: string): Promise<{ annotation: AnnotationDto; rounds: AnnotationRoundDto[] }> {
    const id = parse(uuidSchema, rawId);
    const regions = await this.regions(auth);
    const rows = await this.db.tx.$queryRaw<Row[]>`
      SELECT * FROM public.media_annotations WHERE id = ${id}::uuid
        AND (${regions === null ? Prisma.sql`true` : Prisma.sql`region_id = ANY(${regions}::int[])`})`;
    const row = rows[0];
    if (!row) throw problems.notFound('The annotation does not exist or is not visible to you.');
    const rounds = await this.db.tx.$queryRaw<RoundRow[]>`SELECT * FROM public.annotation_rounds WHERE annotation_id = ${id}::uuid ORDER BY round, decided_at`;
    return { annotation: MediaAnnotationsService.dto(row), rounds: rounds.map(MediaAnnotationsService.roundDto) };
  }

  async add(auth: AuthContext, raw: unknown): Promise<AnnotationDto> {
    await this.access.requireModuleView(auth, 'library');
    const b = parse(addSchema, raw);
    const saved = await this.run<Row>(Prisma.sql`SELECT public.media_annotation_add(${b.media_kind}::text, ${b.media_id}::uuid,
      ${b.page_no ?? 1}::integer, ${b.x}::numeric, ${b.y}::numeric, ${b.body}::text, ${b.task_id ?? null}::uuid) AS r`);
    return MediaAnnotationsService.dto(saved as unknown as Row);
  }

  async decide(auth: AuthContext, rawId: string, raw: unknown): Promise<AnnotationDto> {
    await this.access.requireModuleView(auth, 'library');
    const id = parse(uuidSchema, rawId);
    const b = parse(decideSchema, raw);
    const saved = await this.run<Row>(Prisma.sql`SELECT public.media_annotation_decide(${id}::uuid, ${b.decision}::text, ${b.note ?? null}::text) AS r`);
    return MediaAnnotationsService.dto(saved as unknown as Row);
  }

  async resolve(auth: AuthContext, rawId: string, raw: unknown): Promise<AnnotationDto> {
    await this.access.requireModuleView(auth, 'library');
    const id = parse(uuidSchema, rawId);
    const b = parse(resolveSchema, raw);
    const saved = await this.run<Row>(Prisma.sql`SELECT public.media_annotation_resolve(${id}::uuid, ${b.resolved}::boolean) AS r`);
    return MediaAnnotationsService.dto(saved as unknown as Row);
  }

  async linkTask(auth: AuthContext, rawId: string, raw: unknown): Promise<AnnotationDto> {
    await this.access.requireModuleView(auth, 'library');
    const id = parse(uuidSchema, rawId);
    const b = parse(linkTaskSchema, raw);
    const saved = await this.run<Row>(Prisma.sql`SELECT public.media_annotation_link_task(${id}::uuid, ${b.task_id}::uuid) AS r`);
    return MediaAnnotationsService.dto(saved as unknown as Row);
  }
}
