import { ExportAction } from '../security/export-lock';
import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { IdempotencyService } from '../common/idempotency.service';
import { ProblemException } from '../common/problem';
import { ApprovalsService } from './approvals.service';
import { MyDayService } from './my-day.service';
import { MyWorkService } from './my-work.service';
import { OverridesService } from './overrides.service';
import { TaskDetailDto, TaskDetailService } from './task-detail.service';
import { TransitionAction, TransitionResultDto, WorkflowService } from './workflow.service';
import { downloadHeaders } from '../documents/naming';


/** PM item 18: the reaction body is exactly `{emoji: "👍"}`; anything else is a plain 422 (the database re-checks the emoji list). */
function reactionEmoji(body: unknown): string {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.emoji !== 'string' || !b.emoji) throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/emoji', code: 'required', message: 'Name the emoji.' }] });
  return b.emoji;
}

@Controller()
export class TasksController {
  constructor(
    private readonly detail: TaskDetailService,
    private readonly workflow: WorkflowService,
    private readonly approvals: ApprovalsService,
    private readonly overrides: OverridesService,
    private readonly myWork: MyWorkService,
    private readonly myDay: MyDayService,
    private readonly idem: IdempotencyService,
  ) {}

  @Get('tasks/:id')
  async get(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response): Promise<TaskDetailDto> {
    const t = await this.detail.get(auth, id);
    res.setHeader('ETag', etagHeader(t.version));
    return t;
  }

  @Patch('tasks/:id')
  async patch(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TaskDetailDto> {
    const t = await this.workflow.saveEntry(auth, id, ifMatch, body);
    res.setHeader('ETag', etagHeader(t.version));
    return t;
  }

  private tag(res: Response, r: TransitionResultDto): TransitionResultDto {
    res.setHeader('ETag', etagHeader(r.task.version));
    return r;
  }

  /** Owner decision 2026-11-12 (2), migration 0088: an admin override of a task (edit_date): a System Admin, a reason and a step-up. */
  @Post('tasks/:id/overrides')
  @HttpCode(201)
  async createOverride(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response,
  ) {
    const o = await this.overrides.create(auth, id, ifMatch, body);
    const t = await this.detail.get(auth, id);
    res.setHeader('ETag', etagHeader(t.version));
    return o;
  }

  /** The revert of an admin override (a task date or a direct site edit). */
  @Post('overrides/:override_id/revert')
  @HttpCode(200)
  revertOverride(@Auth() auth: AuthContext, @Param('override_id') id: string, @Body() body: unknown) {
    return this.overrides.revert(auth, id, body);
  }

  @Post('tasks/:id/start')
  @HttpCode(200)
  async start(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TransitionResultDto> {
    return this.tag(res, await this.workflow.start(auth, id, ifMatch, body));
  }

  private async act(
    action: TransitionAction, auth: AuthContext, id: string, ifMatch: string | undefined, body: unknown, res: Response,
  ): Promise<TransitionResultDto> {
    return this.tag(res, await this.workflow.transition(auth, id, action, ifMatch, body));
  }

  @Post('tasks/:id/submit')
  @HttpCode(200)
  submit(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TransitionResultDto> {
    return this.act('submit', auth, id, ifMatch, body, res);
  }

  @Post('tasks/:id/review')
  @HttpCode(200)
  review(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TransitionResultDto> {
    return this.act('review', auth, id, ifMatch, body, res);
  }

  @Post('tasks/:id/approve')
  @HttpCode(200)
  approve(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TransitionResultDto> {
    return this.act('approve', auth, id, ifMatch, body, res);
  }

  @Post('tasks/:id/reject')
  @HttpCode(200)
  async reject(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TransitionResultDto> {
    return this.tag(res, await this.workflow.reject(auth, id, ifMatch, body));
  }

  @Post('tasks/:id/claim')
  @HttpCode(200)
  async claim(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response,
  ): Promise<TransitionResultDto> {
    return this.tag(res, await this.workflow.claim(auth, id, ifMatch));
  }

  @Post('tasks/:id/release')
  @HttpCode(200)
  async release(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response,
  ): Promise<TransitionResultDto> {
    return this.tag(res, await this.workflow.release(auth, id, ifMatch));
  }

  @Get('tasks/:id/history')
  history(@Auth() auth: AuthContext, @Param('id') id: string, @Query() q: Record<string, unknown>) {
    return this.workflow.history(auth, id, q);
  }

  // N-062 (0.15.833): the switch of replies and field comments (Settings > Notifications > Comment threads).
  @Get('settings/comment-threads')
  async threadSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.workflow.threadSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/comment-threads')
  async setThreadSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.workflow.setThreadSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('tasks/:id/comments')
  comments(@Auth() auth: AuthContext, @Param('id') id: string, @Query() q: Record<string, unknown>) {
    return this.workflow.comments(auth, id, q);
  }

  @Post('tasks/:id/comments')
  @HttpCode(201)
  addComment(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined) {
    // 1406 (idempotency audit): a queued note replayed after a lost answer is stored once.
    return this.idem.run(auth.user.id, `addTaskComment:${id}`, key, body ?? null, () => this.workflow.addComment(auth, id, body));
  }

  // PM item 18 (0.15.247): a 👍 reaction and a resolved flag on any comment the caller can read (task or register record).
  @Put('comments/:id/reactions')
  @HttpCode(204)
  async react(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    await this.workflow.react(auth, id, reactionEmoji(body), true);
  }

  @Delete('comments/:id/reactions')
  @HttpCode(204)
  async unreact(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    await this.workflow.react(auth, id, reactionEmoji(body), false);
  }

  @Put('comments/:id/resolved')
  @HttpCode(204)
  async resolveComment(@Auth() auth: AuthContext, @Param('id') id: string): Promise<void> {
    await this.workflow.setResolved(auth, id, true);
  }

  @Delete('comments/:id/resolved')
  @HttpCode(204)
  async unresolveComment(@Auth() auth: AuthContext, @Param('id') id: string): Promise<void> {
    await this.workflow.setResolved(auth, id, false);
  }

  // 0.15.736: sub-tasks under a task or a register record (`kind` is task or record; a record is named by its logical entity id).
  @Get('sub-tasks/:kind/:parentId')
  subTasks(@Auth() auth: AuthContext, @Param('kind') kind: string, @Param('parentId') parentId: string) {
    return this.workflow.subTasks(auth, kind, parentId);
  }

  @Post('sub-tasks/:kind/:parentId')
  @HttpCode(201)
  addSubTask(@Auth() auth: AuthContext, @Param('kind') kind: string, @Param('parentId') parentId: string, @Body() body: unknown) {
    return this.workflow.saveSubTask(auth, kind, parentId, undefined, undefined, body);
  }

  @Patch('sub-tasks/:kind/:parentId/:id')
  saveSubTask(
    @Auth() auth: AuthContext, @Param('kind') kind: string, @Param('parentId') parentId: string, @Param('id') id: string,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
  ) {
    return this.workflow.saveSubTask(auth, kind, parentId, id, ifMatch, body);
  }

  /** My Work (contract 0.2; built with F2, 0.15.30): the caller's open tasks in the buckets late, do_now and waiting. */
  /** 0.15.850 (N-076): the four counts of the "My day" strip on Home, with the caller's rights and region scope. */
  @Get('me/day')
  meDay(@Auth() auth: AuthContext) {
    return this.myDay.day(auth);
  }

  @Get('me/tasks')
  myTasks(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.myWork.list(auth, q);
  }

  /** My Work as an iCalendar file (contract 0.15.82). Needs the session like every other call: nothing public, no token link. */
  @ExportAction()
  @Get('me/tasks.ics')
  async myTasksIcs(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response): Promise<string> {
    const body = await this.myWork.ics(auth);
    downloadHeaders(res, { name: 'my-work.ics', contentType: 'text/calendar; charset=utf-8' });
    return body;
  }

  /**
   * The two numbers beside Approvals and My Work in the menu (N-002, N-024): one call instead of two list calls. Each number is the `counts.total` the matching
   * list already answers (same scope, same rights, nothing new); a number the caller may not read is null. No row is returned.
   */
  @Get('me/menu-counts')
  async menuCounts(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const total = async (f: () => Promise<{ counts: { total: number } }>): Promise<number | null> => {
      try { return (await f()).counts.total; } catch (e) { if (e instanceof ProblemException && e.getStatus() === 403) return null; throw e; }
    };
    const [approvals, my_work] = await Promise.all([
      total(() => this.approvals.list(auth, { tab: 'all', limit: '1' }) as Promise<{ counts: { total: number } }>),
      total(() => this.myWork.list(auth, { bucket: 'do_now', limit: '1' })),
    ]);
    res.setHeader('Cache-Control', 'private, no-store');
    return { approvals, my_work };
  }

  @Get('approvals')
  inbox(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.approvals.list(auth, q);
  }

  @Post('approvals/bulk')
  @HttpCode(200)
  bulk(@Auth() auth: AuthContext, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined) {
    return this.approvals.bulk(auth, body, key);
  }
}
