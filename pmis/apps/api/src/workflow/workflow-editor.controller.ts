import { Body, Controller, Get, Headers, HttpCode, Param, ParseIntPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { WorkflowEditorService } from './workflow-editor.service';

type Json = Record<string, unknown>;

/** Migration 0090 (owner decision 4 of 2026-11-12): the workflow editor. The database decides who may write; the API adds the ETag, the step-up and the typed confirmation. */
@Controller('workflow')
export class WorkflowEditorController {
  constructor(private readonly editor: WorkflowEditorService) {}

  private tag(res: Response, v: Json): Json {
    if (typeof v.version_etag === 'number') res.setHeader('ETag', etagHeader(v.version_etag));
    return v;
  }

  @Get('versions')
  list(): Promise<Json> {
    return this.editor.list();
  }

  @Post('versions')
  @HttpCode(201)
  async createDraft(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.editor.createDraft(auth, body));
  }

  @Get('versions/:version')
  async get(@Param('version', ParseIntPipe) version: number, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.editor.get(version));
  }

  @Put('versions/:version')
  async replaceStructure(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.editor.replaceStructure(auth, version, ifMatch, body));
  }

  @Post('versions/:version/remove')
  @HttpCode(200)
  async removeItem(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown): Promise<Json> {
    return this.editor.removeItem(auth, version, ifMatch, body);
  }

  @Post('versions/:version/delete')
  @HttpCode(200)
  async deleteVersion(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown): Promise<Json> {
    return this.editor.deleteVersion(auth, version, ifMatch, body);
  }

  @Get('version-archive')
  async archiveList(): Promise<Json> {
    return this.editor.archiveList();
  }

  @Post('version-archive/:id/restore')
  @HttpCode(200)
  async restoreVersion(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<Json> {
    return this.editor.restoreVersion(auth, id, body);
  }

  @Post('versions/:version/discard')
  @HttpCode(200)
  async discardDraft(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown): Promise<Json> {
    return this.editor.discardDraft(auth, version, ifMatch, body);
  }

  @Post('versions/:version/migrations')
  @HttpCode(200)
  migrate(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Body() body: unknown): Promise<Json> {
    return this.editor.migrate(auth, version, body);
  }

  @Post('site-migrations/:id/revert')
  @HttpCode(200)
  revert(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<Json> {
    return this.editor.revertMigration(auth, id, body);
  }

  @Post('versions/:version/publish')
  @HttpCode(200)
  async publish(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.editor.publish(auth, version, ifMatch, body));
  }

  @Post('versions/:version/tasks')
  @HttpCode(201)
  async createTask(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    const r = await this.editor.createTask(auth, version, ifMatch, body);
    this.tag(res, (r.version ?? {}) as Json);
    return r;
  }

  @Post('versions/:version/tasks/insert-preview')
  @HttpCode(200)
  previewInsert(@Param('version', ParseIntPipe) version: number, @Body() body: unknown): Promise<Json> {
    return this.editor.previewInsert(version, body);
  }

  @Post('versions/:version/tasks/insert')
  @HttpCode(201)
  async insertTask(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    const r = await this.editor.insertTask(auth, version, ifMatch, body);
    this.tag(res, (r.version ?? {}) as Json);
    return r;
  }

  /** Migration 0110: the SLA rule and the weight of each task of a version. */
  @Get('versions/:version/sla-weight')
  slaWeightItems(@Param('version', ParseIntPipe) version: number): Promise<Json> {
    return this.editor.slaWeightItems(version);
  }

  /** Migration 0109: the weight totals of a version (live check in the editor). */
  @Get('versions/:version/weight-totals')
  weightTotals(@Param('version', ParseIntPipe) version: number): Promise<Json> {
    return this.editor.weightTotals(version);
  }

  /** Migration 10030 (M5-2): the weight of every milestone of a version. Display only. */
  @Get('versions/:version/milestone-weights')
  milestoneWeightItems(@Param('version', ParseIntPipe) version: number): Promise<Json> {
    return this.editor.milestoneWeightItems(version);
  }

  /** Migration 0109: the base SLA rule of a task (new effective-dated version; step-up; If-Match). */
  @Put('versions/:version/tasks/:task/sla-rule')
  async setSlaRule(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Param('task') task: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.editor.saveSlaRule(auth, version, task, ifMatch, body));
  }

  /** Migration 0109: delete an unused SLA rule, or deactivate it with the reason. */
  @Post('versions/:version/tasks/:task/sla-rules/:rule/remove')
  @HttpCode(200)
  async removeSlaRule(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Param('task') task: string, @Param('rule') rule: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.editor.removeSlaRule(auth, version, task, rule, ifMatch, body));
  }

  /** Migration 0109: counts in project weight, percent and group of a task in a draft. */
  @Put('versions/:version/tasks/:task/weight')
  async setWeight(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Param('task') task: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.editor.setWeight(auth, version, task, ifMatch, body));
  }

  /** Migration 10030 (M5-2): counts in weight, percent and group of a milestone in a draft. Display only: no progress math reads it. */
  @Put('versions/:version/milestones/:milestone/weight')
  async setMilestoneWeight(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Param('milestone') milestone: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.editor.setMilestoneWeight(auth, version, milestone, ifMatch, body));
  }

  /** Migration 0542: estimated man-days and planned duration of a task in a draft. */
  @Put('versions/:version/tasks/:task/estimate')
  async setEstimate(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Param('task') task: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.editor.setEstimate(auth, version, task, ifMatch, body));
  }

  /** Migration 0491: the lock mode (strict or open) of a draft version. The per-site switch (0085) stays the override. */
  @Put('versions/:version/lock-mode')
  async setLockMode(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.editor.setLockMode(auth, version, ifMatch, body));
  }

  @Put('versions/:version/tasks/:task/closing')
  async setClosing(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Param('task') task: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.editor.setClosing(auth, version, task, ifMatch, body));
  }

  @Put('versions/:version/tasks/:task/repeatable')
  async setRepeatable(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Param('task') task: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.editor.setRepeatable(auth, version, task, ifMatch, body));
  }

  @Post('task-instances')
  @HttpCode(201)
  async addTaskInstance(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Json> {
    return this.editor.addTaskInstance(auth, body);
  }

  @Put('versions/:version/tasks/:task/successors')
  async setSuccessors(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Param('task') task: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.editor.setSuccessors(auth, version, task, ifMatch, body));
  }

  @Patch('versions/:version/tasks/:task')
  async updateTask(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Param('task') task: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.editor.updateTask(auth, version, task, ifMatch, body));
  }

  @Put('versions/:version/tasks/:task/predecessors')
  async setPredecessors(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Param('task') task: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.editor.setPredecessors(auth, version, task, ifMatch, body));
  }

  @Put('versions/:version/milestones/:code/task-order')
  async reorder(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Param('code') code: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.editor.reorder(auth, version, code, ifMatch, body));
  }

  @Patch('versions/:version/milestones/:code')
  async milestone(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Param('code') code: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    const r = await this.editor.milestone(auth, version, code, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.etag));
    return r.node;
  }

  @Patch('versions/:version/gates/:code')
  async gate(@Auth() auth: AuthContext, @Param('version', ParseIntPipe) version: number, @Param('code') code: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    const r = await this.editor.gate_(auth, version, code, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.etag));
    return r.node;
  }

  @Post('versions/:version/migration-preview')
  @HttpCode(200)
  preview(@Param('version', ParseIntPipe) version: number, @Body() body: unknown): Promise<Json> {
    return this.editor.preview(version, body);
  }

  @Get('site-migrations')
  migrations(@Query() q: Record<string, unknown>): Promise<Json> {
    return this.editor.migrations(q);
  }
}

/** GET /settings/task-definitions: the tasks of a version with their placement (any signed-in user). */
@Controller('settings')
export class TaskDefinitionsController {
  constructor(private readonly editor: WorkflowEditorService) {}

  @Get('task-definitions')
  list(@Query() q: Record<string, unknown>): Promise<Json> {
    return this.editor.taskDefinitions(q);
  }
}
