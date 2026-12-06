import { Body, Controller, Get, HttpCode, Param, Patch, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { MilestoneItemDto, MilestonesService } from './milestones.service';

@Controller()
export class MilestonesController {
  constructor(private readonly milestones: MilestonesService) {}

  /** FT-12 (0.15.4255): the milestone rollup — user-flagged tasks and register records, outside the site workflow. */
  @Get('milestones')
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>): Promise<{ items: MilestoneItemDto[] }> {
    return this.milestones.list(auth, q);
  }

  /** FT-12: mark or unmark a task as a milestone. */
  @Patch('tasks/:id/milestone')
  @HttpCode(200)
  setTask(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<{ task_id: string; is_milestone: boolean }> {
    return this.milestones.setTaskMilestone(auth, id, body);
  }

  /** FT-12: mark or unmark a register record as a milestone. */
  @Patch('registers/:key/records/:id/milestone')
  @HttpCode(200)
  setRecord(
    @Auth() auth: AuthContext,
    @Param('key') key: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ record_id: string; entity_id: string; is_milestone: boolean }> {
    return this.milestones.setRecordMilestone(auth, key, id, body);
  }
}
