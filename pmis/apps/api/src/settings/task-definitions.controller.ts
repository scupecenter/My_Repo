import { Controller, Get, Query } from '@nestjs/common';
import { WorkflowEditorService } from '../workflow/workflow-editor.service';

type Json = Record<string, unknown>;

/** GET /settings/task-definitions: the tasks of a version with their placement (any signed-in user). */
@Controller('settings')
export class TaskDefinitionsController {
  constructor(private readonly editor: WorkflowEditorService) {}

  @Get('task-definitions')
  list(@Query() q: Record<string, unknown>): Promise<Json> {
    return this.editor.taskDefinitions(q);
  }
}
