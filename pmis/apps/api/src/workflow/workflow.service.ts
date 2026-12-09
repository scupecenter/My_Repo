import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { decodeCursor, decodeTypedCursor, encodeCursor, parseLimit } from '../common/cursor';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { blockingPhotoGaps, photoGapLabels } from '../documents/photo-send-gate';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { TS_TEXT, oneParam } from '../common/query';
import { DbService } from '../db/db.service';
import { setVia, viaSchema } from '../common/via';
import { resolveMentions } from '../common/mentions';
import { DocumentsService } from '../documents/documents.service';
import { assertListParents } from './list-parent';
import { TaskDetailDto, TaskDetailService } from './task-detail.service';
import { TaskViewService, UserRefDto } from './task-view.service';

export type TransitionAction = 'submit' | 'review' | 'approve';

export interface WfResult {
  step_ids: string[];
  skipped_levels: number[];
  unlocked_task_ids: string[];
  votes_missing?: number;
  returned_to_level?: number;
}

export interface TransitionResultDto extends WfResult {
  task: TaskDetailDto;
}

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), 'not a calendar date');
const noteSchema = z.object({ note: z.string().max(2000).optional(), via: viaSchema.optional() }).strict();
const startSchema = z.object({ actual_start: dateSchema.optional(), via: viaSchema.optional() }).strict();
const rejectSchema = z
  .object({
    note: z.string().max(2000).optional(),
    via: viaSchema.optional(),
    rejected_slots: z.array(z.object({ slot_id: z.guid(), reason: z.string().trim().min(1).max(500) }).strict()).max(100).optional(),
  })
  .strict();
const patchSchema = z
  .object({
    actual_start: dateSchema.nullable().optional(),
    actual_date: dateSchema.nullable().optional(),
    planned_date: dateSchema.nullable().optional(),
    values: z.record(z.string(), z.unknown()).optional(),
    custom: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'send at least one field');
/** B12b choice 3 (contract 0.2.5, POST /tasks/{task_id}/act-on-behalf). */
const actOnBehalfSchema = z
  .object({
    action: z.enum(['submit', 'review', 'approve', 'reject']),
    level: z.number().int().min(1),
    reason: z.string().trim().min(3).max(1000),
    note: z.string().max(2000).optional(),
  })
  .strict();
const commentSchema = z
  .object({
    body: z.string().trim().min(1).max(4000),
    mention_user_ids: z.array(z.guid()).max(20).optional(),
    /** N-062 (0833): the top level comment this one answers, and the field it is about */
    parent_id: z.guid().optional(),
    cell_key: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
const taskOptionsBody = z.object({ d6_start_from_te_mos: z.boolean(), comment_edit_minutes: z.number().int().min(0).max(1440), reason: z.string().trim().min(3).max(1000) }).strict();
const commentEditBody = z.object({ body: z.string().trim().min(1).max(4000) }).strict();
const threadSettingsBody = z.object({ enabled: z.boolean(), notify_parent_author: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict();

export interface CommentThreadSettingsDto {
  enabled: boolean;
  notify_parent_author: boolean;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

export interface TaskOptionsDto {
  d6_start_from_te_mos: boolean;
  comment_edit_minutes: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

export interface CommentReactionDto {
  emoji: string;
  count: number;
  mine: boolean;
}

export interface CommentDto {
  id: string;
  author: UserRefDto;
  body: string;
  is_rejection_note: boolean;
  mentions: UserRefDto[];
  reactions: CommentReactionDto[];
  resolved: { at: Date; by: UserRefDto } | null;
  /** N-062 (0833): the first comment of the thread this one answers, or null; and the field it is about, or null */
  parent_id: string | null;
  cell_key: string | null;
  created_at: Date;
  /** AUD-WF-07 (5157): when the author last changed the text inside the edit window, or null */
  edited_at: Date | null;
}

@Injectable()
export class WorkflowService {
  constructor(
    private readonly db: DbService,
    private readonly stepUp: StepUpService,
    private readonly detail: TaskDetailService,
    private readonly view: TaskViewService,
    private readonly documents: DocumentsService,
  ) {}

  /**
   * The database decides every transition. The call runs under a savepoint so that, after a refusal, the transaction is still usable
   * (the claimant of an `already_claimed` answer is looked up). A step-up the engine needs but the session lacks becomes 401 with the
   * right method.
   */
  private async call(auth: AuthContext, sql: Prisma.Sql): Promise<WfResult> {
    await this.db.tx.$executeRaw`SAVEPOINT wf_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: WfResult }[]>(sql);
      const r = rows[0]?.r;
      if (!r) throw new ProblemException(500, 'internal_error', {});
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT wf_call`;
      return r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT wf_call`;
      if (p.code === 'step_up_required') {
        throw new ProblemException(401, 'step_up_required', {
          detail: 'Confirm your password to continue.',
          step_up_method: auth.session.authMethod === 'local' ? 'password' : 'm365',
        });
      }
      if (p.code === 'already_claimed') {
        const id = (p.opts.extra?.claimed_by as { id?: string } | undefined)?.id;
        const ref = id ? (await this.view.userRefs([id])).get(id) : undefined;
        if (ref) throw new ProblemException(409, 'already_claimed', { ...p.opts, extra: { claimed_by: ref } });
      }
      throw p;
    }
  }

  private async result(auth: AuthContext, taskId: string, r: WfResult): Promise<TransitionResultDto> {
    const task = await this.detail.get(auth, taskId);
    const out: TransitionResultDto = { task, step_ids: r.step_ids ?? [], skipped_levels: r.skipped_levels ?? [], unlocked_task_ids: r.unlocked_task_ids ?? [] };
    if (r.votes_missing !== undefined) out.votes_missing = r.votes_missing;
    if (r.returned_to_level !== undefined) out.returned_to_level = r.returned_to_level;
    return out;
  }

  /** The task must be visible (404 / 403 module_forbidden) before anything else is asked of the caller. */
  private async visible(auth: AuthContext, taskId: string): Promise<void> {
    await this.detail.rowFor(auth, taskId);
  }

  /** submit / review / approve. `approve` always needs step-up; the other two only when the chain reaches final approval. */
  async transition(auth: AuthContext, taskId: string, action: TransitionAction, ifMatch: string | undefined, rawBody: unknown): Promise<TransitionResultDto> {
    const version = parseIfMatch(ifMatch);
    const body = parse(noteSchema, rawBody ?? {});
    await this.visible(auth, taskId);
    if (action === 'approve') await this.stepUp.require(auth);
    await setVia(this.db.tx, body.via);
    const r = await this.transitionRaw(auth, taskId, action, version, body.note ?? null);
    return this.result(auth, taskId, r);
  }

  /** N-100: a document type with the "blocking" photo option stops the send while its photo minimum is not met (off by default; historical tasks exempt). */
  private async requirePhotos(taskId: string): Promise<void> {
    const gaps = await blockingPhotoGaps(this.db.tx, taskId);
    if (gaps.length === 0) return;
    throw new ProblemException(422, 'mandatory_slots_missing', {
      detail: `Required photos are missing: ${photoGapLabels(gaps).join(', ')}.`,
      errors: gaps.map((g) => ({ path: `/slots/${g.doc_code}`, code: 'mandatory_slots_missing', message: `${g.doc_code}: ${g.missing} more photo(s) needed (minimum ${g.min_count}).` })),
    });
  }

  /** The database call alone (also used one by one by the bulk endpoint). */
  async transitionRaw(auth: AuthContext, taskId: string, action: TransitionAction, version: number | null, note: string | null): Promise<WfResult> {
    const stepOk = Boolean(await this.stepUp.validUntil(auth));
    // conditional documents that apply now are slots before the engine counts the missing ones; Q226: before a review or an approval the
    // "pending determination" flag of a rule is refreshed too (an approved Procurement order may have decided it since)
    await this.documents.syncTaskById(taskId);
    if (action === 'submit') await this.requirePhotos(taskId);
    const fn = action === 'submit' ? Prisma.sql`wf_submit` : action === 'review' ? Prisma.sql`wf_review` : Prisma.sql`wf_approve`;
    return this.call(auth, Prisma.sql`SELECT ${fn}(${taskId}::uuid, ${version}::int, ${note}::text, ${stepOk}::boolean) AS r`);
  }

  /**
   * B12b choice 3, migration 0140: a lead (the reassign grant for the task's region) or a System Admin performs the current level for the person it is on.
   * The database checks the lead right, the level and the state, then runs the engine's own transition (wf_complete / wf_reject) with the act-on-behalf
   * marker, so the grants per level, the self-skip chain, the self-approval flag (B5) and the step-up of a final approval apply unchanged. Steps and audit
   * rows carry on_behalf_of (the assignee). Nothing is reset (SLA start and version, stage progress, data, documents).
   */
  async actOnBehalf(auth: AuthContext, taskId: string, ifMatch: string | undefined, rawBody: unknown): Promise<TransitionResultDto> {
    const version = parseIfMatch(ifMatch);
    const body = parse(actOnBehalfSchema, rawBody ?? {});
    if (body.action === 'reject' && !(body.note ?? '').trim()) {
      throw new ProblemException(422, 'note_required', { detail: 'A rejection needs a note.', errors: [{ path: '/note', code: 'required', message: 'A note is required.' }] });
    }
    await this.visible(auth, taskId);
    if (body.action === 'approve') await this.stepUp.require(auth);
    const stepOk = Boolean(await this.stepUp.validUntil(auth));
    if (body.action !== 'reject') await this.documents.syncTaskById(taskId);
    if (body.action === 'submit') await this.requirePhotos(taskId);
    const r = await this.call(auth, Prisma.sql`SELECT ops_act_on_behalf(${taskId}::uuid, ${version}::int, ${body.action}::text, ${body.level}::int,
      ${body.reason}::text, ${body.note ?? null}::text, ${stepOk}::boolean) AS r`);
    return this.result(auth, taskId, r);
  }

  async start(auth: AuthContext, taskId: string, ifMatch: string | undefined, rawBody: unknown): Promise<TransitionResultDto> {
    const version = parseIfMatch(ifMatch);
    const body = parse(startSchema, rawBody ?? {});
    await this.visible(auth, taskId);
    await setVia(this.db.tx, body.via);
    const r = await this.call(auth, Prisma.sql`SELECT wf_start(${taskId}::uuid, ${version}::int, ${body.actual_start ?? null}::date) AS r`);
    return this.result(auth, taskId, r);
  }

  async reject(auth: AuthContext, taskId: string, ifMatch: string | undefined, rawBody: unknown): Promise<TransitionResultDto> {
    const version = parseIfMatch(ifMatch);
    const body = parse(rejectSchema, rawBody ?? {});
    if (!body.note || body.note.trim() === '') {
      throw new ProblemException(422, 'note_required', { detail: 'A rejection needs a note.', errors: [{ path: '/note', code: 'required', message: 'A note is required.' }] });
    }
    await this.visible(auth, taskId);
    await setVia(this.db.tx, body.via);
    const slots = JSON.stringify(body.rejected_slots ?? []);
    const r = await this.call(auth, Prisma.sql`SELECT wf_reject(${taskId}::uuid, ${version}::int, ${body.note}::text, ${slots}::jsonb) AS r`);
    return this.result(auth, taskId, r);
  }

  async claim(auth: AuthContext, taskId: string, ifMatch: string | undefined): Promise<TransitionResultDto> {
    const version = parseIfMatch(ifMatch);
    await this.visible(auth, taskId);
    const r = await this.call(auth, Prisma.sql`SELECT wf_claim(${taskId}::uuid, ${version}::int) AS r`);
    return this.result(auth, taskId, r);
  }

  async release(auth: AuthContext, taskId: string, ifMatch: string | undefined): Promise<TransitionResultDto> {
    const version = parseIfMatch(ifMatch);
    await this.visible(auth, taskId);
    const r = await this.call(auth, Prisma.sql`SELECT wf_release(${taskId}::uuid, ${version}::int) AS r`);
    return this.result(auth, taskId, r);
  }

  async saveEntry(auth: AuthContext, taskId: string, ifMatch: string | undefined, rawBody: unknown): Promise<TaskDetailDto> {
    const version = parseIfMatch(ifMatch);
    const body = parse(patchSchema, rawBody);
    if (body.custom && Object.keys(body.custom).length > 0) {
      throw problems.validation([{ path: '/custom', code: 'not_supported', message: 'Custom fields on tasks cannot be saved here yet.' }]);
    }
    await this.visible(auth, taskId);
    const { custom: _custom, ...patch } = body;
    void _custom;
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT wf_save_entry(${taskId}::uuid, ${version}::int, ${JSON.stringify(patch)}::jsonb)`);
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
    // after the save, so the rights, the state and the version are decided first; a refusal rolls the whole request back (the transaction of the request)
    await assertListParents(this.db, taskId, patch.values);
    return this.detail.get(auth, taskId);
  }

  // ------------------------------------------------------------------ history and comments
  async history(auth: AuthContext, taskId: string, q: Record<string, unknown>): Promise<{ items: unknown[]; page: { limit: number; next_cursor: string | null } }> {
    await this.visible(auth, taskId);
    const limit = parseLimit(oneParam(q, 'limit'));
    const cursor = decodeCursor(oneParam(q, 'cursor'), 2);
    const after = cursor ? Prisma.sql`AND (w.created_at, w.id) > (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)` : Prisma.empty;
    const rows = await this.db.tx.$queryRaw<
      {
        id: string; level: number; action: string; acted_by: string | null; on_behalf_of: string | null; note: string | null; before_state: string | null; after_state: string | null;
        self_approval: boolean; admin_override: boolean; stepup_verified: boolean; batch_row_id: string | null; previous_path: boolean; created_at: Date; ts: string;
      }[]
    >(Prisma.sql`
      SELECT w.id::text AS id, w.level, w.action::text AS action, w.acted_by::text AS acted_by, w.on_behalf_of::text AS on_behalf_of, w.note,
        w.before_state::text AS before_state, w.after_state::text AS after_state, w.self_approval, w.admin_override, w.stepup_verified,
        w.batch_row_id::text AS batch_row_id, w.created_at, ${Prisma.raw(TS_TEXT('w.created_at'))} AS ts,
        EXISTS (SELECT 1 FROM levels_conversions c WHERE c.entity_type = 'task' AND c.entity_id = w.task_id AND c.levels_before = 3
                AND w.level >= 2 AND w.created_at <= c.converted_at) AS previous_path
      FROM workflow_steps w WHERE w.task_id = ${taskId}::uuid ${after} ORDER BY w.created_at, w.id LIMIT ${limit + 1}`);
    const page = rows.slice(0, limit);
    const refs = await this.view.userRefs([...new Set(page.flatMap((r) => [r.acted_by, r.on_behalf_of]).filter((x): x is string => !!x))]);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => {
        const item: Record<string, unknown> = {
          id: r.id,
          level: r.level,
          action: r.action,
          note: r.note,
          self_approval: r.self_approval,
          admin_override: r.admin_override,
          stepup_verified: r.stepup_verified,
          batch_row_id: r.batch_row_id,
          previous_path: r.previous_path,
          created_at: r.created_at,
        };
        if (r.acted_by && refs.get(r.acted_by)) item.acted_by = refs.get(r.acted_by);
        if (r.on_behalf_of && refs.get(r.on_behalf_of)) {
          item.on_behalf_of = refs.get(r.on_behalf_of);
          item.on_behalf_kind = 'assignee'; // 0140: only "lead on behalf of the assignee" (B12b) writes on_behalf_of on a step
        }
        if (r.before_state) item.before_state = r.before_state;
        if (r.after_state) item.after_state = r.after_state;
        return item;
      }),
      page: { limit, next_cursor: rows.length > limit && last ? encodeCursor([last.ts, last.id]) : null },
    };
  }

  async commentDtos(
    rows: { id: string; author_id: string; body: string; is_rejection_note: boolean; created_at: Date; resolved_at?: Date | null; resolved_by?: string | null; parent_id?: string | null; cell_key?: string | null; edited_at?: Date | null }[],
    actorId?: string | null,
  ): Promise<CommentDto[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [mentions, reactions] = await Promise.all([
      this.db.tx.$queryRaw<{ comment_id: string; user_id: string }[]>(
        Prisma.sql`SELECT comment_id::text AS comment_id, user_id::text AS user_id FROM comment_mentions WHERE comment_id = ANY(${ids}::uuid[])`),
      this.db.tx.$queryRaw<{ comment_id: string; emoji: string; user_id: string }[]>(
        Prisma.sql`SELECT comment_id::text AS comment_id, emoji, user_id::text AS user_id FROM comment_reactions WHERE comment_id = ANY(${ids}::uuid[])`),
    ]);
    const refs = await this.view.userRefs([
      ...new Set([...rows.map((r) => r.author_id), ...mentions.map((m) => m.user_id), ...rows.map((r) => r.resolved_by).filter((x): x is string => !!x)]),
    ]);
    const unknown: UserRefDto = { id: '00000000-0000-0000-0000-000000000000', display_name: 'Unknown', employee_id: null };
    const me = actorId ?? null;
    return rows.map((r) => {
      const mine = reactions.filter((x) => x.comment_id === r.id);
      const byEmoji = new Map<string, { count: number; mine: boolean }>();
      for (const x of mine) {
        const cur = byEmoji.get(x.emoji) ?? { count: 0, mine: false };
        cur.count += 1;
        if (x.user_id === me) cur.mine = true;
        byEmoji.set(x.emoji, cur);
      }
      return {
        id: r.id,
        author: refs.get(r.author_id) ?? unknown,
        body: r.body,
        is_rejection_note: r.is_rejection_note,
        mentions: mentions.filter((m) => m.comment_id === r.id).map((m) => refs.get(m.user_id)).filter((x): x is UserRefDto => !!x),
        reactions: [...byEmoji.entries()].map(([emoji, v]) => ({ emoji, count: v.count, mine: v.mine })),
        resolved: r.resolved_at ? { at: r.resolved_at, by: (r.resolved_by && refs.get(r.resolved_by)) || unknown } : null,
        parent_id: r.parent_id ?? null,
        cell_key: r.cell_key ?? null,
        created_at: r.created_at,
        edited_at: r.edited_at ?? null,
      };
    });
  }

  async react(auth: AuthContext, commentId: string, emoji: string, on: boolean): Promise<void> {
    void auth;
    try {
      await this.db.tx.$executeRaw(
        on
          ? Prisma.sql`SELECT comment_react(${commentId}::uuid, ${emoji}::text)`
          : Prisma.sql`SELECT comment_unreact(${commentId}::uuid, ${emoji}::text)`);
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  async setResolved(auth: AuthContext, commentId: string, resolved: boolean): Promise<void> {
    void auth;
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT comment_set_resolved(${commentId}::uuid, ${resolved}::boolean)`);
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  async comments(auth: AuthContext, taskId: string, q: Record<string, unknown>): Promise<{ items: CommentDto[]; page: { limit: number; next_cursor: string | null } }> {
    await this.visible(auth, taskId);
    const limit = parseLimit(oneParam(q, 'limit'));
    const cursor = decodeTypedCursor(oneParam(q, 'cursor'), ['ts', 'uuid']);
    const after = cursor ? Prisma.sql`AND (c.created_at, c.id) > (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)` : Prisma.empty;
    const rows = await this.db.tx.$queryRaw<{ id: string; author_id: string; body: string; is_rejection_note: boolean; created_at: Date; resolved_at: Date | null; resolved_by: string | null; parent_id: string | null; cell_key: string | null; edited_at: Date | null; ts: string }[]>(Prisma.sql`
      SELECT c.id::text AS id, c.author_id::text AS author_id, c.body, c.is_rejection_note, c.created_at, c.resolved_at, c.resolved_by::text, c.parent_id::text, c.cell_key, c.edited_at, ${Prisma.raw(TS_TEXT('c.created_at'))} AS ts
      FROM comments c WHERE c.task_id = ${taskId}::uuid ${after} ORDER BY c.created_at, c.id LIMIT ${limit + 1}`);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return { items: await this.commentDtos(page, auth.user.id), page: { limit, next_cursor: rows.length > limit && last ? encodeCursor([last.ts, last.id]) : null } };
  }

  async addComment(auth: AuthContext, taskId: string, rawBody: unknown): Promise<CommentDto> {
    const body = parse(commentSchema, rawBody);
    await this.visible(auth, taskId);
    const mentions = await resolveMentions(this.db.tx, body.body, body.mention_user_ids);
    let id: string;
    try {
      const rows = await this.db.tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT wf_add_comment(${taskId}::uuid, ${body.body}::text, ${mentions}::uuid[])::text AS id`);
      id = rows[0]?.id ?? '';
      // N-062: a reply and/or a field; the same transaction, so a refused reply writes no comment
      if (body.parent_id || body.cell_key) {
        await this.db.tx.$executeRaw(Prisma.sql`SELECT comment_thread_attach(${id}::uuid, ${body.parent_id ?? null}::uuid, ${body.cell_key ?? null}::text)`);
      }
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
    const rows = await this.db.tx.$queryRaw<{ id: string; author_id: string; body: string; is_rejection_note: boolean; created_at: Date; resolved_at: Date | null; resolved_by: string | null; parent_id: string | null; cell_key: string | null; edited_at: Date | null }[]>(
      Prisma.sql`SELECT id::text AS id, author_id::text AS author_id, body, is_rejection_note, created_at, resolved_at, resolved_by::text, parent_id::text, cell_key, edited_at FROM comments WHERE id = ${id}::uuid`);
    const [dto] = await this.commentDtos(rows, auth.user.id);
    if (!dto) throw new ProblemException(500, 'internal_error', {});
    return dto;
  }

  /** N-062 (0833): Settings > Notifications > Comment threads. */
  async threadSettings(): Promise<CommentThreadSettingsDto> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: CommentThreadSettingsDto }[]>(Prisma.sql`SELECT comment_threads_state() AS r`);
      return rows[0]!.r;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  async setThreadSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<CommentThreadSettingsDto> {
    const b = parse(threadSettingsBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    try {
      const rows = await this.db.tx.$queryRaw<{ r: CommentThreadSettingsDto }[]>(
        Prisma.sql`SELECT admin_set_comment_threads(${b.enabled}::boolean, ${b.notify_parent_author}::boolean, ${b.reason}::text, ${etag}::int) AS r`);
      return rows[0]!.r;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  /** AUD-WF-03 and AUD-WF-07 (5157): Settings > Workflow > Task options. */
  async taskOptions(): Promise<TaskOptionsDto> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: TaskOptionsDto }[]>(Prisma.sql`SELECT task_options_state() AS r`);
      return rows[0]!.r;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  async setTaskOptions(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<TaskOptionsDto> {
    const b = parse(taskOptionsBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    try {
      const rows = await this.db.tx.$queryRaw<{ r: TaskOptionsDto }[]>(
        Prisma.sql`SELECT admin_set_task_options(${b.d6_start_from_te_mos}::boolean, ${b.comment_edit_minutes}::int, ${b.reason}::text, ${etag}::int) AS r`);
      return rows[0]!.r;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  /** AUD-WF-07 (5157): the author changes the text of a comment inside the window of the setting. */
  async editComment(auth: AuthContext, commentId: string, raw: unknown): Promise<CommentDto> {
    const b = parse(commentEditBody, raw);
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT comment_edit(${commentId}::uuid, ${b.body}::text)`);
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
    const rows = await this.db.tx.$queryRaw<{ id: string; author_id: string; body: string; is_rejection_note: boolean; created_at: Date; resolved_at: Date | null; resolved_by: string | null; parent_id: string | null; cell_key: string | null; edited_at: Date | null }[]>(
      Prisma.sql`SELECT id::text AS id, author_id::text AS author_id, body, is_rejection_note, created_at, resolved_at, resolved_by::text, parent_id::text, cell_key, edited_at FROM comments WHERE id = ${commentId}::uuid`);
    const [dto] = await this.commentDtos(rows, auth.user.id);
    if (!dto) throw new ProblemException(500, 'internal_error', {});
    return dto;
  }

  isUuid(v: string): boolean {
    return uuidSchema.safeParse(v).success;
  }
}
